import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, Building2, CheckCircle2, Home, Menu, Plus, Settings, Sparkles, X } from 'lucide-react'
import './App.css'
import './themes.css'
import './motion.css'
import { ImportPanel } from './components/ImportPanel'
import type { ImportedListPayload } from './components/ImportPanel'
import { CompaniesView, CompanyView } from './components/CompanyViews'
import { Dashboard } from './components/Dashboard'
import type { RecentSolved } from './components/Dashboard'
import { ListSheet } from './components/ListSheet'
import type { SheetHandlers } from './components/ListSheet'
import { SettingsView } from './components/SettingsView'
import type { BackupControls } from './components/SettingsView'
import {
  backupPermission,
  backupSupported,
  chooseBackupFile,
  forgetBackupHandle,
  loadBackupHandle,
  readBackupText,
  requestPersistentStorage,
  writeBackupText,
} from './backup'
import type { BackupHandle } from './backup'
import { createInitialState, createProgress, platforms } from './data'
import { fetchGroupParts } from './github'
import { slugify } from './importers'
import { GoogleAuthError, syncTrackerToGoogleSheets } from './sheetsSync'
import { useFeed } from './useFeed'
import { createPersister, loadState, resetState, setGithubToken } from './storage'
import { buildBundle, bundleFromText, clearSyncCache, exportBundleText, mergeBundle, repoSlug, syncConfigured, syncWithGithub, checkRepoAccess } from './sync'
import { addQuestion, colorPool, importGroup, isSystemList, listCompletion, removeQuestionFromListState, stepDoneCount, summarizeCompanies, toggleDoneProgress, toggleFollowUpProgress, touchProgress } from './tracker'
import type { CompanySummary } from './tracker'
import type { Activity, Confidence, ImportedQuestion, ListSource, Platform, Progress, QuestionList, TrackerState } from './types'

type Toast = { title: string; message: string; id: number }

/** Automatic Google Sheets writes wait this long after the last edit; each one rewrites every table. */
const SHEETS_DEBOUNCE_MS = 20_000

/** Identity snapshot of the data that sync cares about; comparing it is O(1) instead of stringifying state. */
const syncData = (current: TrackerState) => [current.questions, current.lists, current.progress, current.deletedLists]
const sameData = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index])

