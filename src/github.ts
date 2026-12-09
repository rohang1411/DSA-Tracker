import { getGithubToken } from './storage'
import { parseListText, parseXlsx, isXlsxName, slugify } from './importers'
import type { ParsedList } from './importers'
import { detectStructure, describePath as describeStructurePath, isListPath, prettyPeriod } from './structure'
import type { Layout, StructureResult } from './structure'
import { getCachedDate, getCachedScan, loadLearned, putCachedDates, putCachedScan, rememberPatterns } from './patternCache'
import type { CachedScan } from './patternCache'
import type { ListSource } from './types'

/**
 * Reads list files straight from public GitHub repos in the browser. `api.github.com` and
 * `raw.githubusercontent.com` both send CORS headers, so this works from localhost and GitHub Pages.
 * Anonymous API use is limited to 60 requests/hour per IP; if a token is saved for sync it is used here too.
 */

export type GithubRef = {
  owner: string
  repo: string
  /** Branch, tag or commit. Empty means "default branch". */
  ref: string
  /** Folder or file path inside the repo, no leading slash. */
  path: string
  kind: 'repo' | 'tree' | 'blob'
}

export const parseGithubUrl = (input: string): GithubRef | null => {
  const text = input.trim().replace(/[#?].*$/, '')
  if (!text) return null

  const raw = text.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i)
  if (raw) return { owner: raw[1], repo: raw[2], ref: raw[3], path: decodeURIComponent(raw[4]), kind: 'blob' }

  const web = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/i)
  if (web) {
    return {
      owner: web[1],
      repo: web[2],
      ref: web[4] ?? '',
      path: decodeURIComponent(web[5] ?? '').replace(/\/$/, ''),
      kind: (web[3]?.toLowerCase() as 'tree' | 'blob' | undefined) ?? 'repo',
    }
  }

  const short = text.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/)
  if (short) return { owner: short[1], repo: short[2], ref: '', path: '', kind: 'repo' }
  return null
}

export const apiHeaders = (): HeadersInit => {
  const token = getGithubToken()
  return {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

export class GithubError extends Error {
  /** Epoch ms after which a rate-limited request may be retried. */
  retryAt?: number
}

const rateLimitError = (response: Response) => {
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
  const retryAfter = Number(response.headers.get('retry-after')) * 1000
  const when = reset ? ` Try again after ${new Date(reset).toLocaleTimeString()}, or add a GitHub token in Settings to raise the limit.` : ''
  const error = new GithubError(`GitHub rate limit reached.${when}`)
  error.retryAt = reset || (retryAfter ? Date.now() + retryAfter : Date.now() + 60_000)
  return error
}

export const githubFetch = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, { ...init, headers: { ...apiHeaders(), ...init?.headers } })
  if (response.ok || response.status === 304) return response
  if (response.status === 403 || response.status === 429) throw rateLimitError(response)
  if (response.status === 404) throw new GithubError('Not found on GitHub. Check the URL (private repos need a token with read access).')
  throw new GithubError(`GitHub request failed (${response.status}).`)
}

const apiJson = async <T>(path: string): Promise<T> =>
  (await githubFetch(`https://api.github.com${path}`)).json() as Promise<T>

// ---------------------------------------------------------------------------------------------
// Scanning a repo for list files
// ---------------------------------------------------------------------------------------------

export type ListCandidate = {
  path: string
  size: number
  company?: string
  period?: string
  periodKey?: string
  periodRank?: number
  /** Display name without extension or ordering prefix. */
  label: string
  /** Pre-checked in the picker. */
  recommended: boolean
  /** Git blob id; identifies the file's content, so its upstream date can be cached. */
  sha?: string
}

export type RepoScan = {
  ref: GithubRef & { ref: string }
  repoPushedAt?: string
  candidates: ListCandidate[]
  truncated: boolean
  /** True when the repo is laid out as one folder or file per company. */
  companyLayout: boolean
  layout: Layout
  companies: string[]
  periods: StructureResult['periods']
  /** True when the listing came from the local cache (GitHub answered 304 Not Modified). */
  fromCache: boolean
  /** Upstream dates by file path that are already known, so importing does not re-request them. */
  knownDates: Record<string, string>
}

type TreeEntry = { path: string; type: string; size?: number; sha?: string }

