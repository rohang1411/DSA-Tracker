import { createProgress } from './data'
import { canonicalQuestionId, slugify } from './importers'
import { describePath, windowFromName } from './structure'
import type {
  ImportedQuestion,
  ListEntry,
  ListSource,
  Progress,
  Question,
  QuestionList,
  SourcePart,
  TrackerState,
  WindowEntry,
  WindowInfo,
} from './types'
import type { ParsedList } from './importers'

/** Pure state transforms. No React, no I/O, so they are unit-testable. */

export const dedupe = <T>(items: T[]) => Array.from(new Set(items))

export const colorPool = ['#276ef1', '#19a974', '#f59e0b', '#e11d48', '#8b5cf6', '#0891b2']

/** Lists that are views over other data and cannot be renamed, deleted, or edited. */
export const systemListIds = ['dashboard', 'favorites']
export const isSystemList = (id: string) => systemListIds.includes(id)

export type ListInput = {
  /** Stable id; re-importing the same id replaces that list's contents. */
  id: string
  name: string
  description?: string
  company?: string
  period?: string
  source: ListSource
  sourceUpdatedAt?: string
  parsed: ParsedList
}

const sameTitle = (value: string) => slugify(value)

/**
 * Matches imported rows to existing questions (by link, then title or alias) and creates the new ones.
 * Lookup maps are built once, so a whole import costs O(rows), not O(rows * questions).
 */
const createResolver = (state: TrackerState, now: string) => {
  const questions: Record<string, Question> = { ...state.questions }
  const progress: Record<string, Progress> = { ...state.progress }
  const byTitle = new Map<string, string>()
  const byLink = new Map<string, string>()
  Object.values(questions).forEach((question) => {
    byTitle.set(sameTitle(question.title), question.id)
    question.aliases.forEach((alias) => byTitle.set(sameTitle(alias), question.id))
    Object.values(question.links).forEach((link) => link && byLink.set(link, question.id))
  })
  let added = 0

  const resolve = (imported: ImportedQuestion, company?: string) => {
    const candidateId = canonicalQuestionId(imported)
    const linkMatch = Object.values(imported.links ?? {})
      .map((link) => (link ? byLink.get(link) : undefined))
      .find(Boolean)
    const id = linkMatch ?? byTitle.get(sameTitle(imported.title)) ?? candidateId
    const existing = questions[id]
    const companies = dedupe([...(imported.companies ?? []), ...(company ? [company] : [])])

    if (!existing) added += 1
    questions[id] = existing
      ? {
          ...existing,
          difficulty: existing.difficulty === 'Unknown' ? (imported.difficulty ?? 'Unknown') : existing.difficulty,
          tags: dedupe([...existing.tags, ...(imported.tags ?? [])]),
          companies: dedupe([...(existing.companies ?? []), ...companies]),
          aliases:
            sameTitle(existing.title) === sameTitle(imported.title)
              ? existing.aliases
              : dedupe([...existing.aliases, imported.title]),
          links: { ...existing.links, ...(imported.links ?? {}) },
          updatedAt: now,
        }
      : {
          id,
          title: imported.title,
          difficulty: imported.difficulty ?? 'Unknown',
          tags: imported.tags ?? [],
          companies,
          links: imported.links ?? {},
          aliases: imported.aliases ?? [],
          createdAt: now,
          updatedAt: now,
        }

    byTitle.set(sameTitle(imported.title), id)
    Object.values(imported.links ?? {}).forEach((link) => link && byLink.set(link, id))
    progress[id] ??= createProgress()
    return id
  }

  return { resolve, finish: () => ({ questions, progress, added }) }
}

/**
 * Merges a parsed list into state in one pass. Existing questions are matched by title, alias, or any
 * platform link, so progress follows the question across lists.
 */
