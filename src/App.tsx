import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowLeft,
  BarChart3,
  Building2,
  CheckCircle2,
  Cloud,
  Download,
  Home,
  Palette,
  Moon,
  Plus,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Upload,
  X,
  LayoutList,
} from 'lucide-react'
import './App.css'
import './company.css'
import { ImportPanel } from './components/ImportPanel'
import type { ImportedListPayload } from './components/ImportPanel'
import { CompaniesView, CompanyView } from './components/CompanyViews'
import { ListSheet } from './components/ListSheet'
import type { SheetHandlers } from './components/ListSheet'
import { createInitialState, createProgress, platforms } from './data'
import { fetchList, githubListId } from './github'
import { describePath } from './github'
import { slugify } from './importers'
import { extractSpreadsheetId, syncTrackerToGoogleSheets } from './sheetsSync'
import { createPersister, getGithubToken, loadState, resetState, setGithubToken } from './storage'
import { bundleFromText, checkRepoAccess, exportBundleText, mergeBundle, repoSlug, syncConfigured, syncWithGithub } from './sync'
import { addQuestion, colorPool, importList, isSystemList, listCompletion, summarizeCompanies, touchProgress } from './tracker'
import type { CompanySummary } from './tracker'
import { formatDate, platformMeta } from './ui'
import type {
  Activity,
  Confidence,
  ImportedQuestion,
  Platform,
  Progress,
  Question,
  QuestionList,
  ThemePreference,
  TrackerState,
} from './types'

type Toast = { title: string; message: string }
type RecentSolved = { question: Question; progress: Progress }

const themeOptions: {
  id: ThemePreference
  name: string
  description: string
  icon: typeof Sparkles
}[] = [
  { id: 'beige', name: 'Claude', description: 'Warm beige workspace', icon: Sparkles },
  { id: 'black', name: 'Black', description: 'Deep dark focus mode', icon: Moon },
  { id: 'hacker', name: 'Hacker', description: 'Terminal green glow', icon: Terminal },
  { id: 'minimal', name: 'Minimal', description: 'Black and white clarity', icon: Palette },
  { id: 'system', name: 'System', description: 'Follow OS preference', icon: Sun },
]

/** Identity snapshot of the data that sync cares about; comparing it is O(1) instead of stringifying state. */
const syncData = (current: TrackerState) => [current.questions, current.lists, current.progress, current.deletedLists]
const sameData = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])

const createActivity = (questionId: string, action: Activity['action'], detail: string): Activity => ({
  id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  questionId,
  action,
  detail,
  at: new Date().toISOString(),
})

const pushActivity = (state: TrackerState, activity: Activity): TrackerState => ({
  ...state,
  activity: [activity, ...state.activity].slice(0, 40),
})

// ---------------------------------------------------------------------------------------------
// Hash routing, so every company and sheet has a shareable URL that works on GitHub Pages.
// ---------------------------------------------------------------------------------------------

