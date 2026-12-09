import { createProgress } from './data'
import { githubFetch, GithubError, parseGithubUrl } from './github'
import { getGithubToken } from './storage'
import type { Progress, Question, QuestionList, SyncSettings, TrackerState } from './types'

/**
 * Two-way sync of personal data between devices (localhost <-> GitHub Pages).
 *
 * The unit of sync is a `SyncBundle`: progress per question (newest edit wins), list definitions, and
 * deletion markers. Imported GitHub lists are synced as *references* (repo + path) and re-downloaded on
 * the other device, so the bundle stays small. Lists with no GitHub source (custom lists, file imports)
 * travel in full. The same bundle is used for file export/import and for the private-repo remote.
 */

export type SyncBundle = {
  format: 'dsa-tracker-sync'
  version: 1
  updatedAt: string
  progress: Record<string, Progress>
  lists: Record<string, QuestionList>
  questions: Record<string, Question>
  deletedLists: Record<string, string>
}

const isDefaultProgress = (progress: Progress) =>
  !progress.done &&
  !progress.doneCount &&
  !progress.favorite &&
  !progress.redo &&
  !progress.notes &&
  progress.confidence === 'Low'

const time = (value?: string) => (value ? Date.parse(value) || 0 : 0)

const isReference = (list: QuestionList) => list.source?.kind === 'github'
const isBuiltIn = (id: string) => id === 'dashboard' || id === 'favorites'

export const buildBundle = (state: TrackerState, now = new Date().toISOString()): SyncBundle => {
  const progress = Object.fromEntries(
    Object.entries(state.progress).filter(([, value]) => !isDefaultProgress(value)),
  )

  const lists: Record<string, QuestionList> = {}
  const covered = new Set<string>()
  Object.values(state.lists).forEach((list) => {
    if (isBuiltIn(list.id)) return
    if (isReference(list)) {
      list.questionIds.forEach((id) => covered.add(id))
      lists[list.id] = { ...list, questionIds: [], entries: undefined, columns: undefined }
    } else {
      lists[list.id] = list
    }
  })

  // Questions that a reference list will not recreate must travel with the bundle.
  const questions = Object.fromEntries(
    Object.entries(state.questions).filter(([id]) => !covered.has(id)),
  )

  return {
    format: 'dsa-tracker-sync',
    version: 1,
    updatedAt: now,
    progress,
    lists,
    questions,
    deletedLists: state.deletedLists ?? {},
  }
}

export const isBundle = (value: unknown): value is SyncBundle =>
  typeof value === 'object' && value !== null && (value as SyncBundle).format === 'dsa-tracker-sync'

/** True when `local` holds anything `remote` lacks or has newer. Remote-only data never forces a push. */
export const bundleDiffers = (local: SyncBundle, remote: SyncBundle) => {
  const newerProgress = Object.entries(local.progress).some(([id, mine]) => {
    const theirs = remote.progress[id]
    return !theirs || time(mine.updatedAt) > time(theirs.updatedAt)
  })
  const newList = Object.keys(local.lists).some((id) => !remote.lists[id])
  const staleList = Object.keys(remote.lists).some((id) => time(local.deletedLists[id]) > time(remote.deletedLists?.[id]) || (local.deletedLists[id] && !local.lists[id]))
  const newQuestion = Object.keys(local.questions).some((id) => !remote.questions[id])
  const newDeletion = Object.entries(local.deletedLists).some(([id, at]) => time(at) > time(remote.deletedLists?.[id]))
  return newerProgress || newList || staleList || newQuestion || newDeletion
}

/** Union of two bundles, so pushing never drops data this device has not downloaded yet. */
export const unionBundles = (local: SyncBundle, remote: SyncBundle): SyncBundle => {
  const deletedLists = { ...remote.deletedLists }
  Object.entries(local.deletedLists).forEach(([id, at]) => {
    if (time(at) > time(deletedLists[id])) deletedLists[id] = at
  })
  const progress = { ...remote.progress }
  Object.entries(local.progress).forEach(([id, mine]) => {
    if (!progress[id] || time(mine.updatedAt) >= time(progress[id].updatedAt)) progress[id] = mine
  })
  const lists = { ...local.lists }
  Object.values(remote.lists).forEach((theirs) => {
    const deletedAt = deletedLists[theirs.id]
    const gone = deletedAt && time(deletedAt) >= time(theirs.importedAt ?? theirs.updatedAt)
    if (!lists[theirs.id] && !gone) lists[theirs.id] = theirs
  })
  return {
    ...local,
    progress,
    lists,
    questions: { ...remote.questions, ...local.questions },
    deletedLists,
  }
}

