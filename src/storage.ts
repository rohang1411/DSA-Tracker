import { createInitialState, defaultSettings, normalizeProgressMap } from './data'
import { normalizeQuestionMetadata } from './normalizers'
import { unifyLegacyLists } from './tracker'
import type { Progress, QuestionList, Settings, TrackerState } from './types'

/**
 * Persistence is split into three localStorage keys so that the common write (ticking a question,
 * typing a note) rewrites a few KB of progress instead of the whole catalog of imported lists.
 */
const legacyKey = 'dsa-tracker-state-v1'
const catalogKey = 'dsa-tracker:v2:catalog'
const progressKey = 'dsa-tracker:v2:progress'
const metaKey = 'dsa-tracker:v2:meta'
const tokenKey = 'dsa-tracker:github-token'

type Meta = Pick<TrackerState, 'settings' | 'activity' | 'activeListId'>
type Catalog = Pick<TrackerState, 'questions' | 'lists' | 'deletedLists'>

const read = <T>(key: string): T | undefined => {
  const raw = window.localStorage.getItem(key)
  return raw ? (JSON.parse(raw) as T) : undefined
}

const mergeSettings = (stored: Partial<Settings> | undefined): Settings => ({
  ...defaultSettings,
  ...stored,
  sync: { ...defaultSettings.sync, ...stored?.sync, status: 'idle' },
  backup: { ...defaultSettings.backup, ...stored?.backup, status: 'idle' },
  // A tab closed mid-sync must not leave "syncing" behind: that status blocks automatic syncs.
  googleSheets: {
    ...defaultSettings.googleSheets,
    ...stored?.googleSheets,
    status: stored?.googleSheets?.status === 'syncing' ? 'ready' : (stored?.googleSheets?.status ?? defaultSettings.googleSheets.status),
  },
  enabledPlatforms: { ...defaultSettings.enabledPlatforms, ...stored?.enabledPlatforms },
})

/** Brings any stored shape up to the current one, without resurrecting lists the user deleted. */
const hydrate = (parsed: Partial<TrackerState>): TrackerState => {
  const fallback = createInitialState()
  const lists: Record<string, QuestionList> = { ...parsed.lists }
  // The two built-in views always exist.
  lists.dashboard ??= fallback.lists.dashboard
  lists.favorites ??= fallback.lists.favorites

  const hydrated: TrackerState = {
    questions: Object.fromEntries(
      Object.entries(parsed.questions ?? {}).map(([id, question]) => [id, normalizeQuestionMetadata(question)]),
    ),
    lists,
    progress: normalizeProgressMap((parsed.progress ?? {}) as Record<string, Progress>),
    activity: parsed.activity ?? [],
    settings: mergeSettings(parsed.settings),
    activeListId: parsed.activeListId && lists[parsed.activeListId] ? parsed.activeListId : 'dashboard',
    deletedLists: parsed.deletedLists ?? {},
  }
  // Older versions kept one list per file (Amazon 30 days, 3 months...). They become one list per source.
  const unified = unifyLegacyLists(hydrated)
  return unified.lists[unified.activeListId] ? unified : { ...unified, activeListId: 'dashboard' }
}

export const loadState = (): TrackerState => {
  if (typeof window === 'undefined') return createInitialState()

  try {
    const catalog = read<Catalog>(catalogKey)
    const progress = read<Record<string, Progress>>(progressKey)
    const meta = read<Meta>(metaKey)
    if (catalog || progress || meta) {
      return hydrate({ ...catalog, progress, ...meta })
    }

    const legacy = read<TrackerState>(legacyKey)
    if (legacy) return hydrate(legacy)
  } catch {
    // Corrupt storage: start fresh rather than white-screen.
  }
  return createInitialState()
}

export type PersistResult = { ok: true } | { ok: false; message: string }

/** Writes only the slices whose identity changed since the last call. */
export const createPersister = () => {
  let last: { catalog?: unknown; progress?: unknown; meta?: unknown } = {}
  let lastCatalogParts: unknown[] = []
  let lastMetaParts: unknown[] = []

  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((item, index) => item === b[index])

  return (state: TrackerState): PersistResult => {
    try {
      const catalogParts = [state.questions, state.lists, state.deletedLists]
      if (!same(catalogParts, lastCatalogParts)) {
        const catalog: Catalog = { questions: state.questions, lists: state.lists, deletedLists: state.deletedLists }
        window.localStorage.setItem(catalogKey, JSON.stringify(catalog))
        lastCatalogParts = catalogParts
        last.catalog = catalog
      }
      if (state.progress !== last.progress) {
        window.localStorage.setItem(progressKey, JSON.stringify(state.progress))
        last.progress = state.progress
      }
      const metaParts = [state.settings, state.activity, state.activeListId]
      if (!same(metaParts, lastMetaParts)) {
        const meta: Meta = { settings: state.settings, activity: state.activity, activeListId: state.activeListId }
        window.localStorage.setItem(metaKey, JSON.stringify(meta))
        lastMetaParts = metaParts
      }
      return { ok: true }
    } catch (error) {
      const quota = error instanceof DOMException && /quota/i.test(error.name + error.message)
      return {
        ok: false,
        message: quota
          ? 'Browser storage is full. Export a backup and remove lists you no longer need.'
          : 'Could not save to browser storage.',
      }
    }
  }
}

export const resetState = () => {
  ;[legacyKey, catalogKey, progressKey, metaKey].forEach((key) => window.localStorage.removeItem(key))
}

/** The GitHub token lives under its own key and is never part of state, exports, or sync bundles. */
export const getGithubToken = () =>
  typeof window === 'undefined' ? '' : window.localStorage.getItem(tokenKey) ?? ''

export const setGithubToken = (token: string) => {
  if (token.trim()) window.localStorage.setItem(tokenKey, token.trim())
  else window.localStorage.removeItem(tokenKey)
}
