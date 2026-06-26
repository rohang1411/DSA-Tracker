import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  Circle,
  Download,
  FileUp,
  Heart,
  Home,
  LayoutList,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import './App.css'
import { confidenceLevels, createInitialState, createProgress, platforms } from './data'
import { canonicalQuestionId, parseImportFile, slugify } from './importers'
import { loadState, resetState, saveState } from './storage'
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

type ViewId = string | 'settings'
type Toast = { title: string; message: string }

const colorPool = ['#276ef1', '#19a974', '#f59e0b', '#e11d48', '#8b5cf6', '#0891b2']
const platformMeta: Record<Platform, { domain: string; short: string }> = {
  LeetCode: { domain: 'leetcode.com', short: 'LC' },
  GeeksForGeeks: { domain: 'geeksforgeeks.org', short: 'GFG' },
  InterviewBit: { domain: 'interviewbit.com', short: 'IB' },
  CodeChef: { domain: 'codechef.com', short: 'CC' },
  Codeforces: { domain: 'codeforces.com', short: 'CF' },
  HackerRank: { domain: 'hackerrank.com', short: 'HR' },
  HackerEarth: { domain: 'hackerearth.com', short: 'HE' },
  NeetCode: { domain: 'neetcode.io', short: 'NC' },
}

const formatDate = (date?: string) =>
  date
    ? new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(date))
    : 'Not yet'

const listCompletion = (list: QuestionList, progress: Record<string, Progress>) => {
  const total = list.questionIds.length
  const done = list.questionIds.filter((id) => progress[id]?.done).length
  return { total, done, percent: total ? Math.round((done / total) * 100) : 0 }
}

const dedupe = <T,>(items: T[]) => Array.from(new Set(items))

const createActivity = (
  questionId: string,
  action: Activity['action'],
  detail: string,
): Activity => ({
  id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  questionId,
  action,
  detail,
  at: new Date().toISOString(),
})

const mergeQuestionIntoState = (
  state: TrackerState,
  imported: ImportedQuestion,
  listId: string,
): TrackerState => {
  const now = new Date().toISOString()
  const candidateId = canonicalQuestionId(imported)
  const matchingId =
    Object.values(state.questions).find((question) => {
      const sameTitle = slugify(question.title) === slugify(imported.title)
      const sameAlias = question.aliases.some((alias) => slugify(alias) === slugify(imported.title))
      const sameLink = Object.values(imported.links ?? {}).some((link) =>
        Object.values(question.links).includes(link),
      )
      return sameTitle || sameAlias || sameLink
    })?.id ?? candidateId

  const existing = state.questions[matchingId]
  const question: Question = existing
    ? {
        ...existing,
        difficulty: existing.difficulty === 'Unknown' ? (imported.difficulty ?? 'Unknown') : existing.difficulty,
        tags: dedupe([...existing.tags, ...(imported.tags ?? [])]),
        aliases: dedupe([...existing.aliases, ...(imported.aliases ?? []), imported.title]),
        links: { ...existing.links, ...(imported.links ?? {}) },
        updatedAt: now,
      }
    : {
        id: matchingId,
        title: imported.title,
        difficulty: imported.difficulty ?? 'Unknown',
        tags: imported.tags ?? [],
        links: imported.links ?? {},
        aliases: imported.aliases ?? [],
        createdAt: now,
        updatedAt: now,
      }

  const list = state.lists[listId]
  const updatedList = {
    ...list,
    questionIds: dedupe([...list.questionIds, matchingId]),
    updatedAt: now,
  }

  const allQuestions = state.lists.dashboard

  return {
    ...state,
    questions: { ...state.questions, [matchingId]: question },
    lists: {
      ...state.lists,
      [listId]: updatedList,
      dashboard: {
        ...allQuestions,
        questionIds: dedupe([...allQuestions.questionIds, matchingId]),
        updatedAt: now,
      },
    },
    progress: {
      ...state.progress,
      [matchingId]: state.progress[matchingId] ?? createProgress(),
    },
  }
}