/**
 * One request lists the whole repo (or one sub-folder, via `ref:path`). It is sent with the cached ETag, so
 * an unchanged repo costs a free 304 instead of a fresh listing.
 */
const fetchTree = async (target: GithubRef, ref: string, cached: CachedScan | undefined) => {
  const subtree = target.kind === 'tree' && target.path ? `${ref}:${target.path}` : ref
  const url = `https://api.github.com/repos/${target.owner}/${target.repo}/git/trees/${encodeURIComponent(subtree).replace(/%3A/g, ':').replace(/%2F/g, '/')}?recursive=1`
  const response = await fetch(url, {
    headers: { ...apiHeaders(), ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}) },
  })
  if (response.status === 304 && cached) return { notModified: true as const }
  if (!response.ok) {
    if (response.status === 404 && subtree !== ref) return fetchTree({ ...target, kind: 'repo', path: '' }, ref, undefined)
    if (response.status === 403 || response.status === 429) throw rateLimitError(response)
    if (response.status === 404) throw new GithubError('Not found on GitHub. Check the URL (private repos need a token with read access).')
    throw new GithubError(`GitHub request failed (${response.status}).`)
  }
  const body = (await response.json()) as { tree: TreeEntry[]; truncated?: boolean }
  return { notModified: false as const, tree: body.tree, truncated: Boolean(body.truncated), etag: response.headers.get('etag') ?? undefined, subtree: subtree !== ref }
}

export const scanRepo = async (target: GithubRef): Promise<RepoScan> => {
  const repoKey = `${target.owner}/${target.repo}@${target.ref || 'default'}:${target.kind === 'tree' ? target.path : ''}`.toLowerCase()
  const cached = getCachedScan(repoKey)

  // Repo metadata (default branch, last push) is fetched once and remembered with the listing.
  let ref = target.ref || cached?.ref
  let pushedAt = cached?.pushedAt
  if (!cached) {
    const meta = await apiJson<{ default_branch: string; pushed_at?: string }>(`/repos/${target.owner}/${target.repo}`)
    ref = ref || meta.default_branch
    pushedAt = meta.pushed_at
  }
  if (!ref) throw new GithubError('Could not work out the default branch of that repo.')

  const pathPrefix = target.kind === 'tree' && target.path ? `${target.path}/` : ''
  const result = await fetchTree(target, ref, cached)
  let files: [string, number, string][]
  let truncated: boolean
  if (result.notModified && cached) {
    files = cached.files
    truncated = cached.truncated
  } else if (!result.notModified) {
    const prefix = result.subtree ? pathPrefix : ''
    files = result.tree
      .filter((entry) => entry.type === 'blob')
      .map((entry): [string, number, string] => [`${prefix}${entry.path}`, entry.size ?? 0, entry.sha ?? ''])
      .filter(([path]) => (target.kind === 'blob' ? path === target.path : path.startsWith(pathPrefix) && isListPath(path)))
    truncated = result.truncated
    putCachedScan(repoKey, { etag: result.etag, ref, pushedAt, files, truncated, at: new Date().toISOString() })
  } else {
    throw new GithubError('Unexpected empty response from GitHub.')
  }

  const structure = detectStructure(
    files.map(([path, size]) => ({ path, size })),
    { repoName: target.repo, learned: loadLearned() },
  )
  rememberPatterns(`${target.owner}/${target.repo}`.toLowerCase(), structure.learned)

  const shaByPath = new Map(files.map(([path, , sha]) => [path, sha]))
  const knownDates: Record<string, string> = {}
  structure.assignments.forEach((item) => {
    const sha = shaByPath.get(item.path)
    const date = sha ? getCachedDate(dateCacheKey(target, item.path, sha)) : undefined
    if (date) knownDates[item.path] = date
  })

  return {
    ref: { ...target, ref },
    repoPushedAt: pushedAt,
    candidates: structure.assignments.map(({ shape: _shape, ...item }) => ({ ...item, sha: shaByPath.get(item.path) })),
    truncated,
    companyLayout: structure.companies.length > 2,
    layout: structure.layout,
    companies: structure.companies,
    periods: structure.periods,
    fromCache: result.notModified,
    knownDates,
  }
}