export type MergeResult = {
  state: TrackerState
  /** Reference lists the other device has that this one lacks; download them from their sources. */
  restore: QuestionList[]
  /** True when `state` now holds something the remote copy lacks, so it should be pushed back. */
  needsPush: boolean
}

export const mergeBundle = (state: TrackerState, remote: SyncBundle): MergeResult => {
  // Progress: newest edit per question wins.
  const progress = { ...state.progress }
  Object.entries(remote.progress).forEach(([id, theirs]) => {
    const mine = progress[id]
    if (!mine || isDefaultProgress(mine) || time(theirs.updatedAt) > time(mine.updatedAt)) {
      progress[id] = { ...createProgress(), ...theirs }
    }
  })

  // Deletions: keep the newest marker per list.
  const deletedLists = { ...state.deletedLists }
  Object.entries(remote.deletedLists ?? {}).forEach(([id, at]) => {
    if (time(at) > time(deletedLists[id])) deletedLists[id] = at
  })

  const lists = { ...state.lists }
  const questions = { ...state.questions }
  const restore: QuestionList[] = []

  Object.entries(deletedLists).forEach(([id, deletedAt]) => {
    const local = lists[id]
    if (local && time(deletedAt) > time(local.importedAt ?? local.updatedAt)) delete lists[id]
  })

  Object.values(remote.lists).forEach((theirs) => {
    const deletedAt = deletedLists[theirs.id]
    if (deletedAt && time(deletedAt) >= time(theirs.importedAt ?? theirs.updatedAt)) return
    if (lists[theirs.id]) return
    if (isReference(theirs)) {
      restore.push(theirs)
    } else {
      lists[theirs.id] = theirs
    }
  })

  Object.entries(remote.questions).forEach(([id, question]) => {
    if (!questions[id]) questions[id] = question
  })

  const merged: TrackerState = { ...state, progress, lists, questions, deletedLists }
  return { state: merged, restore, needsPush: bundleDiffers(buildBundle(merged), remote) }
}

// ---------------------------------------------------------------------------------------------
// File export / import
// ---------------------------------------------------------------------------------------------

export const exportBundleText = (state: TrackerState) => JSON.stringify(buildBundle(state), null, 2)

/** Accepts either a sync bundle or a full backup (the raw tracker state) and returns a bundle. */
export const bundleFromText = (text: string): SyncBundle => {
  const parsed: unknown = JSON.parse(text)
  if (isBundle(parsed)) return parsed
  const full = parsed as Partial<TrackerState>
  if (full && typeof full === 'object' && full.progress && full.lists && full.questions) {
    return buildBundle({ ...(full as TrackerState), deletedLists: full.deletedLists ?? {} })
  }
  throw new Error('That file is not a DSA Tracker export.')
}

// ---------------------------------------------------------------------------------------------
// Private GitHub repo remote
// ---------------------------------------------------------------------------------------------

const encodeBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

const decodeBase64 = (value: string) => {
  const binary = atob(value.replace(/\s/g, ''))
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}

/** Accepts `owner/name` or a pasted GitHub URL and returns `owner/name`. */
export const repoSlug = (value: string) => {
  const parsed = parseGithubUrl(value)
  return parsed ? `${parsed.owner}/${parsed.repo}` : value.trim()
}

const contentsUrl = (settings: SyncSettings) =>
  `https://api.github.com/repos/${repoSlug(settings.repo)}/contents/${settings.path
    .trim()
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`

export const syncConfigured = (settings: SyncSettings) =>
  /^[\w.-]+\/[\w.-]+$/.test(repoSlug(settings.repo)) && Boolean(settings.path.trim()) && Boolean(getGithubToken())