function App() {
  const [state, setState] = useState(loadState)
  const [viewId, setViewId] = useState<ViewId>(state.activeListId)
  const [toast, setToast] = useState<Toast | null>(null)
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('all')
  const [confidenceFilter, setConfidenceFilter] = useState<Confidence | 'all'>('all')
  const [newListName, setNewListName] = useState('')
  const [manualTitle, setManualTitle] = useState('')
  const [manualLink, setManualLink] = useState('')
  const [importListName, setImportListName] = useState('')
  const [importStatus, setImportStatus] = useState('Ready for XLSX, CSV, TSV, JSON, or Markdown.')
  const importInputRef = useRef<HTMLInputElement>(null)
  const toastTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => saveState(state), [state])

  useEffect(() => {
    const root = document.documentElement
    if (state.settings.theme === 'system') {
      root.removeAttribute('data-theme')
      return
    }
    root.dataset.theme = state.settings.theme
  }, [state.settings.theme])

  const notify = (title: string, message: string) => {
    if (toastTimeout.current) clearTimeout(toastTimeout.current)
    setToast({ title, message })
    toastTimeout.current = setTimeout(() => setToast(null), 2600)
  }

  const favoriteIds = useMemo(
    () => Object.entries(state.progress).filter(([, progress]) => progress.favorite).map(([id]) => id),
    [state.progress],
  )

  const lists = useMemo(() => {
    const listEntries = Object.values(state.lists).map((list) =>
      list.id === 'favorites' ? { ...list, questionIds: favoriteIds } : list,
    )
    return listEntries
  }, [favoriteIds, state.lists])

  const activeList = useMemo(
    () => lists.find((list) => list.id === viewId) ?? lists[0],
    [lists, viewId],
  )

  const allTags = useMemo(
    () => dedupe(Object.values(state.questions).flatMap((question) => question.tags)).sort(),
    [state.questions],
  )

  const currentQuestions = useMemo(() => {
    const sourceIds = activeList?.questionIds ?? []
    return sourceIds
      .map((id) => state.questions[id])
      .filter(Boolean)
      .filter((question) => {
        const progress = state.progress[question.id] ?? createProgress()
        const text = `${question.title} ${question.tags.join(' ')} ${question.aliases.join(' ')}`.toLowerCase()
        const matchesQuery = text.includes(query.toLowerCase())
        const matchesTag = tagFilter === 'all' || question.tags.includes(tagFilter)
        const matchesConfidence =
          confidenceFilter === 'all' || progress.confidence === confidenceFilter
        const matchesSolved = state.settings.showSolvedInLists || !progress.done
        return matchesQuery && matchesTag && matchesConfidence && matchesSolved
      })
  }, [
    activeList?.questionIds,
    confidenceFilter,
    query,
    state.progress,
    state.questions,
    state.settings.showSolvedInLists,
    tagFilter,
  ])

  const stats = useMemo(() => {
    const allQuestions = Object.keys(state.questions)
    const done = allQuestions.filter((id) => state.progress[id]?.done).length
    const attempts = allQuestions.reduce((sum, id) => sum + (state.progress[id]?.doneCount ?? 0), 0)
    const confident = allQuestions.filter((id) =>
      ['Confident', 'Can write with my eyes closed'].includes(state.progress[id]?.confidence),
    ).length
    return { total: allQuestions.length, done, attempts, confident }
  }, [state.progress, state.questions])

  const recent = useMemo(
    () =>
      state.activity
        .filter((activity) => state.questions[activity.questionId])
        .slice(0, 8),
    [state.activity, state.questions],
  )

  const updateQuestionProgress = (
    questionId: string,
    updater: (progress: Progress) => Progress,
    action: Activity['action'],
    detail: string,
  ) => {
    setState((current) => {
      const previous = current.progress[questionId] ?? createProgress()
      const nextProgress = updater(previous)
      return {
        ...current,
        progress: { ...current.progress, [questionId]: nextProgress },
        activity: [createActivity(questionId, action, detail), ...current.activity].slice(0, 40),
      }
    })
  }

  const toggleDone = (questionId: string) => {
    const title = state.questions[questionId]?.title ?? 'Question'
    updateQuestionProgress(
      questionId,
      (progress) => {
        const done = !progress.done
        return {
          ...progress,
          done,
          doneCount: done && progress.doneCount === 0 ? 1 : progress.doneCount,
          lastDoneAt: done ? new Date().toISOString() : progress.lastDoneAt,
        }
      },
      state.progress[questionId]?.done ? 'reopened' : 'done',
      state.progress[questionId]?.done ? `Reopened ${title}` : `Marked ${title} done`,
    )
  }

  const updateDoneCount = (questionId: string, amount: number) => {
    updateQuestionProgress(
      questionId,
      (progress) => {
        const doneCount = Math.max(0, progress.doneCount + amount)
        return {
          ...progress,
          doneCount,
          done: doneCount > 0 ? true : progress.done,
          lastDoneAt: amount > 0 ? new Date().toISOString() : progress.lastDoneAt,
        }
      },
      'done',
      amount > 0 ? 'Added one solve count' : 'Reduced solve count',
    )
  }

  const setConfidence = (questionId: string, confidence: Confidence) => {
    updateQuestionProgress(
      questionId,
      (progress) => ({ ...progress, confidence }),
      'confidence',
      `Confidence set to ${confidence}`,
    )
  }

  const toggleFavorite = (questionId: string) => {
    updateQuestionProgress(
      questionId,
      (progress) => ({ ...progress, favorite: !progress.favorite }),
      'favorite',
      state.progress[questionId]?.favorite ? 'Removed from favorites' : 'Added to favorites',
    )
  }

  const addList = () => {
    const name = newListName.trim()
    if (!name) return
    const id = slugify(name)
    const now = new Date().toISOString()

    setState((current) => ({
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
      activeListId: id,
    }))
    setViewId(id)
    setNewListName('')
    notify('List created', `${name} is ready in the sidebar.`)
  }

  const addManualQuestion = () => {
    if (!manualTitle.trim()) return
    const targetListId = viewId === 'settings' ? 'dashboard' : activeList.id
    const link = manualLink.trim()
    const platform = link ? platforms.find((item) => link.toLowerCase().includes(item.toLowerCase().replace(/\s/g, ''))) : undefined
    const imported: ImportedQuestion = {
      title: manualTitle.trim(),
      difficulty: 'Unknown',
      tags: [],
      links: platform && link ? { [platform]: link } : link ? { LeetCode: link } : {},
    }
    setState((current) => {
      const merged = mergeQuestionIntoState(current, imported, targetListId)
      const id = canonicalQuestionId(imported)
      return {
        ...merged,
        activity: [createActivity(id, 'import', `Added ${imported.title}`), ...merged.activity].slice(0, 40),
      }
    })
    setManualTitle('')
    setManualLink('')
    notify('Question added', `${imported.title} is now synced across matching lists.`)
  }

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      setImportStatus(`Reading ${file.name}...`)
      const imported = await parseImportFile(file)
      const name = importListName.trim() || file.name.replace(/\.[^.]+$/, '')
      const listId = slugify(name)
      const now = new Date().toISOString()

      setState((current) => {
        const baseList: QuestionList = current.lists[listId] ?? {
          id: listId,
          name,
          description: `Imported from ${file.name}.`,
          questionIds: [],
          color: colorPool[Object.keys(current.lists).length % colorPool.length],
          createdAt: now,
          updatedAt: now,
        }

        const withList = {
          ...current,
          lists: { ...current.lists, [listId]: baseList },
        }

        const merged = imported.reduce(
          (nextState, question) => mergeQuestionIntoState(nextState, question, listId),
          withList,
        )

        return {
          ...merged,
          activeListId: listId,
          activity: [
            createActivity(merged.lists[listId].questionIds[0] ?? 'dashboard', 'import', `Imported ${imported.length} questions into ${name}`),
            ...merged.activity,
          ].slice(0, 40),
        }
      })

      setViewId(listId)
      setImportStatus(`Imported ${imported.length} questions into ${name}.`)
      setImportListName('')
      event.target.value = ''
      notify('Import complete', `${imported.length} questions merged into ${name}.`)
    } catch (error) {
      setImportStatus(error instanceof Error ? error.message : 'Import failed.')
      notify('Import failed', 'Check the file format and column names.')
    }
  }

  const updateSettings = (partial: Partial<TrackerState['settings']>) => {
    setState((current) => ({ ...current, settings: { ...current.settings, ...partial } }))
  }

  const setPlatformEnabled = (platform: Platform, enabled: boolean) => {
    updateSettings({
      enabledPlatforms: {
        ...state.settings.enabledPlatforms,
        [platform]: enabled,
      },
    })
  }

  const exportData = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'dsa-tracker-export.json'
    link.click()
    URL.revokeObjectURL(url)
    notify('Backup exported', 'Your tracker data was downloaded as JSON.')
  }

  const restoreDefaults = () => {
    resetState()
    const next = createInitialState()
    setState(next)
    setViewId(next.activeListId)
    notify('Demo data restored', 'Local tracker data has been reset.')
  }

  const saveSettingsNow = () => {
    saveState(state)
    notify('Settings saved', 'Preferences are cached in this browser.')
  }

  const deleteList = (listId: string) => {
    if (['dashboard', 'favorites'].includes(listId)) return
    setState((current) => {
      const { [listId]: _removed, ...listsWithoutRemoved } = current.lists
      return {
        ...current,
        lists: listsWithoutRemoved,
        activeListId: 'dashboard',
      }
    })
    setViewId('dashboard')
    notify('List deleted', 'The list was removed. Shared question progress was kept.')
  }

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

        <button
          className={clsx('nav-item', viewId === 'dashboard' && 'active')}
          type="button"
          onClick={() => setViewId('dashboard')}
        >
          <Home size={18} />
          <span>Dashboard</span>
        </button>

        <div className="sidebar-section">
          <div className="sidebar-label">Lists</div>
          <div className="list-nav">
            {lists
              .filter((list) => list.id !== 'dashboard')
              .map((list) => {
                const completion = listCompletion(list, state.progress)
                return (
                  <button
                    className={clsx('list-link', viewId === list.id && 'active')}
                    type="button"
                    key={list.id}
                    onClick={() => setViewId(list.id)}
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

        <button
          className={clsx('nav-item', viewId === 'settings' && 'active')}
          type="button"
          onClick={() => setViewId('settings')}
        >
          <Settings size={18} />
          <span>Settings</span>
        </button>
      </aside>

      <main className="workspace">
        {viewId === 'settings' ? (
          <SettingsView
            state={state}
            updateSettings={updateSettings}
            setPlatformEnabled={setPlatformEnabled}
            exportData={exportData}
            restoreDefaults={restoreDefaults}
            saveSettingsNow={saveSettingsNow}
          />
        ) : (
          <>
            <section className="topbar">
              <div>
                <p className="eyebrow">{activeList.id === 'dashboard' ? 'Unified tracker' : 'Practice list'}</p>
                <h1>{activeList.id === 'dashboard' ? 'Dashboard' : activeList.name}</h1>
                <p>{activeList.description}</p>
              </div>
              <div className="top-actions">
                <button className="icon-button" type="button" title="Export data" onClick={exportData}>
                  <Download size={18} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  title="Settings"
                  onClick={() => setViewId('settings')}
                >
                  <Settings size={18} />
                </button>
              </div>
            </section>

            {activeList.id === 'dashboard' && (
              <Dashboard state={state} stats={stats} recent={recent} setViewId={setViewId} />
            )}

            <section className="command-band">
              <div className="search-box">
                <Search size={18} />
                <input
                  placeholder="Search questions, tags, aliases..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                <option value="all">All tags</option>
                {allTags.map((tag) => (
                  <option key={tag}>{tag}</option>
                ))}
              </select>
              <select
                value={confidenceFilter}
                onChange={(event) => setConfidenceFilter(event.target.value as Confidence | 'all')}
              >
                <option value="all">All confidence</option>
                {confidenceLevels.map((level) => (
                  <option key={level}>{level}</option>
                ))}
              </select>
            </section>

            <section className="action-grid">
              <div className="action-panel">
                <div>
                  <h2>Import list</h2>
                  <p>{importStatus}</p>
                </div>
                <div className="inline-fields">
                  <input
                    placeholder="List name"
                    value={importListName}
                    onChange={(event) => setImportListName(event.target.value)}
                  />
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".xlsx,.csv,.tsv,.json,.md,.markdown"
                    onChange={handleImport}
                    hidden
                  />
                  <button type="button" onClick={() => importInputRef.current?.click()}>
                    <FileUp size={17} />
                    Import
                  </button>
                </div>
              </div>
              <div className="action-panel">
                <div>
                  <h2>Add question</h2>
                  <p>Adds to the active list and syncs if it already exists.</p>
                </div>
                <div className="inline-fields">
                  <input
                    placeholder="Question title"
                    value={manualTitle}
                    onChange={(event) => setManualTitle(event.target.value)}
                  />
                  <input
                    placeholder="Optional platform link"
                    value={manualLink}
                    onChange={(event) => setManualLink(event.target.value)}
                  />
                  <button type="button" onClick={addManualQuestion}>
                    <Plus size={17} />
                    Add
                  </button>
                </div>
              </div>
            </section>

            <QuestionTable
              list={activeList}
              questions={currentQuestions}
              state={state}
              toggleDone={toggleDone}
              updateDoneCount={updateDoneCount}
              setConfidence={setConfidence}
              toggleFavorite={toggleFavorite}
              deleteList={deleteList}
            />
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
  setViewId,
}: {
  state: TrackerState
  stats: { total: number; done: number; attempts: number; confident: number }
  recent: Activity[]
  setViewId: (id: ViewId) => void
}) {
  const cards = [
    { label: 'Solved', value: `${stats.done}/${stats.total}`, icon: CheckCircle2 },
    { label: 'Total solves', value: stats.attempts, icon: BarChart3 },
    { label: 'High confidence', value: stats.confident, icon: Sparkles },
    { label: 'Lists', value: Object.keys(state.lists).length - 1, icon: LayoutList },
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
      <div className="recent-panel">
        <div className="panel-heading">
          <h2>Recently done</h2>
          <span>{recent.length} updates</span>
        </div>
        <div className="activity-list">
          {recent.length === 0 ? (
            <p className="empty-copy">Mark a question done and it will appear here.</p>
          ) : (
            recent.map((activity) => (
              <button
                type="button"
                className="activity-item"
                key={activity.id}
                onClick={() => setViewId('dashboard')}
              >
                <span>{activity.detail}</span>
                <small>{formatDate(activity.at)}</small>
              </button>
            ))
          )}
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

function QuestionTable({
  list,
  questions,
  state,
  toggleDone,
  updateDoneCount,
  setConfidence,
  toggleFavorite,
  deleteList,
}: {
  list: QuestionList
  questions: Question[]
  state: TrackerState
  toggleDone: (questionId: string) => void
  updateDoneCount: (questionId: string, amount: number) => void
  setConfidence: (questionId: string, confidence: Confidence) => void
  toggleFavorite: (questionId: string) => void
  deleteList: (listId: string) => void
}) {
  const completion = listCompletion(list, state.progress)
  const tableColumns = [
    '64px',
    'minmax(240px, 1.5fr)',
    state.settings.showDifficulty ? '116px' : null,
    state.settings.showTopics ? 'minmax(180px, 1fr)' : null,
    '126px',
    '230px',
    'minmax(168px, .8fr)',
    '76px',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <section className="table-section">
      <div className="table-heading">
        <div>
          <h2>{list.name}</h2>
          <p>
            {completion.done} done, {completion.total - completion.done} remaining, {completion.percent}% complete
          </p>
        </div>
        <div className="heading-actions">
          {!['dashboard', 'favorites'].includes(list.id) && (
            <button type="button" className="danger-button" onClick={() => deleteList(list.id)}>
              <Trash2 size={16} />
              Delete list
            </button>
          )}
        </div>
      </div>

      <div className="progress-track" aria-label={`${completion.percent}% complete`}>
        <span style={{ width: `${completion.percent}%`, background: list.color }} />
      </div>

      <div className="question-table">
        <div className="table-row table-header" style={{ gridTemplateColumns: tableColumns }}>
          <span>Done</span>
          <span>Question</span>
          {state.settings.showDifficulty && <span>Difficulty</span>}
          {state.settings.showTopics && <span>Topics</span>}
          <span>Count</span>
          <span>Confidence</span>
          <span>Platforms</span>
          <span>Favorite</span>
        </div>
        {questions.length === 0 ? (
          <div className="empty-state">
            <Upload size={22} />
            <strong>No questions match this view.</strong>
            <span>Import a list, add a question, or relax your filters.</span>
          </div>
        ) : (
          questions.map((question) => {
            const progress = state.progress[question.id] ?? createProgress()
            return (
              <div
                className={clsx('table-row question-row', progress.done && 'is-done')}
                key={question.id}
                style={{ gridTemplateColumns: tableColumns }}
              >
                <button
                  type="button"
                  className={clsx('done-toggle', progress.done && 'checked')}
                  onClick={() => toggleDone(question.id)}
                  aria-label={`Mark ${question.title} ${progress.done ? 'not done' : 'done'}`}
                >
                  {progress.done ? <Check size={16} /> : <Circle size={16} />}
                </button>

                <div className="question-cell">
                  <strong>{question.title}</strong>
                  <span>{progress.lastDoneAt ? `Last solved ${formatDate(progress.lastDoneAt)}` : 'Not solved yet'}</span>
                </div>

                {state.settings.showDifficulty && (
                  <span className={clsx('difficulty-pill', question.difficulty.toLowerCase())}>
                    {question.difficulty}
                  </span>
                )}

                {state.settings.showTopics && (
                  <div className="topic-list">
                    {question.tags.length ? (
                      question.tags.slice(0, 3).map((tag) => <span key={tag}>{tag}</span>)
                    ) : (
                      <span>Unsorted</span>
                    )}
                  </div>
                )}

                <div className="count-stepper">
                  <button type="button" onClick={() => updateDoneCount(question.id, -1)}>
                    -
                  </button>
                  <span>{progress.doneCount}</span>
                  <button type="button" onClick={() => updateDoneCount(question.id, 1)}>
                    +
                  </button>
                </div>

                <select
                  value={progress.confidence}
                  onChange={(event) => setConfidence(question.id, event.target.value as Confidence)}
                >
                  {confidenceLevels.map((level) => (
                    <option key={level}>{level}</option>
                  ))}
                </select>

                <div className="platform-links">
                  {platforms
                    .filter((platform) => state.settings.enabledPlatforms[platform])
                    .map((platform) => {
                      const href = question.links[platform]
                      return href ? (
                        <a key={platform} href={href} target="_blank" rel="noreferrer" title={platform}>
                          <img
                            src={`https://www.google.com/s2/favicons?domain=${platformMeta[platform].domain}&sz=32`}
                            alt=""
                            width="16"
                            height="16"
                          />
                          <span>{platformMeta[platform].short}</span>
                          <ArrowUpRight size={12} />
                        </a>
                      ) : null
                    })}
                </div>

                <button
                  type="button"
                  className={clsx('favorite-button', progress.favorite && 'active')}
                  onClick={() => toggleFavorite(question.id)}
                  aria-label={`${progress.favorite ? 'Remove' : 'Add'} favorite`}
                >
                  <Heart size={17} fill={progress.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}

function SettingsView({
  state,
  updateSettings,
  setPlatformEnabled,
  exportData,
  restoreDefaults,
  saveSettingsNow,
}: {
  state: TrackerState
  updateSettings: (settings: Partial<TrackerState['settings']>) => void
  setPlatformEnabled: (platform: Platform, enabled: boolean) => void
  exportData: () => void
  restoreDefaults: () => void
  saveSettingsNow: () => void
}) {
  const setTheme = (theme: ThemePreference) => updateSettings({ theme })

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
        <div className="settings-panel">
          <h2>Theme</h2>
          <div className="segmented">
            <button
              type="button"
              className={state.settings.theme === 'system' ? 'active' : ''}
              onClick={() => setTheme('system')}
            >
              <Sparkles size={16} />
              System
            </button>
            <button
              type="button"
              className={state.settings.theme === 'light' ? 'active' : ''}
              onClick={() => setTheme('light')}
            >
              <Sun size={16} />
              Light
            </button>
            <button
              type="button"
              className={state.settings.theme === 'dark' ? 'active' : ''}
              onClick={() => setTheme('dark')}
            >
              <Moon size={16} />
              Dark
            </button>
          </div>
        </div>

        <div className="settings-panel">
          <h2>Platform tracking</h2>
          <div className="platform-settings">
            {platforms.map((platform) => (
              <label key={platform}>
                <input
                  type="checkbox"
                  checked={state.settings.enabledPlatforms[platform]}
                  onChange={(event) => setPlatformEnabled(platform, event.target.checked)}
                />
                <span>{platform}</span>
              </label>
            ))}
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
        </div>

        <div className="settings-panel">
          <h2>Data and cache</h2>
          <p className="settings-copy">Tracker data and preferences are cached locally in this browser.</p>
          <div className="settings-actions">
            <button type="button" onClick={saveSettingsNow}>
              <Check size={17} />
              Save settings
            </button>
            <button type="button" onClick={exportData}>
              <Download size={17} />
              Export backup
            </button>
            <button type="button" className="danger-button" onClick={restoreDefaults}>
              <RotateCcw size={17} />
              Reset demo data
            </button>
          </div>
        </div>

        <div className="settings-panel wide">
          <h2>Import format hints</h2>
          <div className="hint-grid">
            <span>title / problem / question</span>
            <span>difficulty</span>
            <span>tags / topic</span>
            <span>leetcode, geeksforgeeks, neetcode...</span>
          </div>
          <button type="button" className="close-chip">
            <X size={15} />
            Duplicate titles and links are merged automatically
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
