import { createProgress } from './data'
import { canonicalQuestionId, slugify } from './importers'
import type {
  ImportedQuestion,
  ListEntry,
  ListSource,
  Progress,
  Question,
  QuestionList,
  TrackerState,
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
 * Merges a parsed list into state in one pass. Existing questions are matched by title, alias, or any
 * platform link, so progress follows the question across lists. Cost is O(rows), not O(rows * questions).
 */
export const importList = (
  state: TrackerState,
  input: ListInput,
  now = new Date().toISOString(),
): { state: TrackerState; added: number; total: number } => {
  const questions: Record<string, Question> = { ...state.questions }
  const progress: Record<string, Progress> = { ...state.progress }

  const byTitle = new Map<string, string>()
  const byLink = new Map<string, string>()
  Object.values(questions).forEach((question) => {
    byTitle.set(sameTitle(question.title), question.id)
    question.aliases.forEach((alias) => byTitle.set(sameTitle(alias), question.id))
    Object.values(question.links).forEach((link) => link && byLink.set(link, question.id))
  })

  const existingList = state.lists[input.id]
  const membership = new Set<string>()
  const entries: Record<string, ListEntry> = {}
  let added = 0

  input.parsed.questions.forEach((imported: ImportedQuestion, rank) => {
    const candidateId = canonicalQuestionId(imported)
    const linkMatch = Object.values(imported.links ?? {})
      .map((link) => (link ? byLink.get(link) : undefined))
      .find(Boolean)
    const id = linkMatch ?? byTitle.get(sameTitle(imported.title)) ?? candidateId
    const existing = questions[id]
    const companies = dedupe([...(imported.companies ?? []), ...(input.company ? [input.company] : [])])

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