const readPath = () => window.location.hash.replace(/^#/, '') || '/'

function useRoute() {
  const [path, setPath] = useState(readPath)
  useEffect(() => {
    const onChange = () => setPath(readPath())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((next: string) => {
    window.location.hash = next
    window.scrollTo({ top: 0 })
  }, [])
  return [path, navigate] as const
}

type Route =
  | { name: 'dashboard' }
  | { name: 'companies' }
  | { name: 'company'; slug: string }
  | { name: 'list'; id: string }
  | { name: 'settings' }

const parseRoute = (path: string): Route => {
  const [, first, rest] = path.split('/')
  if (first === 'companies') return { name: 'companies' }
  if (first === 'company' && rest) return { name: 'company', slug: decodeURIComponent(rest) }
  if (first === 'list' && rest) return { name: 'list', id: decodeURIComponent(rest) }
  if (first === 'settings') return { name: 'settings' }
  return { name: 'dashboard' }
}

function App() {
  const [state, setState] = useState(loadState)
  const stateRef = useRef(state)
  const [path, navigate] = useRoute()
  const route = parseRoute(path)
  const [toast, setToast] = useState<Toast | null>(null)
  const [refreshingIds, setRefreshingIds] = useState<string[]>([])
  const [newListName, setNewListName] = useState('')
  const toastTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const persist = useRef(createPersister()).current
  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sheetsTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncing = useRef(false)
  const lastSyncAt = useRef(0)
  const lastSyncedData = useRef<unknown>(null)
  const lastSheetsData = useRef<unknown>(null)

  /**
   * All state changes go through here: the ref is updated synchronously so background work (sync,
   * imports) always reads the latest state, and React gets the same value.
   */
  const update = useCallback((change: (current: TrackerState) => TrackerState) => {
    stateRef.current = change(stateRef.current)
    setState(stateRef.current)
  }, [])

  const notify = useCallback((title: string, message: string) => {
    if (toastTimeout.current) clearTimeout(toastTimeout.current)
    setToast({ title, message })
    toastTimeout.current = setTimeout(() => setToast(null), 3200)
  }, [])

  // ---- Persistence: debounced, slice-aware, flushed when the tab is hidden --------------------
  const flush = useCallback(() => {
    if (saveTimeout.current) clearTimeout(saveTimeout.current)
    saveTimeout.current = null
    const result = persist(stateRef.current)
    if (!result.ok) notify('Could not save', result.message)
  }, [notify, persist])

  useEffect(() => {
    if (saveTimeout.current) clearTimeout(saveTimeout.current)
    saveTimeout.current = setTimeout(flush, 350)
  }, [flush, state])

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flush)
    }
  }, [flush])

  useEffect(() => {
    const root = document.documentElement
    if (state.settings.theme === 'system') {
      root.removeAttribute('data-theme')
      return
    }
    root.dataset.theme =
      state.settings.theme === 'light' ? 'beige' : state.settings.theme === 'dark' ? 'black' : state.settings.theme
  }, [state.settings.theme])

  // ---- Derived data ---------------------------------------------------------------------------
  const companies = useMemo(() => summarizeCompanies(state), [state])
  const favoriteIds = useMemo(
    () => Object.entries(state.progress).filter(([, progress]) => progress.favorite).map(([id]) => id),
    [state.progress],
  )
  const allQuestionIds = useMemo(() => Object.keys(state.questions), [state.questions])

  /** Lists with their built-in views filled in. */
  const lists = useMemo(
    () =>
      Object.values(state.lists).map((list) =>
        list.id === 'favorites'
          ? { ...list, questionIds: favoriteIds }
          : list.id === 'dashboard'
            ? { ...list, questionIds: allQuestionIds }
            : list,
      ),
    [allQuestionIds, favoriteIds, state.lists],
  )

  const currentCompany: CompanySummary | undefined =
    route.name === 'company' ? companies.find((company) => company.slug === route.slug) : undefined

  const activeList = useMemo((): QuestionList | undefined => {
    if (route.name === 'dashboard') return lists.find((list) => list.id === 'dashboard')
    if (route.name !== 'list') return undefined
    if (route.id.startsWith('company-all:')) {
      const company = companies.find((item) => `company-all:${item.slug}` === route.id)
      return company
        ? {
            id: route.id,
            name: `All ${company.name} questions`,
            description: `Every question tagged ${company.name}, across all your lists.`,
            questionIds: company.questionIds,
            color: '#8b5cf6',
            createdAt: '',
            updatedAt: '',
            company: company.name,
          }
        : undefined
    }
    return lists.find((list) => list.id === route.id)
  }, [companies, lists, route])

  const stats = useMemo(() => {
    const ids = Object.keys(state.questions)
    const done = ids.filter((id) => state.progress[id]?.done).length
    const attempts = ids.reduce((sum, id) => sum + (state.progress[id]?.doneCount ?? 0), 0)
    const confident = ids.filter((id) =>
      ['Confident', 'Can write with my eyes closed'].includes(state.progress[id]?.confidence),
    ).length
    const redo = ids.filter((id) => state.progress[id]?.redo).length
    return { total: ids.length, done, attempts, confident, redo }
  }, [state.progress, state.questions])

  const recent = useMemo<RecentSolved[]>(
    () =>
      Object.entries(state.progress)
        .filter(([, progress]) => progress.done && progress.lastDoneAt)
        .map(([questionId, progress]) => ({ question: state.questions[questionId], progress }))
        .filter((item): item is RecentSolved => Boolean(item.question))
        .sort((a, b) => Date.parse(b.progress.lastDoneAt ?? '') - Date.parse(a.progress.lastDoneAt ?? ''))
        .slice(0, 8),
    [state.progress, state.questions],
  )

  useEffect(() => {
    const title =
      route.name === 'company' && currentCompany
        ? currentCompany.name
        : route.name === 'list' && activeList
          ? activeList.name
          : route.name === 'companies'
            ? 'Companies'
            : route.name === 'settings'
              ? 'Settings'
              : 'Dashboard'
    document.title = `${title} · DSA Tracker`
  }, [activeList, currentCompany, route.name])

  // ---- Progress handlers (stable identities so table rows can be memoised) -------------------
  const mutateProgress = useCallback(
    (
      questionId: string,
      change: (progress: Progress, title: string) => { progress: Progress; action: Activity['action']; detail: string },
    ) => {
      update((current) => {
        const title = current.questions[questionId]?.title ?? 'Question'
        const result = change(current.progress[questionId] ?? createProgress(), title)
        return pushActivity(
          { ...current, progress: { ...current.progress, [questionId]: touchProgress(result.progress) } },
          createActivity(questionId, result.action, result.detail),
        )
      })
    },
    [update],
  )

  const handlers = useMemo<SheetHandlers>(
    () => ({
      toggleDone: (questionId) =>
        mutateProgress(questionId, (progress, title) => {
          const done = !progress.done
          return {
            progress: {
              ...progress,
              done,
              doneCount: done && progress.doneCount === 0 ? 1 : progress.doneCount,
              lastDoneAt: done ? new Date().toISOString() : progress.lastDoneAt,
            },
            action: done ? 'done' : 'reopened',
            detail: done ? `Marked ${title} done` : `Reopened ${title}`,
          }
        }),
      updateDoneCount: (questionId, amount) =>
        mutateProgress(questionId, (progress, title) => {
          const doneCount = Math.max(0, progress.doneCount + amount)
          return {
            progress: {
              ...progress,
              doneCount,
              // Dropping to zero solves means it is no longer done.
              done: doneCount > 0 ? true : false,
              lastDoneAt: amount > 0 ? new Date().toISOString() : progress.lastDoneAt,
            },
            action: amount > 0 ? 'done' : 'reopened',
            detail: amount > 0 ? `Solved ${title} again (${doneCount}x)` : `Reduced solve count for ${title}`,
          }
        }),
      setConfidence: (questionId, confidence: Confidence) =>
        mutateProgress(questionId, (progress, title) => ({
          progress: { ...progress, confidence },
          action: 'confidence',
          detail: `${title}: confidence ${confidence}`,
        })),
      updateNotes: (questionId, notes) =>
        update((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [questionId]: touchProgress({ ...(current.progress[questionId] ?? createProgress()), notes }),
          },
        })),
      toggleFavorite: (questionId) =>
        mutateProgress(questionId, (progress, title) => ({
          progress: { ...progress, favorite: !progress.favorite },
          action: 'favorite',
          detail: progress.favorite ? `Removed ${title} from favorites` : `Added ${title} to favorites`,
        })),
      toggleRedo: (questionId) =>
        mutateProgress(questionId, (progress, title) => ({
          progress: { ...progress, redo: !progress.redo },
          action: 'redo',
          detail: progress.redo ? `${title} no longer needs a redo` : `Marked ${title} to redo`,
        })),
    }),
    [mutateProgress, update],
  )

  // ---- Lists ----------------------------------------------------------------------------------
  const addList = () => {
    const name = newListName.trim()
    const id = slugify(name)
    if (!id || isSystemList(id)) return
    const now = new Date().toISOString()
    update((current) => ({
      ...current,
      lists: {
        ...current.lists,
        [id]: {
          id,
          name,
          description: 'Custom practice list.',
          questionIds: current.lists[id]?.questionIds ?? [],
          color: colorPool[Object.keys(current.lists).length % colorPool.length],
          createdAt: current.lists[id]?.createdAt ?? now,
          updatedAt: now,
        },
      },
    }))
    navigate(`/list/${encodeURIComponent(id)}`)
    setNewListName('')
    notify('List created', `${name} is ready in the sidebar.`)
  }

  const addManualQuestion = useCallback(
    (title: string, link: string, listId: string) => {
      const platform = link ? platforms.find((item) => link.toLowerCase().includes(item.toLowerCase().replace(/\s/g, ''))) : undefined
      const imported: ImportedQuestion = {
        title: title.trim(),
        difficulty: 'Unknown',
        tags: [],
        links: link && platform ? { [platform]: link } : link ? { LeetCode: link } : {},
      }
      update((current) => {
        const result = addQuestion(current, imported, listId)
        return pushActivity(result.state, createActivity(result.questionId, 'import', `Added ${imported.title}`))
      })
      notify('Question added', `${title.trim()} is now synced across matching lists.`)
    },
    [notify, update],
  )

  const renameList = useCallback(
    (listId: string, name: string) => {
      if (!name.trim() || isSystemList(listId)) return
      update((current) => ({
        ...current,
        lists: { ...current.lists, [listId]: { ...current.lists[listId], name, updatedAt: new Date().toISOString() } },
      }))
    },
    [update],
  )

  const removeQuestionFromList = useCallback(
    (listId: string, questionId: string) => {
      if (isSystemList(listId)) return
      update((current) => {
        const list = current.lists[listId]
        if (!list) return current
        return {
          ...current,
          lists: {
            ...current.lists,
            [listId]: { ...list, questionIds: list.questionIds.filter((id) => id !== questionId), updatedAt: new Date().toISOString() },
          },
        }
      })
      notify('Question removed', 'The question was removed from this list only.')
    },
    [notify, update],
  )

  const deleteList = useCallback(
    (listId: string) => {
      if (isSystemList(listId)) return
      const name = stateRef.current.lists[listId]?.name ?? 'this list'
      if (!window.confirm(`Delete "${name}"? Your progress on its questions is kept.`)) return
      update((current) => {
        const { [listId]: _removed, ...rest } = current.lists
        void _removed
        return { ...current, lists: rest, deletedLists: { ...current.deletedLists, [listId]: new Date().toISOString() } }
      })
      if (route.name === 'list') navigate('/companies')
      notify('List deleted', 'Shared question progress was kept.')
    },
    [navigate, notify, route.name, update],
  )

  // ---- Importing ------------------------------------------------------------------------------
  const handleImport = useCallback(
    (items: ImportedListPayload[]) => {
      let added = 0
      let total = 0
      let target = ''
      update((current) =>
        items.reduce((next, item) => {
          const input = item.fetched
            ? (() => {
                const fetched = item.fetched
                const company = fetched.company
                return {
                  id: githubListId(fetched.repo, fetched.path),
                  name: company ? `${company} · ${fetched.period ?? fetched.label}` : fetched.label,
                  description: `From ${fetched.repo} (${fetched.path}).`,
                  company,
                  period: fetched.period,
                  source: fetched.source,
                  sourceUpdatedAt: fetched.sourceUpdatedAt,
                  parsed: fetched.parsed,
                }
              })()
            : (() => {
                const file = item.file!
                const stem = file.name.replace(/\.[^.]+$/, '')
                const described = describePath(file.name, '')
                const company = file.company ?? described.company
                const hasCompany = file.parsed.questions.some((question) => question.companies?.length)
                return {
                  id: slugify(`file-${stem}`),
                  name: stem,
                  description: `Imported from ${file.name}.`,
                  company: hasCompany ? company : undefined,
                  period: hasCompany ? described.period : undefined,
                  source: { kind: 'file' as const, fileName: file.name },
                  sourceUpdatedAt: file.lastModified,
                  parsed: file.parsed,
                }
              })()
          const result = importList(next, input)
          added += result.added
          total += result.total
          target = input.company ? `/company/${slugify(input.company)}` : `/list/${encodeURIComponent(input.id)}`
          return pushActivity(result.state, createActivity('dashboard', 'import', `Imported ${result.total} questions into ${input.name}`))
        }, current),
      )
      if (items.length === 1 && target) navigate(target)
      notify('Import complete', `${total} questions across ${items.length} list${items.length === 1 ? '' : 's'}; ${added} new.`)
    },
    [navigate, notify, update],
  )

  /** Re-downloads GitHub lists, keeping all progress. Used by the refresh buttons and by sync restore. */
  const refreshLists = useCallback(
    async (listsToRefresh: QuestionList[], quiet = false) => {
      const ids = listsToRefresh.map((list) => list.id)
      setRefreshingIds((current) => [...current, ...ids])
      let failures = 0
      let added = 0
      for (const list of listsToRefresh) {
        const source = list.source
        const [owner, repo] = source?.repo?.split('/') ?? []
        if (!source?.path || !owner || !repo) continue
        try {
          const fetched = await fetchList({ owner, repo, ref: source.ref ?? 'HEAD', path: source.path, kind: 'blob' }, source.path, {
            company: list.company,
            period: list.period,
          })
          update((current) => {
            const result = importList(current, {
              id: list.id,
              name: list.name,
              description: list.description,
              company: list.company,
              period: list.period,
              source: { ...fetched.source, ref: source.ref ?? fetched.source.ref },
              sourceUpdatedAt: fetched.sourceUpdatedAt,
              parsed: fetched.parsed,
            })
            added += result.added
            return result.state
          })
        } catch (error) {
          failures += 1
          if (!quiet) notify('Refresh failed', error instanceof Error ? error.message : `Could not refresh ${list.name}.`)
        }
      }
      setRefreshingIds((current) => current.filter((id) => !ids.includes(id)))
      if (!quiet && !failures) notify('Refreshed', added ? `${added} new questions found. Your progress was kept.` : 'Already up to date.')
      return failures
    },
    [notify, update],
  )

  const refreshList = useCallback(
    (listId: string) => {
      const list = stateRef.current.lists[listId]
      if (list) void refreshLists([list])
    },
    [refreshLists],
  )

  // ---- Settings, backup, restore --------------------------------------------------------------
  const updateSettings = (partial: Partial<TrackerState['settings']>) =>
    update((current) => ({ ...current, settings: { ...current.settings, ...partial } }))

  const updateSyncSettings = useCallback(
    (partial: Partial<TrackerState['settings']['sync']>) =>
      update((current) => ({ ...current, settings: { ...current.settings, sync: { ...current.settings.sync, ...partial } } })),
    [update],
  )

  const updateGoogleSheetsSettings = useCallback(
    (partial: Partial<TrackerState['settings']['googleSheets']>) =>
      update((current) => ({
        ...current,
        settings: { ...current.settings, googleSheets: { ...current.settings.googleSheets, ...partial } },
      })),
    [update],
  )

  const setPlatformEnabled = (platform: Platform, enabled: boolean) =>
    updateSettings({ enabledPlatforms: { ...state.settings.enabledPlatforms, [platform]: enabled } })

  const download = (text: string, name: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportData = () => {
    download(JSON.stringify(stateRef.current, null, 2), 'dsa-tracker-backup.json')
    notify('Full backup exported', 'Everything, including imported list contents, was downloaded.')
  }

  const exportProgress = () => {
    download(exportBundleText(stateRef.current), 'dsa-tracker-progress.json')
    notify('Progress file exported', 'Import it on another device to merge your progress.')
  }

  const importProgressFile = async (file: File) => {
    try {
      const bundle = bundleFromText(await file.text())
      const merged = mergeBundle(stateRef.current, bundle)
      update(() => merged.state)
      // Lists that only exist in the file are downloaded from their GitHub sources.
      await restoreMissingLists(merged.restore)
      notify('Progress merged', `Newest edits per question won. ${merged.restore.length ? `${merged.restore.length} lists downloaded.` : ''}`)
    } catch (error) {
      notify('Import failed', error instanceof Error ? error.message : 'Could not read that file.')
    }
  }

  const restoreDefaults = () => {
    if (!window.confirm('Reset everything on this device? Export a backup first if you want to keep your data.')) return
    resetState()
    const next = createInitialState()
    update(() => next)
    navigate('/')
    notify('Tracker reset', 'Local tracker data has been cleared.')
  }

  // ---- GitHub repo sync -----------------------------------------------------------------------
  /** Downloads reference lists that another device had imported. */
  const restoreMissingLists = useCallback(
    async (missing: QuestionList[]) => {
      for (const list of missing) {
        const source = list.source
        const [owner, repo] = source?.repo?.split('/') ?? []
        if (!source?.path || !owner || !repo) continue
        try {
          const fetched = await fetchList({ owner, repo, ref: source.ref ?? 'HEAD', path: source.path, kind: 'blob' }, source.path, {
            company: list.company,
            period: list.period,
            skipDate: true,
            repoPushedAt: list.sourceUpdatedAt,
          })
          update((current) =>
            importList(current, {
              id: list.id,
              name: list.name,
              description: list.description,
              company: list.company,
              period: list.period,
              source,
              sourceUpdatedAt: list.sourceUpdatedAt,
              parsed: fetched.parsed,
            }).state,
          )
        } catch {
          // Leave it for the next sync; the reference is still in the remote file.
        }
      }
    },
    [update],
  )

  const runSync = useCallback(
    async (mode: 'manual' | 'auto') => {
      const settings = stateRef.current.settings.sync
      if (!syncConfigured(settings) || syncing.current) return
      syncing.current = true
      lastSyncAt.current = Date.now()
      updateSyncSettings({ status: 'syncing', message: 'Syncing with GitHub...' })
      try {
        const outcome = await syncWithGithub(settings, () => stateRef.current, (next) => update(() => next))
        if (outcome.restore.length) await restoreMissingLists(outcome.restore)
        lastSyncedData.current = syncData(stateRef.current)
        updateSyncSettings({
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
          message: outcome.pushed ? 'Synced. Local changes were saved to GitHub.' : 'Synced. Already up to date.',
        })
        if (mode === 'manual') notify('Synced with GitHub', outcome.pushed ? 'Your progress was saved to the repo.' : 'Everything is up to date.')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Sync failed.'
        updateSyncSettings({ status: 'error', message })
        if (mode === 'manual') notify('Sync failed', message)
      } finally {
        syncing.current = false
      }
    },
    [notify, restoreMissingLists, update, updateSyncSettings],
  )

  const connectSync = async (repo: string, token: string) => {
    setGithubToken(token)
    const slug = repoSlug(repo)
    updateSyncSettings({ repo: slug, status: 'idle', message: 'Checking access...' })
    try {
      const access = await checkRepoAccess({ ...stateRef.current.settings.sync, repo: slug })
      updateSyncSettings({
        message: access.private ? 'Connected to a private repo.' : 'Connected, but this repo is PUBLIC: anyone can read your notes. Use a private repo.',
      })
      await runSync('manual')
    } catch (error) {
      updateSyncSettings({ status: 'error', message: error instanceof Error ? error.message : 'Could not reach that repo.' })
    }
  }

  const disconnectSync = () => {
    setGithubToken('')
    updateSyncSettings({ repo: '', status: 'idle', lastSyncedAt: undefined, message: 'Disconnected. Local data was kept.' })
  }

  // Pull on load and when the tab regains focus; push shortly after edits.
  useEffect(() => {
    const settings = state.settings.sync
    if (!settings.auto || !syncConfigured(settings)) return
    if (lastSyncedData.current === null) {
      lastSyncedData.current = []
      void runSync('auto')
      return
    }
    if (sameData(lastSyncedData.current, syncData(state))) return
    if (syncTimeout.current) clearTimeout(syncTimeout.current)
    syncTimeout.current = setTimeout(() => void runSync('auto'), 4000)
  }, [runSync, state])

  useEffect(() => {
    const onVisible = () => {
      const settings = stateRef.current.settings.sync
      if (document.visibilityState === 'visible' && settings.auto && Date.now() - lastSyncAt.current > 30_000) void runSync('auto')
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [runSync])

  // ---- Google Sheets (write-only backup) ------------------------------------------------------
  const runSheetsSync = useCallback(
    async (mode: 'manual' | 'auto' = 'manual') => {
      const spreadsheetId = stateRef.current.settings.googleSheets.spreadsheetId
      if (!spreadsheetId) {
        updateGoogleSheetsSettings({ status: 'needs-config', message: 'Paste a valid Google Sheets URL before syncing.' })
        return
      }
      try {
        updateGoogleSheetsSettings({ status: 'syncing', message: 'Syncing tracker data to Google Sheets...' })
        const snapshot = syncData(stateRef.current)
        await syncTrackerToGoogleSheets(stateRef.current, spreadsheetId)
        lastSheetsData.current = snapshot
        updateGoogleSheetsSettings({
          enabled: true,
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
          message: mode === 'auto' ? 'Auto-synced to Google Sheets.' : 'Synced to Google Sheets.',
        })
        if (mode === 'manual') notify('Google Sheets synced', 'Your tracker database was updated.')
      } catch (error) {
        updateGoogleSheetsSettings({ status: 'error', message: error instanceof Error ? error.message : 'Google Sheets sync failed.' })
        if (mode === 'manual') notify('Google Sheets sync failed', 'Check the settings panel for details.')
      }
    },
    [notify, updateGoogleSheetsSettings],
  )

  useEffect(() => {
    const sheets = state.settings.googleSheets
    if (!sheets.enabled || !sheets.spreadsheetId || sheets.status === 'syncing') return
    if (sameData(lastSheetsData.current, syncData(state))) return
    if (sheetsTimeout.current) clearTimeout(sheetsTimeout.current)
    sheetsTimeout.current = setTimeout(() => void runSheetsSync('auto'), 1800)
  }, [runSheetsSync, state])

  // ---- Render ---------------------------------------------------------------------------------
  const sidebarLists = lists.filter((list) => list.id !== 'dashboard' && !list.company)
  const topCompanies = companies.slice(0, 8)

  const listSheet = activeList ? (
    <ListSheet
      key={activeList.id}
      list={activeList}
      state={state}
      handlers={handlers}
      renameList={renameList}
      removeQuestionFromList={removeQuestionFromList}
      deleteList={deleteList}
      addManualQuestion={(title, link) => addManualQuestion(title, link, activeList.id)}
      refreshList={refreshList}
      refreshing={refreshingIds.includes(activeList.id)}
      allLists={lists}
    />
  ) : null

  const heading = (() => {
    if (route.name === 'companies') return { eyebrow: 'Interview prep', title: 'Companies', text: 'Pick a company to see every list you have for it.' }
    if (route.name === 'company')
      return {
        eyebrow: 'Company',
        title: currentCompany?.name ?? 'Company not found',
        text: currentCompany ? 'Open a list to track your progress on it.' : 'Import a list for this company from the Companies page.',
      }
    if (route.name === 'list' && activeList)
      return { eyebrow: activeList.company ? `${activeList.company} list` : 'Practice list', title: activeList.name, text: activeList.description }
    if (route.name === 'list') return { eyebrow: 'Practice list', title: 'List not found', text: 'It may have been deleted on another device.' }
    return { eyebrow: 'Unified tracker', title: 'Dashboard', text: 'A unified view across every imported and custom list.' }
  })()

  const crumb =
    route.name === 'company'
      ? { label: 'All companies', to: '/companies' }
      : route.name === 'list' && activeList?.company
        ? { label: `${activeList.company} lists`, to: `/company/${slugify(activeList.company)}` }
        : route.name === 'list'
          ? { label: 'Dashboard', to: '/' }
          : null

  return (
    <div className={clsx('app-shell', state.settings.compactMode && 'compact')}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <strong>DSA Tracker</strong>
            <span>Synced practice lists</span>
          </div>
        </div>

        <button className={clsx('nav-item', route.name === 'dashboard' && 'active')} type="button" onClick={() => navigate('/')}>
          <Home size={18} />
          <span>Dashboard</span>
        </button>

        <button className={clsx('nav-item', ['companies', 'company'].includes(route.name) && 'active')} type="button" onClick={() => navigate('/companies')}>
          <Building2 size={18} />
          <span>Companies</span>
        </button>

        {topCompanies.length > 0 && (
          <div className="sidebar-section">
            <div className="sidebar-label">Your companies</div>
            <div className="list-nav">
              {topCompanies.map((company) => (
                <button
                  className={clsx('list-link', currentCompany?.slug === company.slug && 'active')}
                  type="button"
                  key={company.slug}
                  onClick={() => navigate(`/company/${company.slug}`)}
                >
                  <span className="list-dot" style={{ background: 'var(--accent)' }} />
                  <span>
                    <strong>{company.name}</strong>
                    <small>
                      {company.listIds.length} list{company.listIds.length === 1 ? '' : 's'} · {company.done}/{company.questionIds.length}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="sidebar-section">
          <div className="sidebar-label">Lists</div>
          <div className="list-nav">
            {sidebarLists.map((list) => {
              const completion = listCompletion(list, state.progress)
              return (
                <button
                  className={clsx('list-link', route.name === 'list' && route.id === list.id && 'active')}
                  type="button"
                  key={list.id}
                  onClick={() => navigate(`/list/${encodeURIComponent(list.id)}`)}
                >
                  <span className="list-dot" style={{ background: list.color }} />
                  <span>
                    <strong>{list.name}</strong>
                    <small>
                      {completion.done}/{completion.total} done
                    </small>
                  </span>
                  <em>{completion.percent}%</em>
                </button>
              )
            })}
          </div>
        </div>

        <div className="quick-create">
          <input
            aria-label="New list name"
            placeholder="Create a list"
            value={newListName}
            onChange={(event) => setNewListName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') addList()
            }}
          />
          <button type="button" aria-label="Add list" onClick={addList}>
            <Plus size={18} />
          </button>
        </div>

        <button className={clsx('nav-item', route.name === 'settings' && 'active')} type="button" onClick={() => navigate('/settings')}>
          <Settings size={18} />
          <span>Settings</span>
        </button>
      </aside>

      <main className="workspace">
        {route.name === 'settings' ? (
          <SettingsView
            state={state}
            updateSettings={updateSettings}
            setPlatformEnabled={setPlatformEnabled}
            exportData={exportData}
            exportProgress={exportProgress}
            importProgressFile={importProgressFile}
            restoreDefaults={restoreDefaults}
            updateGoogleSheetsSettings={updateGoogleSheetsSettings}
            runSheetsSync={() => void runSheetsSync('manual')}
            updateSyncSettings={updateSyncSettings}
            connectSync={connectSync}
            disconnectSync={disconnectSync}
            syncNow={() => void runSync('manual')}
            notify={notify}
          />
        ) : (
          <>
            <section className="topbar">
              <div>
                {crumb && (
                  <button type="button" className="crumb" onClick={() => navigate(crumb.to)}>
                    <ArrowLeft size={14} />
                    {crumb.label}
                  </button>
                )}
                <p className="eyebrow">{heading.eyebrow}</p>
                <h1>{heading.title}</h1>
                <p>{heading.text}</p>
              </div>
              <div className="top-actions">
                <button className="icon-button" type="button" title="Export full backup" aria-label="Export full backup" onClick={exportData}>
                  <Download size={18} />
                </button>
                <button className="icon-button" type="button" title="Settings" aria-label="Settings" onClick={() => navigate('/settings')}>
                  <Settings size={18} />
                </button>
              </div>
            </section>

            {route.name === 'dashboard' && (
              <>
                {stats.total === 0 && <ImportPanel onImport={handleImport} />}
                <Dashboard state={state} stats={stats} recent={recent} companies={companies} navigate={navigate} />
              </>
            )}
            {route.name === 'dashboard' && listSheet}

            {route.name === 'companies' && <CompaniesView companies={companies} open={navigate} onImport={handleImport} />}

            {route.name === 'company' && currentCompany && (
              <CompanyView
                company={currentCompany}
                state={state}
                open={navigate}
                onImport={handleImport}
                deleteList={deleteList}
                refreshList={refreshList}
                refreshingIds={refreshingIds}
              />
            )}

            {route.name === 'list' && listSheet}
          </>
        )}
      </main>
      {toast && <ToastNotice toast={toast} />}
    </div>
  )
}

function Dashboard({
  state,
  stats,
  recent,
  companies,
  navigate,
}: {
  state: TrackerState
  stats: { total: number; done: number; attempts: number; confident: number; redo: number }
  recent: RecentSolved[]
  companies: CompanySummary[]
  navigate: (path: string) => void
}) {
  const cards = [
    { label: 'Solved', value: `${stats.done}/${stats.total}`, icon: CheckCircle2 },
    { label: 'Total solves', value: stats.attempts, icon: BarChart3 },
    { label: 'High confidence', value: stats.confident, icon: Sparkles },
    { label: 'To redo', value: stats.redo, icon: RotateCcw },
    { label: 'Lists', value: Object.keys(state.lists).length - 2, icon: LayoutList },
  ]
  const remaining = Math.max(stats.total - stats.done, 0)
  const difficultyCounts = Object.values(state.questions).reduce(
    (counts, question) => ({
      ...counts,
      [question.difficulty]: counts[question.difficulty] + 1,
    }),
    { Easy: 0, Medium: 0, Hard: 0, Unknown: 0 } as Record<Question['difficulty'], number>,
  )

  return (
    <section className="dashboard-grid">
      <div className="metric-row">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <div className="metric-card" key={card.label}>
              <Icon size={20} />
              <span>{card.label}</span>
              <strong>{card.value}</strong>
            </div>
          )
        })}
      </div>
      <div className="chart-row">
        <PiePanel
          title="Completion"
          center={`${stats.total ? Math.round((stats.done / stats.total) * 100) : 0}%`}
          legend={[
            { label: 'Done', value: stats.done, color: 'var(--success)' },
            { label: 'Remaining', value: remaining, color: 'var(--neutral-chart)' },
          ]}
        />
        <PiePanel
          title="Difficulty mix"
          center={`${stats.total}`}
          legend={[
            { label: 'Easy', value: difficultyCounts.Easy, color: 'var(--easy)' },
            { label: 'Medium', value: difficultyCounts.Medium, color: 'var(--medium)' },
            { label: 'Hard', value: difficultyCounts.Hard, color: 'var(--hard)' },
            { label: 'Unknown', value: difficultyCounts.Unknown, color: 'var(--unknown)' },
          ]}
        />
      </div>
      {recent.length > 0 && (
        <div className="recent-panel">
          <div className="panel-heading">
            <h2>Recently solved</h2>
            <span>{recent.length} solves</span>
          </div>
          <div className="activity-list">
            {recent.map((item) => (
              <button
                type="button"
                className="activity-item"
                key={`${item.question.id}-${item.progress.lastDoneAt}`}
                onClick={() => navigate('/')}
              >
                <span>{item.question.title}</span>
                <small>{formatDate(item.progress.lastDoneAt)}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="company-panel">
        <div className="panel-heading">
          <div>
            <h2>Companies</h2>
            <p>Open a company to see all of its lists and track progress on one.</p>
          </div>
          <button type="button" onClick={() => navigate('/companies')}>
            All companies
          </button>
        </div>
        <div className="company-preview">
          {companies.slice(0, 6).map((company) => (
            <button type="button" key={company.slug} onClick={() => navigate(`/company/${company.slug}`)}>
              <strong>{company.name}</strong>
              <span>
                {company.listIds.length} lists · {company.done}/{company.questionIds.length}
              </span>
            </button>
          ))}
          {companies.length === 0 && <p className="empty-copy">Import a company-wise list from a GitHub link to get started.</p>}
        </div>
      </div>
    </section>
  )
}

function PiePanel({
  title,
  center,
  legend,
}: {
  title: string
  center: string
  legend: { label: string; value: number; color: string }[]
}) {
  const total = legend.reduce((sum, item) => sum + item.value, 0)
  let cursor = 0
  const gradient =
    total === 0
      ? 'var(--track) 0 100%'
      : legend
          .map((item) => {
            const start = cursor
            const end = cursor + (item.value / total) * 100
            cursor = end
            return `${item.color} ${start}% ${end}%`
          })
          .join(', ')

  return (
    <div className="chart-panel">
      <div className="panel-heading">
        <h2>{title}</h2>
        <span>{total} questions</span>
      </div>
      <div className="pie-layout">
        <div className="pie-chart" style={{ background: `conic-gradient(${gradient})` }}>
          <span>{center}</span>
        </div>
        <div className="pie-legend">
          {legend.map((item) => (
            <span key={item.label}>
              <i style={{ background: item.color }} />
              {item.label}
              <strong>{item.value}</strong>
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function SettingsView({
  state,
  updateSettings,
  setPlatformEnabled,
  exportData,
  exportProgress,
  importProgressFile,
  restoreDefaults,
  updateGoogleSheetsSettings,
  runSheetsSync,
  updateSyncSettings,
  connectSync,
  disconnectSync,
  syncNow,
  notify,
}: {
  state: TrackerState
  updateSettings: (settings: Partial<TrackerState['settings']>) => void
  setPlatformEnabled: (platform: Platform, enabled: boolean) => void
  exportData: () => void
  exportProgress: () => void
  importProgressFile: (file: File) => Promise<void>
  restoreDefaults: () => void
  updateGoogleSheetsSettings: (settings: Partial<TrackerState['settings']['googleSheets']>) => void
  runSheetsSync: () => void
  updateSyncSettings: (settings: Partial<TrackerState['settings']['sync']>) => void
  connectSync: (repo: string, token: string) => Promise<void>
  disconnectSync: () => void
  syncNow: () => void
  notify: (title: string, message: string) => void
}) {
  const setTheme = (theme: ThemePreference) => updateSettings({ theme })
  const googleSheets = state.settings.googleSheets
  const sync = state.settings.sync
  const [repoDraft, setRepoDraft] = useState(sync.repo)
  const [tokenDraft, setTokenDraft] = useState(getGithubToken)
  const progressInput = useRef<HTMLInputElement>(null)
  const connected = syncConfigured(sync)

  return (
    <section className="settings-page">
      <div className="topbar">
        <div>
          <p className="eyebrow">Preferences</p>
          <h1>Settings</h1>
          <p>These settings persist in this browser.</p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <div>
              <h2>Theme studio</h2>
              <p>Each theme changes colors, contrast, and typography.</p>
            </div>
          </div>
          <div className="theme-grid">
            {themeOptions.map((theme) => {
              const Icon = theme.icon
              const active =
                state.settings.theme === theme.id ||
                (theme.id === 'beige' && state.settings.theme === 'light') ||
                (theme.id === 'black' && state.settings.theme === 'dark')
              return (
                <button
                  type="button"
                  className={clsx('theme-card', `theme-card-${theme.id}`, active && 'active')}
                  key={theme.id}
                  onClick={() => setTheme(theme.id)}
                >
                  <Icon size={18} />
                  <strong>{theme.name}</strong>
                  <span>{theme.description}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="settings-panel">
          <h2>Question table</h2>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.showSolvedInLists}
              onChange={(event) => updateSettings({ showSolvedInLists: event.target.checked })}
            />
            <span>Show solved questions in lists</span>
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.compactMode}
              onChange={(event) => updateSettings({ compactMode: event.target.checked })}
            />
            <span>Compact table density</span>
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.showDifficulty}
              onChange={(event) => updateSettings({ showDifficulty: event.target.checked })}
            />
            <span>Show difficulty column</span>
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.showTopics}
              onChange={(event) => updateSettings({ showTopics: event.target.checked })}
            />
            <span>Show topic names</span>
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.showFrequency}
              onChange={(event) => updateSettings({ showFrequency: event.target.checked })}
            />
            <span>Show frequency column (company lists)</span>
          </label>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={state.settings.showNotes}
              onChange={(event) => updateSettings({ showNotes: event.target.checked })}
            />
            <span>Show notes column</span>
          </label>
        </div>

        <div className="settings-panel">
          <h2>Platform tracking</h2>
          <div className="platform-settings compact-platforms">
            {platforms.map((platform) => (
              <label key={platform}>
                <input
                  type="checkbox"
                  checked={state.settings.enabledPlatforms[platform]}
                  onChange={(event) => setPlatformEnabled(platform, event.target.checked)}
                />
                <img
                  src={`https://www.google.com/s2/favicons?domain=${platformMeta[platform].domain}&sz=32`}
                  alt=""
                  width="16"
                  height="16"
                />
                <span>{platform}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <div>
              <h2>Sync between devices (GitHub)</h2>
              <p>
                Your progress is saved as one JSON file in a <strong>private</strong> GitHub repo you own, so localhost and your
                GitHub Pages site stay in step. The token is stored only in this browser.
              </p>
            </div>
            {connected && (
              <button type="button" className="save-settings" onClick={syncNow}>
                <Cloud size={17} />
                Sync now
              </button>
            )}
          </div>
          <div className="sheets-sync-grid">
            <label>
              Private repo (owner/name)
              <input value={repoDraft} placeholder="rohang1411/dsa-tracker-data" onChange={(event) => setRepoDraft(event.target.value)} />
            </label>
            <label>
              Fine-grained token (Contents: read and write on that repo)
              <input type="password" value={tokenDraft} placeholder="github_pat_..." autoComplete="off" onChange={(event) => setTokenDraft(event.target.value)} />
            </label>
            <label>
              File path
              <input value={sync.path} onChange={(event) => updateSyncSettings({ path: event.target.value })} />
            </label>
            <label>
              Branch (blank = default)
              <input value={sync.branch} onChange={(event) => updateSyncSettings({ branch: event.target.value })} />
            </label>
          </div>
          <div className="settings-actions">
            <button type="button" disabled={!repoDraft.trim() || !tokenDraft.trim()} onClick={() => void connectSync(repoDraft, tokenDraft)}>
              <Save size={17} />
              {connected ? 'Update and sync' : 'Connect and sync'}
            </button>
            {connected && (
              <button type="button" className="danger-button" onClick={disconnectSync}>
                <X size={17} />
                Disconnect
              </button>
            )}
            <label className="toggle-row inline-toggle">
              <input type="checkbox" checked={sync.auto} onChange={(event) => updateSyncSettings({ auto: event.target.checked })} />
              <span>Sync automatically</span>
            </label>
          </div>
          <div className={clsx('sync-status', `sync-status-${sync.status}`)}>
            <strong>{sync.status}</strong>
            <span>
              {sync.message}
              {sync.lastSyncedAt ? ` Last synced ${formatDate(sync.lastSyncedAt)}.` : ''}
            </span>
          </div>
          <p className="settings-copy">
            Merge rule: for each question the most recent edit wins, so you can use both sites. Imported GitHub lists are synced as
            links and re-downloaded on the other device; custom lists are synced in full.
          </p>
        </div>

        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <div>
              <h2>Progress file (no account needed)</h2>
              <p>Move progress by hand: export on one device, import on the other. Importing merges; it never overwrites newer edits.</p>
            </div>
            <div className="settings-actions">
              <button type="button" onClick={exportProgress}>
                <Download size={17} />
                Export progress
              </button>
              <button type="button" onClick={() => progressInput.current?.click()}>
                <Upload size={17} />
                Import and merge
              </button>
              <input
                ref={progressInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void importProgressFile(file).catch(() => notify('Import failed', 'Could not read that file.'))
                }}
              />
            </div>
          </div>
        </div>

        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <div>
              <h2>Google Sheets database</h2>
              <p>Paste one spreadsheet link. The app writes normalized tracker tables into that file.</p>
            </div>
            <button type="button" className="save-settings" onClick={runSheetsSync}>
              <Save size={17} />
              Connect / sync
            </button>
          </div>
          <div className="sheets-sync-grid">
            <label>
              Spreadsheet link
              <input
                value={googleSheets.spreadsheetUrl}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                onChange={(event) => {
                  const spreadsheetUrl = event.target.value
                  updateGoogleSheetsSettings({
                    spreadsheetUrl,
                    spreadsheetId: extractSpreadsheetId(spreadsheetUrl),
                    status: spreadsheetUrl ? 'ready' : 'idle',
                    message: spreadsheetUrl
                      ? 'Ready to connect with Google and sync.'
                      : 'Paste a Google Sheets link and connect with Google to enable sync.',
                  })
                }}
              />
            </label>
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={googleSheets.enabled}
                onChange={(event) =>
                  updateGoogleSheetsSettings({
                    enabled: event.target.checked,
                    status: event.target.checked ? 'ready' : 'idle',
                    message: event.target.checked
                      ? 'Auto-sync is enabled. Changes will sync after authorization.'
                      : 'Auto-sync is paused.',
                  })
                }
              />
              <span>Auto-sync changes to this spreadsheet</span>
            </label>
          </div>
          <div className={clsx('sync-status', `sync-status-${googleSheets.status}`)}>
            <strong>{googleSheets.status.replace('-', ' ')}</strong>
            <span>
              {googleSheets.message}
              {googleSheets.lastSyncedAt ? ` Last synced ${formatDate(googleSheets.lastSyncedAt)}.` : ''}
            </span>
          </div>
          {!import.meta.env.VITE_GOOGLE_CLIENT_ID && (
            <p className="settings-copy">
              Add <code>VITE_GOOGLE_CLIENT_ID</code> to <code>.env.local</code> to enable Google OAuth writes.
              A spreadsheet editor link alone cannot authorize API updates.
            </p>
          )}
        </div>

        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <div>
              <h2>Data and cache</h2>
              <p>Tracker data, notes, and preferences are saved in this browser automatically. A full backup includes imported list contents.</p>
            </div>
            <div className="settings-actions">
              <button type="button" onClick={exportData}>
                <Download size={17} />
                Full backup
              </button>
              <button type="button" className="danger-button" onClick={restoreDefaults}>
                <RotateCcw size={17} />
                Reset
              </button>
            </div>
          </div>
        </div>

        <div className="settings-panel wide compact-help">
          <h2>Import format hints</h2>
          <div className="hint-grid">
            <span>title / problem / question</span>
            <span>difficulty / level</span>
            <span>frequency, acceptance</span>
            <span>topics / tags / company</span>
            <span>link / url, hyperlinked titles</span>
            <span>any other column is kept</span>
          </div>
          <button type="button" className="close-chip">
            <X size={15} />
            CSV, TSV, Markdown tables or bullets, JSON, XLSX
          </button>
        </div>
      </div>
    </section>
  )
}

function ToastNotice({ toast }: { toast: Toast }) {
  return (
    <div className="toast" role="status" aria-live="polite">
      <CheckCircle2 size={18} />
      <div>
        <strong>{toast.title}</strong>
        <span>{toast.message}</span>
      </div>
    </div>
  )
}

export default App