export const importList = (
  state: TrackerState,
  input: ListInput,
  now = new Date().toISOString(),
): { state: TrackerState; added: number; total: number } => {
  const resolver = createResolver(state, now)
  const existingList = state.lists[input.id]
  const membership = new Set<string>()
  const entries: Record<string, ListEntry> = {}

  input.parsed.questions.forEach((imported: ImportedQuestion, rank) => {
    const id = resolver.resolve(imported, input.company)
    // Duplicate rows inside one list: keep the first (highest-ranked) one.
    if (!membership.has(id)) {
      membership.add(id)
      entries[id] = {
        rank,
        ...(imported.frequency !== undefined && { frequency: imported.frequency }),
        ...(imported.acceptance !== undefined && { acceptance: imported.acceptance }),
        ...(imported.extra && { extra: imported.extra }),
      }
    }
  })
  const { questions, progress, added } = resolver.finish()

  const list: QuestionList = {
    id: input.id,
    name: input.name,
    description: input.description ?? existingList?.description ?? '',
    questionIds: Array.from(membership),
    color: existingList?.color ?? colorPool[Object.keys(state.lists).length % colorPool.length],
    createdAt: existingList?.createdAt ?? now,
    updatedAt: now,
    company: input.company,
    period: input.period,
    source: input.source,
    sourceUpdatedAt: input.sourceUpdatedAt,
    importedAt: now,
    entries,
    columns: input.parsed.columns,
  }

  const { [input.id]: _revived, ...deletedLists } = state.deletedLists ?? {}
  void _revived

  return {
    state: { ...state, questions, progress, lists: { ...state.lists, [input.id]: list }, deletedLists },
    added,
    total: membership.size,
  }
}

// ---------------------------------------------------------------------------------------------
// Unified lists: one list per source, with time windows as filters
// ---------------------------------------------------------------------------------------------

/** What one question looks like in one window ('' is "no window", for files that are not a time slice). */
type Bucket = WindowEntry & { extra?: Record<string, string> }
type Membership = Map<string, Map<string, Bucket>>

const NO_WINDOW = ''
const windowRank = (infos: Map<string, WindowInfo>, key: string) => (key === NO_WINDOW ? 2e9 : (infos.get(key)?.rank ?? 5e8))

const addBucket = (membership: Membership, id: string, key: string, bucket: Bucket) => {
  const buckets = membership.get(id) ?? new Map<string, Bucket>()
  // Duplicate rows inside one file: the first (highest-ranked) one wins.
  if (!buckets.has(key)) buckets.set(key, bucket)
  membership.set(id, buckets)
}

/** Reads a stored list back into buckets, so later imports can replace only some windows. */
const membershipOf = (list: QuestionList): Membership => {
  const membership: Membership = new Map()
  const known = new Map((list.windows ?? []).map((info) => [info.key, info]))
  list.questionIds.forEach((id, index) => {
    const entry = list.entries?.[id]
    const base: Bucket = { rank: entry?.rank ?? index, frequency: entry?.frequency, acceptance: entry?.acceptance, extra: entry?.extra }
    if (entry?.byWindow && Object.keys(entry.byWindow).length) {
      const keys = Object.keys(entry.byWindow)
      const primary = keys.reduce((best, key) => (windowRank(known, key) > windowRank(known, best) ? key : best), keys[0])
      keys.forEach((key) => addBucket(membership, id, key, { ...entry.byWindow![key], ...(key === primary && base.extra ? { extra: base.extra } : {}) }))
    } else {
      addBucket(membership, id, NO_WINDOW, base)
    }
  })
  return membership
}