/** True when anything the Sheets copy contains was edited or deleted after `since`. */
const changedSince = (current: TrackerState, since: string) => {
  const after = (value?: string) => Boolean(value) && (value as string) > since
  return (
    Object.values(current.progress).some((item) => after(item.updatedAt)) ||
    Object.values(current.questions).some((item) => after(item.updatedAt)) ||
    Object.values(current.lists).some((item) => after(item.updatedAt) || after(item.importedAt)) ||
    Object.values(current.deletedLists ?? {}).some(after)
  )
}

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
  const feed = useFeed()
  const stateRef = useRef(state)
  const [path, navigate] = useRoute()
  const route = parseRoute(path)
  const [toast, setToast] = useState<Toast | null>(null)
  const [refreshingIds, setRefreshingIds] = useState<string[]>([])
  const [newListName, setNewListName] = useState('')
  const [creatingList, setCreatingList] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null)
  const toastTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const persist = useRef(createPersister()).current
  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sheetsTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncing = useRef(false)
  const lastSyncAt = useRef(0)
  const lastSyncedData = useRef<unknown>(null)
  const lastSheetsData = useRef<unknown>(null)
  const sheetsBusy = useRef(false)
  const sheetsFailures = useRef(0)
  const sheetsBlockedUntil = useRef(0)
  const sheetsAuthNoticeShown = useRef(false)
  const syncFailures = useRef(0)
  const syncBlockedUntil = useRef(0)
  const dirtySince = useRef(0)
  const backupHandle = useRef<BackupHandle | null>(null)
  const backupTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastBackedData = useRef<unknown>(null)
  const backupBusy = useRef(false)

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
    setToast({ title, message, id: Date.now() + Math.random() })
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

  // Themes are plain `data-theme` values; "system" picks Claude or Midnight and follows the OS.
  useEffect(() => {
    const root = document.documentElement
    const choice = state.settings.theme
    const resolve = () => {
      if (choice === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'black' : 'beige'
      return choice === 'light' ? 'beige' : choice === 'dark' ? 'black' : choice
    }
    const next = resolve()
    // Cross-fade colours when the theme changes (not on first load); motion.css reads this class.
    if (root.dataset.theme && root.dataset.theme !== next) {
      root.classList.add('theme-fade')
      window.setTimeout(() => root.classList.remove('theme-fade'), 480)
    }
    root.dataset.theme = next
    if (choice !== 'system') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => (root.dataset.theme = resolve())
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [state.settings.theme])

  // ---- Derived data ---------------------------------------------------------------------------
  const companies = useMemo(() => summarizeCompanies(state), [state])
  const favoriteIds = useMemo(
    () => Object.entries(state.progress).filter(([id, progress]) => progress.favorite && state.questions[id]).map(([id]) => id),
    [state.progress, state.questions],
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
    return lists.find((list) => list.id === route.id) ?? lists.find((list) => list.legacyIds?.includes(route.id))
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

  // A new screen starts at the top, instantly (smooth scrolling is for scrolling, not for arriving).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [path])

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
          const next = toggleDoneProgress(progress)
          return {
            progress: next,
            action: next.done ? 'done' : 'reopened',
            detail: next.done ? `Marked ${title} done` : `Reopened ${title}`,
          }
        }),
      updateDoneCount: (questionId, amount) =>
        mutateProgress(questionId, (progress, title) => {
          const next = stepDoneCount(progress, amount)
          return {
            progress: next,
            action: amount > 0 ? 'done' : 'reopened',
            detail: amount > 0 ? `Solved ${title} again (${next.doneCount}x)` : `Reduced solve count for ${title}`,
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
      toggleFollowUp: (questionId, variationId) =>
        update((current) => ({
          ...current,
          progress: {
            ...current.progress,
            [questionId]: touchProgress(toggleFollowUpProgress(current.progress[questionId] ?? createProgress(), variationId)),
          },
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
    const clash = stateRef.current.lists[id]
    if (clash && (clash.source || clash.company)) {
      // Never turn an imported list into a custom one by reusing its name.
      notify('Name already used', `"${clash.name}" is an imported list. Pick a different name.`)
      return
    }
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
    setCreatingList(false)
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
      update((current) => removeQuestionFromListState(current, listId, questionId))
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
        items.reduce((next, { group }) => {
          const result = importGroup(next, group)
          added += result.added
          total += result.total
          target = group.company ? `/company/${slugify(group.company)}` : `/list/${encodeURIComponent(group.id)}`
          return pushActivity(result.state, createActivity('dashboard', 'import', `Imported ${result.total} questions into ${group.name}`))
        }, current),
      )
      if (items.length === 1 && target) navigate(target)
      notify('Import complete', `${total} questions across ${items.length} list${items.length === 1 ? '' : 's'}; ${added} new.`)
    },
    [navigate, notify, update],
  )

  /** Re-downloads GitHub lists (every file of each), keeping all progress. Used by refresh buttons and sync restore. */
  const refreshLists = useCallback(
    async (listsToRefresh: QuestionList[], quiet = false) => {
      const ids = listsToRefresh.map((list) => list.id)
      setRefreshingIds((current) => [...current, ...ids])
      let failures = 0
      let added = 0
      for (const list of listsToRefresh) {
        try {
          const fetched = await fetchGroupParts(list)
          if (!fetched) continue
          update((current) => {
            const result = importGroup(current, {
              id: list.id,
              name: list.name,
              description: list.description,
              company: list.company,
              source: { ...(list.source as ListSource), parts: undefined },
              sourceUpdatedAt: fetched.sourceUpdatedAt,
              parts: fetched.parts,
              mode: 'replace',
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
    clearSyncCache()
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
        try {
          const fetched = await fetchGroupParts(list, { skipDate: true, repoPushedAt: list.sourceUpdatedAt })
          if (!fetched) continue
          update((current) =>
            importGroup(current, {
              id: list.id,
              name: list.name,
              description: list.description,
              company: list.company,
              source: { ...(list.source as ListSource), parts: undefined },
              sourceUpdatedAt: list.sourceUpdatedAt ?? fetched.sourceUpdatedAt,
              parts: fetched.parts,
              mode: 'replace',
            }).state,
          )
        } catch {
          // Leave it for the next sync; the reference is still in the remote file.
        }
      }
    },
    [update],
  )

  /**
   * One sync run. `intent: 'edit'` means "this device has new edits": it tries a direct push with the
   * remote version it already knows, one request. `intent: 'pull'` is a conditional read. Auto runs back
   * off after failures and stand down until the rate limit resets, so a bad token or a quota problem can
   * never turn into a request loop.
   */
  const runSync = useCallback(
    async (mode: 'manual' | 'auto', intent: 'edit' | 'pull' = 'pull') => {
      const settings = stateRef.current.settings.sync
      if (!syncConfigured(settings) || syncing.current) return
      if (mode === 'auto' && Date.now() < syncBlockedUntil.current) {
        if (syncTimeout.current) clearTimeout(syncTimeout.current)
        syncTimeout.current = setTimeout(() => void runSync('auto', intent), syncBlockedUntil.current - Date.now() + 250)
        return
      }
      syncing.current = true
      lastSyncAt.current = Date.now()
      updateSyncSettings({ status: 'syncing', message: 'Syncing with GitHub...' })
      try {
        const outcome = await syncWithGithub(settings, () => stateRef.current, (next) => update(() => next), intent)
        if (outcome.restore.length) await restoreMissingLists(outcome.restore)
        lastSyncedData.current = syncData(stateRef.current)
        dirtySince.current = 0
        syncFailures.current = 0
        syncBlockedUntil.current = 0
        updateSyncSettings({
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
          message: outcome.pushed ? 'Synced. Local changes were saved to GitHub.' : 'Synced. Already up to date.',
        })
        if (mode === 'manual') notify('Synced with GitHub', outcome.pushed ? 'Your progress was saved to the repo.' : 'Everything is up to date.')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Sync failed.'
        syncFailures.current += 1
        const retryAt = (error as { retryAt?: number }).retryAt
        syncBlockedUntil.current = retryAt ?? Date.now() + Math.min(30_000 * 2 ** (syncFailures.current - 1), 600_000)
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
    clearSyncCache()
    syncBlockedUntil.current = 0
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
    clearSyncCache()
    updateSyncSettings({ repo: '', status: 'idle', lastSyncedAt: undefined, message: 'Disconnected. Local data was kept.' })
  }

  // Pull once on load. After that, edits are pushed in batches: 8 s after the last edit, and never later
  // than a minute after the first unsynced one, so a burst of ticking is one request, not dozens.
  useEffect(() => {
    const settings = state.settings.sync
    if (!settings.auto || !syncConfigured(settings)) return
    if (lastSyncedData.current === null) {
      lastSyncedData.current = []
      void runSync('auto', 'pull')
      return
    }
    if (sameData(lastSyncedData.current, syncData(state))) return
    if (!dirtySince.current) dirtySince.current = Date.now()
    if (syncTimeout.current) clearTimeout(syncTimeout.current)
    const wait = Math.max(0, Math.min(8000, dirtySince.current + 60_000 - Date.now()))
    syncTimeout.current = setTimeout(() => void runSync('auto', 'edit'), wait)
  }, [runSync, state])

  // Coming back to the tab or going online again checks for changes made elsewhere. The read is
  // conditional, so when nothing changed GitHub answers 304 and it costs no API quota.
  useEffect(() => {
    const check = () => {
      const settings = stateRef.current.settings.sync
      if (document.visibilityState === 'visible' && settings.auto && Date.now() - lastSyncAt.current > 120_000) void runSync('auto', 'pull')
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [runSync])

  // ---- Automatic file backup (File System Access API) ------------------------------------------
  const updateBackupSettings = useCallback(
    (partial: Partial<TrackerState['settings']['backup']>) =>
      update((current) => ({ ...current, settings: { ...current.settings, backup: { ...current.settings.backup, ...partial } } })),
    [update],
  )

  /** Merges what the backup file holds (written by another browser or computer) into this device. */
  const mergeFromBackup = useCallback(
    async (handle: BackupHandle) => {
      const text = await readBackupText(handle)
      if (!text) return
      const merged = mergeBundle(stateRef.current, bundleFromText(text))
      update(() => merged.state)
      if (merged.restore.length) await restoreMissingLists(merged.restore)
    },
    [restoreMissingLists, update],
  )

  const writeBackup = useCallback(async () => {
    const handle = backupHandle.current
    if (!handle || backupBusy.current) return
    backupBusy.current = true
    try {
      if ((await backupPermission(handle, false)) !== 'granted') {
        updateBackupSettings({ status: 'needs-permission', message: 'Click Allow access to keep saving to the file.' })
        return
      }
      updateBackupSettings({ status: 'saving' })
      const snapshot = syncData(stateRef.current)
      await writeBackupText(handle, JSON.stringify(buildBundle(stateRef.current)))
      lastBackedData.current = snapshot
      updateBackupSettings({ status: 'saved', lastSavedAt: new Date().toISOString(), message: 'Saved automatically.' })
    } catch (error) {
      updateBackupSettings({ status: 'error', message: error instanceof Error ? error.message : 'Could not write the backup file.' })
    } finally {
      backupBusy.current = false
    }
  }, [updateBackupSettings])

  const startBackupSession = useCallback(
    async (handle: BackupHandle) => {
      backupHandle.current = handle
      try {
        await mergeFromBackup(handle)
      } catch {
        // An unreadable or foreign file is replaced by the first save; progress is still in this browser.
      }
      await writeBackup()
    },
    [mergeFromBackup, writeBackup],
  )

  // On load, reopen the remembered file. If the browser wants a click first, say so instead of failing.
  useEffect(() => {
    void requestPersistentStorage().then(setStoragePersisted)
    if (!stateRef.current.settings.backup.enabled) return
    void (async () => {
      const handle = await loadBackupHandle()
      if (!handle) {
        updateBackupSettings({ enabled: false, status: 'idle', message: 'The backup file is no longer available. Choose it again.' })
        return
      }
      backupHandle.current = handle
      if ((await backupPermission(handle, false)) === 'granted') await startBackupSession(handle)
      else updateBackupSettings({ status: 'needs-permission', message: 'Click Allow access to keep saving to the file.' })
    })()
  }, [startBackupSession, updateBackupSettings])

  // Write after edits settle (1.5 s), so ticking ten questions is one file write.
  useEffect(() => {
    if (!state.settings.backup.enabled || !backupHandle.current) return
    if (sameData(lastBackedData.current, syncData(state))) return
    if (backupTimeout.current) clearTimeout(backupTimeout.current)
    backupTimeout.current = setTimeout(() => void writeBackup(), 1500)
  }, [state, writeBackup])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && backupHandle.current && !sameData(lastBackedData.current, syncData(stateRef.current))) void writeBackup()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [writeBackup])

  const backup = useMemo<BackupControls>(
    () => ({
      supported: backupSupported(),
      storagePersisted,
      choose: () => {
        void (async () => {
          try {
            const handle = await chooseBackupFile()
            updateBackupSettings({ enabled: true, fileName: handle.name, status: 'saving', message: 'Connecting...' })
            await startBackupSession(handle)
            notify('Auto-backup is on', `Changes are saved to ${handle.name} automatically.`)
          } catch (error) {
            // Closing the picker is not an error.
            if (error instanceof DOMException && error.name === 'AbortError') return
            updateBackupSettings({ status: 'error', message: error instanceof Error ? error.message : 'Could not use that file.' })
          }
        })()
      },
      reconnect: () => {
        void (async () => {
          const handle = backupHandle.current ?? (await loadBackupHandle())
          if (!handle) return
          if ((await backupPermission(handle, true)) === 'granted') await startBackupSession(handle)
          else updateBackupSettings({ status: 'needs-permission', message: 'Permission was not granted.' })
        })()
      },
      stop: () => {
        backupHandle.current = null
        void forgetBackupHandle()
        updateBackupSettings({ enabled: false, fileName: undefined, status: 'idle', message: 'Stopped. The file was left as it is.' })
      },
      saveNow: () => void writeBackup(),
    }),
    [notify, startBackupSession, storagePersisted, updateBackupSettings, writeBackup],
  )

  // ---- Google Sheets (write-only backup) ------------------------------------------------------
  // A click ('manual') may open Google's sign-in window; background runs ('auto') never do. An auto run with
  // no valid token stops with "needs-auth" and waits for the next click, so nothing can pop up on its own
  // and a failure can never retry in a loop (other errors back off, see below).
  const runSheetsSync = useCallback(
    async (mode: 'manual' | 'auto' = 'manual') => {
      const spreadsheetId = stateRef.current.settings.googleSheets.spreadsheetId
      if (!spreadsheetId) {
        updateGoogleSheetsSettings({ status: 'needs-config', message: 'Paste a valid Google Sheets URL before syncing.' })
        return
      }
      if (sheetsBusy.current) return
      sheetsBusy.current = true
      try {
        updateGoogleSheetsSettings({ status: 'syncing', message: 'Syncing tracker data to Google Sheets...' })
        const snapshot = syncData(stateRef.current)
        await syncTrackerToGoogleSheets(stateRef.current, spreadsheetId, { interactive: mode === 'manual' })
        lastSheetsData.current = snapshot
        sheetsFailures.current = 0
        sheetsBlockedUntil.current = 0
        updateGoogleSheetsSettings({
          enabled: true,
          status: 'synced',
          lastSyncedAt: new Date().toISOString(),
          message: mode === 'auto' ? 'Auto-synced to Google Sheets.' : 'Synced to Google Sheets.',
        })
        if (mode === 'manual') notify('Google Sheets synced', 'Your tracker database was updated.')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Google Sheets sync failed.'
        if (error instanceof GoogleAuthError && error.code === 'needs-auth') {
          // Expired sign-in: wait for a click instead of retrying.
          updateGoogleSheetsSettings({ status: 'needs-auth', message })
          if (!sheetsAuthNoticeShown.current && mode === 'auto') {
            sheetsAuthNoticeShown.current = true
            notify('Google Sheets copy paused', 'Your Google sign-in expired. Open Settings and press "Connect and sync".')
          }
        } else if (error instanceof GoogleAuthError) {
          // Closed window, blocked pop-up, no client id, denied: only the person can fix these, so do not retry by itself.
          updateGoogleSheetsSettings({ status: error.code === 'not-configured' ? 'needs-config' : 'needs-auth', message })
          if (mode === 'manual') notify('Google Sheets sync failed', message)
        } else {
          sheetsFailures.current += 1
          sheetsBlockedUntil.current = Date.now() + Math.min(30_000 * 2 ** (sheetsFailures.current - 1), 600_000)
          updateGoogleSheetsSettings({ status: 'error', message })
          if (mode === 'manual') notify('Google Sheets sync failed', 'Check the settings panel for details.')
        }
      } finally {
        sheetsBusy.current = false
      }
    },
    [notify, updateGoogleSheetsSettings],
  )

  useEffect(() => {
    const sheets = state.settings.googleSheets
    if (!sheets.enabled || !sheets.spreadsheetId) return
    // Waiting for the person (sign-in, setup) or already running: never start by itself.
    if (['syncing', 'needs-auth', 'needs-config'].includes(sheets.status)) return
    if (sameData(lastSheetsData.current, syncData(state))) return
    // First look after loading the page: if nothing changed since the last successful write, there is nothing to send
    // (and so no reason to ask Google for anything).
    if (lastSheetsData.current === null && sheets.lastSyncedAt && !changedSince(state, sheets.lastSyncedAt)) {
      lastSheetsData.current = syncData(state)
      return
    }
    if (sheetsTimeout.current) clearTimeout(sheetsTimeout.current)
    // Batch edits (a write replaces every table) and honour the back-off after a failure.
    const wait = Math.max(SHEETS_DEBOUNCE_MS, sheetsBlockedUntil.current - Date.now())
    sheetsTimeout.current = setTimeout(() => void runSheetsSync('auto'), wait)
    return () => {
      if (sheetsTimeout.current) clearTimeout(sheetsTimeout.current)
    }
  }, [runSheetsSync, state])

  // ---- Render ---------------------------------------------------------------------------------
  const sidebarLists = lists.filter((list) => list.id !== 'dashboard' && !list.company)
  const topCompanies = companies.slice(0, 8)
  const go = (to: string) => {
    navigate(to)
    setNavOpen(false)
  }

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
      feed={feed}
    />
  ) : null

  const heading = (() => {
    if (route.name === 'companies') return { title: 'Companies', text: 'Pick a company to see every list you have for it.' }
    if (route.name === 'company')
      return {
        title: currentCompany?.name ?? 'Company not found',
        text: currentCompany ? 'Open a list to track your progress on it.' : 'Import a list for this company from the Companies page.',
      }
    if (route.name === 'list' && activeList) return { title: activeList.name, text: activeList.source ? '' : activeList.description }
    if (route.name === 'list') return { title: 'List not found', text: 'It may have been deleted on another device.' }
    return { title: 'Dashboard', text: 'Your progress across every list.' }
  })()

  const crumb =
    route.name === 'company'
      ? { label: 'All companies', to: '/companies' }
      : route.name === 'list' && activeList?.company
        ? { label: `${activeList.company} lists`, to: `/company/${slugify(activeList.company)}` }
        : route.name === 'list'
          ? { label: 'Dashboard', to: '/' }
          : null

  // One quiet line that answers "is my work safe?" without opening Settings.
  const saveState = (() => {
    const { backup: file, sync } = state.settings
    if (file.enabled && file.status === 'needs-permission') return { tone: 'warn', text: 'Backup file needs permission' }
    if (file.enabled && file.status === 'error') return { tone: 'error', text: 'Backup file failed' }
    if (sync.auto && syncConfigured(sync) && sync.status === 'error') return { tone: 'error', text: 'GitHub sync failed' }
    if (sync.auto && syncConfigured(sync) && sync.status === 'syncing') return { tone: '', text: 'Syncing to GitHub' }
    if (file.enabled && sync.auto && syncConfigured(sync)) return { tone: '', text: 'Saved here, to file and GitHub' }
    if (file.enabled) return { tone: '', text: `Saved here and to ${file.fileName ?? 'file'}` }
    if (sync.auto && syncConfigured(sync)) return { tone: '', text: 'Saved here and to GitHub' }
    return { tone: '', text: 'Saved in this browser' }
  })()

  return (
    <div className={clsx('app-shell', state.settings.compactMode && 'compact', navOpen && 'nav-open')}>
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-brand">
          <span className="brand-mark">
            <Sparkles size={18} />
          </span>
          DSA Tracker
        </div>

        <nav className="nav" aria-label="Primary">
          <button className={clsx('nav-item', route.name === 'dashboard' && 'active')} type="button" onClick={() => go('/')} aria-current={route.name === 'dashboard' ? 'page' : undefined}>
            <Home size={16} />
            <span>Dashboard</span>
          </button>
          <button
            className={clsx('nav-item', ['companies', 'company'].includes(route.name) && 'active')}
            type="button"
            onClick={() => go('/companies')}
            aria-current={['companies', 'company'].includes(route.name) ? 'page' : undefined}
          >
            <Building2 size={16} />
            <span>Companies</span>
          </button>
          <button className={clsx('nav-item', route.name === 'settings' && 'active')} type="button" onClick={() => go('/settings')} aria-current={route.name === 'settings' ? 'page' : undefined}>
            <Settings size={16} />
            <span>Settings</span>
          </button>
        </nav>

        {topCompanies.length > 0 && (
          <div className="side-group">
            <div className="side-heading">Your companies</div>
            {topCompanies.map((company) => (
              <button className={clsx('side-link', currentCompany?.slug === company.slug && 'active')} type="button" key={company.slug} onClick={() => go(`/company/${company.slug}`)}>
                <span className="dot" />
                <span className="side-link-text">
                  <strong>{company.name}</strong>
                  <small>
                    {company.listIds.length} list{company.listIds.length === 1 ? '' : 's'} · {company.done}/{company.questionIds.length}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="side-group">
          <div className="side-heading">
            Lists
            <button type="button" className="icon-btn" aria-label={creatingList ? 'Cancel new list' : 'Create a list'} aria-expanded={creatingList} onClick={() => setCreatingList(!creatingList)}>
              {creatingList ? <X size={15} /> : <Plus size={15} />}
            </button>
          </div>
          {creatingList && (
            <div className="new-list">
              <input
                className="field"
                autoFocus
                aria-label="New list name"
                placeholder="List name"
                value={newListName}
                onChange={(event) => setNewListName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addList()
                  if (event.key === 'Escape') setCreatingList(false)
                }}
              />
              <button type="button" className="btn btn-primary btn-sm" disabled={!newListName.trim()} onClick={addList}>
                Add
              </button>
            </div>
          )}
          {sidebarLists.map((list) => {
            const completion = listCompletion(list, state.progress)
            return (
              <button className={clsx('side-link', route.name === 'list' && route.id === list.id && 'active')} type="button" key={list.id} onClick={() => go(`/list/${encodeURIComponent(list.id)}`)}>
                <span className="dot" style={{ background: list.color }} />
                <span className="side-link-text">
                  <strong>{list.name}</strong>
                  <small>
                    {completion.done}/{completion.total} done
                  </small>
                </span>
                <span className="side-pct">{completion.percent}%</span>
              </button>
            )
          })}
          {sidebarLists.length === 0 && !creatingList && <p className="side-heading" style={{ fontWeight: 400 }}>No custom lists yet</p>}
        </div>

        <div className="sidebar-foot">
          <div className={clsx('save-state', saveState.tone)} role="status">
            <i />
            {saveState.text}
          </div>
        </div>
      </aside>

      <main className="workspace">
        <div className="mobile-bar">
          <button type="button" className="icon-btn" aria-label="Open navigation" onClick={() => setNavOpen(true)}>
            <Menu size={18} />
          </button>
          DSA Tracker
        </div>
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
            backup={backup}
            notify={notify}
          />
        ) : (
          <div className="page" key={path}>
            <header className="page-head">
              <div>
                {crumb && (
                  <button type="button" className="crumb" onClick={() => navigate(crumb.to)}>
                    <ArrowLeft size={14} />
                    {crumb.label}
                  </button>
                )}
                <h1>{heading.title}</h1>
                {heading.text && <p className="sub">{heading.text}</p>}
              </div>
            </header>

            {route.name === 'dashboard' && (
              <>
                {stats.total === 0 && <ImportPanel onImport={handleImport} />}
                {backup.supported && !state.settings.backup.enabled && stats.done > 0 && (
                  <div className="panel panel-pad toolbar" role="note">
                    <span>
                      <strong style={{ color: 'var(--heading)', fontWeight: 600 }}>Turn on automatic backup.</strong>{' '}
                      <span className="muted">Pick a file once and every change is saved to it. No exporting needed.</span>
                    </span>
                    <button type="button" className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={backup.choose}>
                      Choose file
                    </button>
                  </div>
                )}
                <Dashboard state={state} stats={stats} recent={recent} companies={companies} navigate={navigate} />
                <div className="section-head" style={{ marginTop: 8 }}>
                  <h2>All questions</h2>
                </div>
                {listSheet}
              </>
            )}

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
          </div>
        )}
      </main>
      {toast && <ToastNotice key={toast.id} toast={toast} />}
    </div>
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