// ---------------------------------------------------------------------------------------------
// Fetching one list
// ---------------------------------------------------------------------------------------------

const rawUrl = (ref: GithubRef, path: string) =>
  `https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${encodeURIComponent(ref.ref)}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`

/** Date of the last commit that touched the file; falls back to the repo's last push. */
export const fileUpdatedAt = async (ref: GithubRef, path: string, fallback?: string) => {
  try {
    const commits = await apiJson<{ commit: { committer?: { date?: string }; author?: { date?: string } } }[]>(
      `/repos/${ref.owner}/${ref.repo}/commits?sha=${encodeURIComponent(ref.ref)}&path=${encodeURIComponent(path)}&per_page=1`,
    )
    const commit = commits[0]?.commit
    return commit?.committer?.date ?? commit?.author?.date ?? fallback
  } catch {
    return fallback
  }
}

/** Dates are cached per file *and* content, since two files can share content but not history. */
export const dateCacheKey = (ref: GithubRef, path: string, blobSha: string) => `${ref.owner}/${ref.repo}:${path}:${blobSha}`.toLowerCase()

/** Git's own content id for a file (`git hash-object`): lets us recognise unchanged files without asking GitHub. */
export const gitBlobSha = async (bytes: ArrayBuffer) => {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`)
  const joined = new Uint8Array(header.length + bytes.byteLength)
  joined.set(header)
  joined.set(new Uint8Array(bytes), header.length)
  const digest = await crypto.subtle.digest('SHA-1', joined)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type FetchedList = {
  parsed: ParsedList
  source: ListSource
  sourceUpdatedAt?: string
  company?: string
  period?: string
  label: string
}

export const fetchList = async (
  ref: GithubRef & { ref: string },
  path: string,
  options: { company?: string; period?: string; label?: string; repoPushedAt?: string; skipDate?: boolean; blobSha?: string; knownDate?: string } = {},
): Promise<FetchedList> => {
  const response = await fetch(rawUrl(ref, path))
  if (!response.ok) throw new GithubError(`Could not download ${path} (${response.status}).`)

  const described = describePath(path, ref.repo)
  const company = options.company ?? described.company
  const bytes = await response.arrayBuffer()
  const parsed = isXlsxName(path)
    ? parseXlsx(bytes, { company })
    : parseListText(new TextDecoder().decode(bytes), path, { company })

  // The date only changes when the content does, so it is looked up by content id and asked of GitHub
  // at most once per version of a file. Refreshing an unchanged list makes no API request at all.
  const blobSha = options.blobSha ?? (await gitBlobSha(bytes).catch(() => undefined))
  const dateKey = blobSha ? dateCacheKey(ref, path, blobSha) : undefined
  let sourceUpdatedAt = options.knownDate ?? getCachedDate(dateKey)
  if (!sourceUpdatedAt) {
    sourceUpdatedAt = options.skipDate ? options.repoPushedAt : await fileUpdatedAt(ref, path, options.repoPushedAt)
    if (!options.skipDate && dateKey && sourceUpdatedAt) putCachedDates({ [dateKey]: sourceUpdatedAt })
  }

  return {
    parsed,
    company,
    period: options.period ?? described.period,
    label: options.label ?? described.label,
    sourceUpdatedAt,
    source: {
      kind: 'github',
      url: `https://github.com/${ref.owner}/${ref.repo}/blob/${ref.ref}/${path}`,
      repo: `${ref.owner}/${ref.repo}`,
      ref: ref.ref,
      path,
    },
  }
}

/** Stable list id so importing the same file twice updates the list instead of duplicating it. */
export const githubListId = (repo: string, path: string) => slugify(`${repo}-${path.replace(/\.[^.]+$/, '')}`)

/** Runs `worker` over `items` with a small concurrency cap, collecting successes and failures. */
export const mapLimit = async <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => {
  const results: ({ ok: true; value: R } | { ok: false; error: Error; item: T })[] = new Array(items.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++
        try {
          results[index] = { ok: true, value: await worker(items[index]) }
        } catch (error) {
          results[index] = { ok: false, error: error instanceof Error ? error : new Error(String(error)), item: items[index] }
        }
      }
    }),
  )
  return results
}

export const describePath = describeStructurePath
export { prettyPeriod }