const pullRemote = async (settings: SyncSettings) => {
  const query = settings.branch.trim() ? `?ref=${encodeURIComponent(settings.branch.trim())}` : ''
  let response: Response
  try {
    response = await githubFetch(`${contentsUrl(settings)}${query}`)
  } catch (error) {
    if (error instanceof GithubError && /not found/i.test(error.message)) {
      // Distinguish "file not created yet" from "repo not reachable".
      await githubFetch(`https://api.github.com/repos/${repoSlug(settings.repo)}`)
      return { bundle: null, sha: undefined }
    }
    throw error
  }
  const file = (await response.json()) as { sha: string; content?: string; encoding?: string }
  let content = file.content
  if (!content) {
    // Files over 1 MB are not inlined by the contents API; read the blob directly.
    const blob = (await (await githubFetch(`https://api.github.com/repos/${repoSlug(settings.repo)}/git/blobs/${file.sha}`)).json()) as { content: string }
    content = blob.content
  }
  const parsed: unknown = JSON.parse(decodeBase64(content))
  if (!isBundle(parsed)) throw new Error(`${settings.path} is not a DSA Tracker sync file.`)
  return { bundle: parsed, sha: file.sha }
}

const pushRemote = async (settings: SyncSettings, bundle: SyncBundle, sha: string | undefined) => {
  const response = await fetch(contentsUrl(settings), {
    method: 'PUT',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${getGithubToken()}`,
    },
    body: JSON.stringify({
      message: 'Update DSA Tracker progress',
      content: encodeBase64(JSON.stringify(bundle)),
      ...(sha && { sha }),
      ...(settings.branch.trim() && { branch: settings.branch.trim() }),
    }),
  })
  if (response.status === 409 || response.status === 422) return 'conflict' as const
  if (response.status === 401) throw new GithubError('The GitHub token was rejected. Create a new one in Settings.')
  if (response.status === 403 || response.status === 404) {
    throw new GithubError('The token cannot write to that repo. It needs "Contents: read and write" on it.')
  }
  if (!response.ok) throw new GithubError(`GitHub rejected the update (${response.status}).`)
  return 'ok' as const
}

export type SyncOutcome = { pulled: boolean; pushed: boolean; restore: QuestionList[] }

/**
 * Pull, merge into local state, push if local has anything new. `getState`/`setState` are used instead
 * of a state snapshot because the user may keep editing while requests are in flight.
 */
export const syncWithGithub = async (
  settings: SyncSettings,
  getState: () => TrackerState,
  setState: (next: TrackerState) => void,
): Promise<SyncOutcome> => {
  let restore: QuestionList[] = []
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remote = await pullRemote(settings)
    let needsPush = true
    if (remote.bundle) {
      const merged = mergeBundle(getState(), remote.bundle)
      setState(merged.state)
      restore = [...restore, ...merged.restore]
      needsPush = merged.needsPush
    }
    if (!needsPush) return { pulled: Boolean(remote.bundle), pushed: false, restore }
    const outgoing = buildBundle(getState())
    const result = await pushRemote(settings, remote.bundle ? unionBundles(outgoing, remote.bundle) : outgoing, remote.sha)
    if (result === 'ok') return { pulled: Boolean(remote.bundle), pushed: true, restore }
  }
  throw new GithubError('Sync kept conflicting with another device. Try again in a moment.')
}

export const checkRepoAccess = async (settings: SyncSettings) => {
  const slug = repoSlug(settings.repo)
  let repo: { private: boolean; permissions?: { push?: boolean } }
  try {
    repo = (await (await githubFetch(`https://api.github.com/repos/${slug}`)).json()) as typeof repo
  } catch (error) {
    if (error instanceof GithubError && /not found/i.test(error.message)) {
      throw new GithubError(
        `GitHub cannot see ${slug} with this token. Check the spelling, and that the token's "Repository access" includes this repo (fine-grained tokens must select it) and its owner is the account that owns the repo.`,
      )
    }
    throw error
  }
  if (repo.permissions && !repo.permissions.push) throw new GithubError('The token can read this repo but cannot write to it.')
  return { private: repo.private }
}