/** Turns buckets into the stored shape. Top-level rank is the position in the list as a whole. */
const assemble = (membership: Membership, infos: Map<string, WindowInfo>) => {
  const windowed = [...infos.keys()].length > 0 || [...membership.values()].some((buckets) => [...buckets.keys()].some((key) => key !== NO_WINDOW))
  const primaryOf = (buckets: Map<string, Bucket>) => {
    const keys = [...buckets.keys()]
    const key = keys.reduce((best, next) => (windowRank(infos, next) > windowRank(infos, best) ? next : best), keys[0])
    return { key, bucket: buckets.get(key) as Bucket }
  }
  const rows = [...membership.entries()].map(([id, buckets]) => ({ id, buckets, ...primaryOf(buckets) }))
  rows.sort((a, b) => windowRank(infos, b.key) - windowRank(infos, a.key) || a.bucket.rank - b.bucket.rank)

  const entries: Record<string, ListEntry> = {}
  rows.forEach(({ id, buckets, bucket }, position) => {
    const byWindow: Record<string, WindowEntry> = {}
    buckets.forEach((value, key) => {
      if (key === NO_WINDOW) return
      byWindow[key] = { rank: value.rank, ...(value.frequency !== undefined && { frequency: value.frequency }), ...(value.acceptance !== undefined && { acceptance: value.acceptance }) }
    })
    entries[id] = {
      rank: windowed ? position : bucket.rank,
      ...(bucket.frequency !== undefined && { frequency: bucket.frequency }),
      ...(bucket.acceptance !== undefined && { acceptance: bucket.acceptance }),
      ...(bucket.extra && { extra: bucket.extra }),
      ...(Object.keys(byWindow).length && { byWindow }),
    }
  })
  const windows = [...infos.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
  return { questionIds: rows.map((row) => row.id), entries, windows }
}

export type GroupPart = {
  parsed: ParsedList
  /** The window this whole file stands for (from its file or folder name). Rows may add their own. */
  window?: WindowInfo
  /** Where it came from, so Refresh can fetch it again. */
  part?: SourcePart
}

export type GroupInput = {
  id: string
  name: string
  description?: string
  company?: string
  source: ListSource
  sourceUpdatedAt?: string
  parts: GroupPart[]
  /**
   * `merge` (importing) replaces only the windows the new files cover and keeps the rest.
   * `replace` (refreshing every file of the list) rebuilds the list from the files given.
   */
  mode?: 'merge' | 'replace'
}

/**
 * Imports one or more files of the SAME source as ONE list. Each file contributes to its time window; a
 * question found in several windows is one question carrying all of them. Progress is never touched.
 */
export const importGroup = (
  state: TrackerState,
  input: GroupInput,
  now = new Date().toISOString(),
): { state: TrackerState; added: number; total: number } => {
  const existing = state.lists[input.id]
  const replaceAll = input.mode === 'replace' || !existing
  const infos = new Map<string, WindowInfo>()
  const membership: Membership = replaceAll || !existing ? new Map() : membershipOf(existing)
  if (!replaceAll && existing) (existing.windows ?? []).forEach((info) => infos.set(info.key, info))

  // The windows these files cover; existing members of those windows are dropped before adding the new rows.
  const covered = new Set<string>()
  input.parts.forEach((part) => {
    const rowKeys = new Set(part.parsed.questions.flatMap((question) => question.windows ?? []))
    if (part.window) covered.add(part.window.key)
    rowKeys.forEach((key) => covered.add(key))
    if (!part.window && !rowKeys.size) covered.add(NO_WINDOW)
  })
  if (!replaceAll) {
    membership.forEach((buckets, id) => {
      covered.forEach((key) => buckets.delete(key))
      if (!buckets.size) membership.delete(id)
    })
  }

  const resolver = createResolver(state, now)
  input.parts.forEach((part) => {
    if (part.window) infos.set(part.window.key, part.window)
    ;(part.parsed.windows ?? []).forEach((info) => infos.set(info.key, info))
    part.parsed.questions.forEach((imported, rank) => {
      const id = resolver.resolve(imported, input.company)
      const keys = [...new Set([...(part.window ? [part.window.key] : []), ...(imported.windows ?? [])])]
      const bucket: Bucket = {
        rank,
        ...(imported.frequency !== undefined && { frequency: imported.frequency }),
        ...(imported.acceptance !== undefined && { acceptance: imported.acceptance }),
        ...(imported.extra && { extra: imported.extra }),
      }
      ;(keys.length ? keys : [NO_WINDOW]).forEach((key) => addBucket(membership, id, key, bucket))
    })
  })
  const { questions, progress, added } = resolver.finish()

  const built = assemble(membership, infos)
  const keptParts = replaceAll || !existing ? [] : (existing.source?.parts ?? []).filter((part) => !input.parts.some((item) => samePart(item.part, part)))
  const parts = [...keptParts, ...input.parts.flatMap((item) => (item.part ? [{ ...item.part, ...(item.window && { window: item.window.key }) }] : []))]
  const source: ListSource = { ...input.source, ...(parts.length && { parts }) }
  const columns = dedupe([...(replaceAll || !existing ? [] : (existing.columns ?? [])), ...input.parts.flatMap((part) => part.parsed.columns)])

  const list: QuestionList = {
    id: input.id,
    name: input.name,
    description: input.description ?? existing?.description ?? '',
    questionIds: built.questionIds,
    color: existing?.color ?? colorPool[Object.keys(state.lists).length % colorPool.length],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    company: input.company,
    ...(built.windows.length && { windows: built.windows }),
    ...(existing?.legacyIds && { legacyIds: existing.legacyIds }),
    source,
    sourceUpdatedAt: latestDate(input.sourceUpdatedAt, replaceAll ? undefined : existing?.sourceUpdatedAt),
    importedAt: now,
    entries: built.entries,
    columns,
  }

  const { [input.id]: _revived, ...deletedLists } = state.deletedLists ?? {}
  void _revived
  return {
    state: { ...state, questions, progress, lists: { ...state.lists, [input.id]: list }, deletedLists },
    added,
    total: built.questionIds.length,
  }
}

const samePart = (a?: SourcePart, b?: SourcePart) =>
  Boolean(a && b && ((a.path && a.path === b.path) || (a.fileName && a.fileName === b.fileName && a.window === b.window)))

const latestDate = (...dates: (string | undefined)[]) => dates.filter(Boolean).sort().at(-1)

/** Stable id of the one list a company has from one GitHub repo. */
export const githubGroupId = (repo: string, company: string) => slugify(`${repo}-${company}`)
/** Stable id of the one list built from uploaded files for one company (or one workbook). */
export const fileGroupId = (key: string) => slugify(`file-${key}`)

export const commonDir = (paths: string[]) => {
  const split = paths.map((path) => path.split('/').slice(0, -1))
  const first = split[0] ?? []
  let length = first.length
  split.forEach((segments) => {
    let index = 0
    while (index < length && segments[index] === first[index]) index += 1
    length = index
  })
  return first.slice(0, length).join('/')
}

export type UploadedFile = { name: string; parsed: ParsedList; company?: string; lastModified?: string }

/**
 * Uploaded files become one list per company when their names carry time windows (`amazon_30days.csv`,
 * `amazon_3months.csv`, or one workbook with a tab per window); other files stay one list each.
 */
export const groupUploads = (files: UploadedFile[]): GroupInput[] => {
  const described = files.map((file) => {
    const info = describePath(file.name, '')
    const company = file.company ?? info.company
    const window: WindowInfo | undefined = info.period && info.periodKey ? { key: info.periodKey, label: info.period, rank: info.periodRank ?? 5e8 } : undefined
    return { file, company, window, windowed: Boolean(window || file.parsed.windows?.length) }
  })
  const groups = new Map<string, typeof described>()
  described.forEach((item) => {
    const stem = item.file.name.replace(/\.[^.]+$/, '')
    const key = item.company && item.windowed ? `company:${companySlug(item.company)}` : `file:${stem}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  })
  return [...groups.entries()].map(([key, members]) => {
    const company = members[0].company
    const byCompany = key.startsWith('company:')
    const stem = members[0].file.name.replace(/\.[^.]+$/, '')
    return {
      id: fileGroupId(byCompany && company ? company : stem),
      name: byCompany && company ? company : stem,
      description: `Imported from ${members.map((item) => item.file.name).join(', ')}.`,
      company,
      sourceUpdatedAt: members.map((item) => item.file.lastModified).filter(Boolean).sort().at(-1),
      source: { kind: 'file' as const, fileName: members.map((item) => item.file.name).join(', ') },
      parts: members.map((item): GroupPart => ({
        parsed: item.file.parsed,
        window: item.window,
        part: { fileName: item.file.name },
      })),
    }
  })
}

/**
 * Earlier versions made one list per file ("Amazon · Last 30 days", "Amazon · Last 3 months", ...). This
 * folds every such list of one company and source into one unified list with the windows as filters.
 * Membership, per-list frequencies and ranks are carried over; progress lives on the questions and is not
 * touched. Idempotent: lists that already have `source.parts` are left alone.
 */
export const unifyLegacyLists = (state: TrackerState, now = new Date().toISOString()): TrackerState => {
  const legacy = Object.values(state.lists).filter(
    (list) =>
      list.company &&
      !isSystemList(list.id) &&
      !list.source?.parts &&
      ((list.source?.kind === 'github' && list.source.repo && list.source.path) || (list.source?.kind === 'file' && list.period)),
  )
  if (!legacy.length) return state

  const groups = new Map<string, QuestionList[]>()
  legacy.forEach((list) => {
    const company = companySlug(list.company ?? '')
    const key = list.source?.kind === 'github' ? `g:${list.source.repo?.toLowerCase()}:${company}` : `f:${company}`
    groups.set(key, [...(groups.get(key) ?? []), list])
  })

  const lists = { ...state.lists }
  const deletedLists = { ...(state.deletedLists ?? {}) }
  const remap = new Map<string, string>()

  groups.forEach((members, key) => {
    const first = members[0]
    const company = first.company as string
    const github = key.startsWith('g:')
    const repo = first.source?.repo ?? ''
    const id = github ? githubGroupId(repo, company) : fileGroupId(company)
    const infos = new Map<string, WindowInfo>()
    const membership: Membership = new Map()
    const parts: SourcePart[] = []

    members.forEach((list) => {
      const info = list.period ? windowFromName(list.period) : null
      if (info) infos.set(info.key, info)
      const key = info?.key ?? NO_WINDOW
      list.questionIds.forEach((questionId, index) => {
        const entry = list.entries?.[questionId]
        addBucket(membership, questionId, key, {
          rank: entry?.rank ?? index,
          ...(entry?.frequency !== undefined && { frequency: entry.frequency }),
          ...(entry?.acceptance !== undefined && { acceptance: entry.acceptance }),
          ...(entry?.extra && { extra: entry.extra }),
        })
      })
      const path = list.source?.path
      parts.push({ ...(github ? { path } : { fileName: list.source?.fileName }), ...(info && { window: info.key }) })
    })

    const built = assemble(membership, infos)
    const paths = parts.map((part) => part.path).filter((path): path is string => Boolean(path))
    const ref = first.source?.ref ?? 'HEAD'
    const dir = github ? (parts.length > 1 ? commonDir(paths) : (paths[0] ?? '')) : ''
    const url = github
      ? parts.length > 1
        ? `https://github.com/${repo}/tree/${ref}${dir ? `/${dir}` : ''}`
        : first.source?.url
      : undefined
    const existingNew = lists[id]
    const legacyIds = dedupe([...members.map((list) => list.id).filter((oldId) => oldId !== id), ...(existingNew?.legacyIds ?? [])])
    members.forEach((list) => {
      if (list.id === id) return
      delete lists[list.id]
      deletedLists[list.id] = now
      remap.set(list.id, id)
    })

    const repoName = repo.split('/')[1] ?? repo
    lists[id] = {
      id,
      name: github ? `${company} · ${repoName}` : company,
      description: github ? `From ${repo}.` : `Imported from ${members.map((list) => list.source?.fileName).filter(Boolean).join(', ')}.`,
      questionIds: built.questionIds,
      color: first.color,
      createdAt: members.map((list) => list.createdAt).sort()[0] ?? now,
      updatedAt: now,
      company,
      ...(built.windows.length && { windows: built.windows }),
      ...(legacyIds.length && { legacyIds }),
      source: {
        kind: github ? 'github' : 'file',
        ...(github ? { repo, ref, url, path: dir || paths[0] } : { fileName: members.map((list) => list.source?.fileName).filter(Boolean).join(', ') }),
        parts,
      },
      sourceUpdatedAt: latestDate(...members.map((list) => list.sourceUpdatedAt)),
      importedAt: latestDate(...members.map((list) => list.importedAt)) ?? now,
      entries: built.entries,
      columns: dedupe(members.flatMap((list) => list.columns ?? [])),
    }
    // A list under this id that was deleted earlier must not block the unified one from syncing.
    delete deletedLists[id]
  })

  return {
    ...state,
    lists,
    deletedLists,
    activeListId: remap.get(state.activeListId) ?? state.activeListId,
  }
}

/** How many questions each window of a list holds, for the filter chips. */
export const windowCounts = (list: QuestionList): Record<string, number> => {
  const counts: Record<string, number> = {}
  list.questionIds.forEach((id) => {
    Object.keys(list.entries?.[id]?.byWindow ?? {}).forEach((key) => (counts[key] = (counts[key] ?? 0) + 1))
  })
  return counts
}

/** Adds one question by hand to a list (or just to the global pool when listId is a built-in view). */
export const addQuestion = (
  state: TrackerState,
  imported: ImportedQuestion,
  listId: string,
  now = new Date().toISOString(),
): { state: TrackerState; questionId: string } => {
  // Reuse the import path (matching, merging) through a throwaway list, then discard that list.
  const scratchId = '__scratch__'
  const result = importList(
    state,
    { id: scratchId, name: '', source: { kind: 'manual' }, parsed: { questions: [imported], columns: [] } },
    now,
  )
  const questionId = result.state.lists[scratchId].questionIds[0]
  const { [scratchId]: _scratch, ...lists } = result.state.lists
  void _scratch
  const next: TrackerState = { ...result.state, lists }

  const target = isSystemList(listId) ? undefined : next.lists[listId]
  if (!target) return { state: next, questionId }
  return {
    questionId,
    state: {
      ...next,
      lists: {
        ...next.lists,
        [listId]: {
          ...target,
          questionIds: dedupe([...target.questionIds, questionId]),
          // Lists with per-row data keep a rank for the new row so "source order" stays total.
          entries: target.entries && !target.entries[questionId] ? { ...target.entries, [questionId]: { rank: target.questionIds.length } } : target.entries,
          updatedAt: now,
        },
      },
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------------------------

export const companySlug = (name: string) => slugify(name)

export type CompanySummary = {
  name: string
  slug: string
  listIds: string[]
  /** Distinct questions across the company's lists plus anything tagged with the company. */
  questionIds: string[]
  done: number
  redo: number
  lastUpdated?: string
}

const latest = (...dates: (string | undefined)[]) =>
  dates.filter(Boolean).sort().at(-1)

/** Companies come from imported company lists and from per-question company tags. */
export const summarizeCompanies = (state: TrackerState): CompanySummary[] => {
  const byName = new Map<string, { listIds: string[]; ids: Set<string>; updated?: string }>()
  const bucket = (name: string) => {
    const existing = byName.get(name)
    if (existing) return existing
    const created = { listIds: [] as string[], ids: new Set<string>(), updated: undefined as string | undefined }
    byName.set(name, created)
    return created
  }

  Object.values(state.lists).forEach((list) => {
    if (!list.company) return
    const entry = bucket(list.company)
    entry.listIds.push(list.id)
    list.questionIds.forEach((id) => entry.ids.add(id))
    entry.updated = latest(entry.updated, list.sourceUpdatedAt ?? list.importedAt)
  })
  Object.values(state.questions).forEach((question) => {
    ;(question.companies ?? []).forEach((company) => bucket(company).ids.add(question.id))
  })

  return Array.from(byName, ([name, value]) => {
    const questionIds = Array.from(value.ids)
    return {
      name,
      slug: companySlug(name),
      listIds: value.listIds,
      questionIds,
      done: questionIds.filter((id) => state.progress[id]?.done).length,
      redo: questionIds.filter((id) => state.progress[id]?.redo).length,
      lastUpdated: value.updated,
    }
  }).sort(
    (a, b) => b.listIds.length - a.listIds.length || b.questionIds.length - a.questionIds.length || a.name.localeCompare(b.name),
  )
}

export const listCompletion = (list: Pick<QuestionList, 'questionIds'>, progress: Record<string, Progress>) => {
  const total = list.questionIds.length
  const done = list.questionIds.filter((id) => progress[id]?.done).length
  return { total, done, percent: total ? Math.round((done / total) * 100) : 0 }
}

/** The virtual "everything tagged <company>" list. Not stored; derived from question tags. */
export const virtualCompanyList = (state: TrackerState, company: string): QuestionList => ({
  id: `company-all:${companySlug(company)}`,
  name: `All ${company} questions`,
  description: `Every question tagged ${company}, across all your lists.`,
  questionIds: Object.values(state.questions)
    .filter((question) => (question.companies ?? []).includes(company))
    .map((question) => question.id),
  color: '#8b5cf6',
  createdAt: '',
  updatedAt: '',
})

export const touchProgress = (progress: Progress, now = new Date().toISOString()): Progress => ({
  ...progress,
  updatedAt: now,
})

/**
 * Progress transitions. "Done" and "solved at least once" always agree: ticking makes the count at least 1,
 * unticking (or stepping the count down to 0) resets it and clears the last-solved date.
 */
export const toggleDoneProgress = (progress: Progress, now = new Date().toISOString()): Progress => {
  const done = !progress.done
  return { ...progress, done, doneCount: done ? Math.max(1, progress.doneCount) : 0, lastDoneAt: done ? now : undefined }
}

export const stepDoneCount = (progress: Progress, amount: number, now = new Date().toISOString()): Progress => {
  const doneCount = Math.max(0, progress.doneCount + amount)
  return {
    ...progress,
    doneCount,
    done: doneCount > 0,
    lastDoneAt: doneCount === 0 ? undefined : amount > 0 ? now : progress.lastDoneAt,
  }
}

/** Marks one reported follow-up practised, or clears it. The mark keeps its timestamp so a clear also syncs. */
export const toggleFollowUpProgress = (progress: Progress, variationId: string, now = new Date().toISOString()): Progress => {
  const done = !progress.followUps?.[variationId]?.done
  return { ...progress, followUps: { ...progress.followUps, [variationId]: { done, updatedAt: now } } }
}

/** Removes one question from one list only. Its rank, frequency and window tags in that list go with it. */
export const removeQuestionFromListState = (state: TrackerState, listId: string, questionId: string, now = new Date().toISOString()): TrackerState => {
  const list = state.lists[listId]
  if (!list) return state
  return {
    ...state,
    lists: {
      ...state.lists,
      [listId]: {
        ...list,
        questionIds: list.questionIds.filter((id) => id !== questionId),
        entries: list.entries ? Object.fromEntries(Object.entries(list.entries).filter(([id]) => id !== questionId)) : list.entries,
        updatedAt: now,
      },
    },
  }
}
