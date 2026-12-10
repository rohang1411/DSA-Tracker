import { memo, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ExternalLink, Heart, Pencil, Plus, RefreshCw, Repeat, Search, Trash2, Upload, X } from 'lucide-react'
import { confidenceLevels, createProgress, platforms } from '../data'
import { isSystemList, listCompletion, windowCounts } from '../tracker'
import { confidenceClass, difficultyRank, formatDate, formatDay, formatNumber, platformMeta, timeAgo } from '../ui'
import { FollowUps } from './FollowUps'
import { Select } from './Select'
import type { FeedIndex } from '../feed'
import type { Confidence, ListEntry, Platform, Progress, Question, QuestionList, Settings, TrackerState } from '../types'

export type SheetHandlers = {
  toggleDone: (questionId: string) => void
  updateDoneCount: (questionId: string, amount: number) => void
  setConfidence: (questionId: string, confidence: Confidence) => void
  updateNotes: (questionId: string, notes: string) => void
  toggleFavorite: (questionId: string) => void
  toggleRedo: (questionId: string) => void
  toggleFollowUp: (questionId: string, variationId: string) => void
}

type SortKey = 'rank' | 'frequency' | 'acceptance' | 'title' | 'difficulty' | 'topics' | 'count' | 'confidence' | 'lastDone'
type StatusFilter = 'all' | 'todo' | 'done' | 'redo' | 'favorite'

const PAGE = 200

const confidenceOptions = confidenceLevels.map((level) => ({ value: level, label: level }))
const statusOptions: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Any status' },
  { value: 'todo', label: 'To do' },
  { value: 'done', label: 'Done' },
  { value: 'redo', label: 'To redo' },
  { value: 'favorite', label: 'Favorites' },
]
const difficultyOptions: { value: Question['difficulty'] | 'all'; label: string }[] = [
  { value: 'all', label: 'Any difficulty' },
  { value: 'Easy', label: 'Easy' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Hard', label: 'Hard' },
]
const confidenceFilterOptions: { value: Confidence | 'all'; label: string }[] = [{ value: 'all', label: 'Any confidence' }, ...confidenceOptions]

type RowProps = {
  question: Question
  progress: Progress
  entry?: ListEntry
  columns: string
  showFrequency: boolean
  settings: Settings
  selected: boolean
  editing: boolean
  listId: string
  listName: string
  handlers: SheetHandlers
  onSelect: (id: string) => void
  onRemove: (listId: string, questionId: string) => void
}

const PlatformLinks = ({ question, enabled, onClick }: { question: Question; enabled: Record<Platform, boolean>; onClick?: boolean }) => (
  <div className="platform-links">
    {platforms
      .filter((platform) => enabled[platform])
      .map((platform) => {
        const href = question.links[platform]
        return href ? (
          <a
            key={platform}
            href={href}
            target="_blank"
            rel="noreferrer"
            title={platform}
            onClick={onClick ? (event) => event.stopPropagation() : undefined}
          >
            <img
              src={`https://www.google.com/s2/favicons?domain=${platformMeta[platform].domain}&sz=32`}
              alt=""
              width="16"
              height="16"
              loading="lazy"
            />
            <span>{platformMeta[platform].short}</span>
            <ArrowUpRight size={12} />
          </a>
        ) : null
      })}
  </div>
)

/** One table row. Memoised so editing one question does not re-render the other few hundred. */
const QuestionRow = memo(function QuestionRow({
  question,
  progress,
  entry,
  columns,
  showFrequency,
  settings,
  selected,
  editing,
  listId,
  listName,
  handlers,
  onSelect,
  onRemove,
}: RowProps) {
  return (
    <div
      className={clsx(
        'table-row question-row',
        confidenceClass(progress.confidence),
        selected && 'selected',
        progress.done && 'is-done',
        progress.redo && 'is-redo',
      )}
      style={{ gridTemplateColumns: columns }}
      onClick={() => onSelect(question.id)}
    >
      <button
        type="button"
        className={clsx('done-toggle', progress.done && 'checked')}
        onClick={(event) => {
          event.stopPropagation()
          handlers.toggleDone(question.id)
        }}
        aria-label={`Mark ${question.title} ${progress.done ? 'not done' : 'done'}`}
      >
        <Check size={14} strokeWidth={3} />
      </button>

      <div className="question-cell">
        <strong>{question.title}</strong>
        <span>{progress.lastDoneAt ? `Last solved ${formatDate(progress.lastDoneAt)}` : 'Not solved yet'}</span>
      </div>

<PlatformLinks question={question} enabled={settings.enabledPlatforms} onClick />

      {settings.showDifficulty && (
        <span className={clsx('difficulty', question.difficulty.toLowerCase())}>{question.difficulty}</span>
      )}

      {showFrequency && <span className="number-cell" title="Frequency in this list">{formatNumber(entry?.frequency) || '–'}</span>}

      <div className="count-stepper">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            handlers.updateDoneCount(question.id, -1)
          }}
          aria-label="Decrease solve count"
        >
          -
        </button>
        <span>{progress.doneCount}</span>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            handlers.updateDoneCount(question.id, 1)
          }}
          aria-label="Increase solve count"
        >
          +
        </button>
      </div>

      <Select
        size="sm"
        isolate
        label={`Confidence for ${question.title}`}
        value={progress.confidence}
        options={confidenceOptions}
        onChange={(level) => handlers.setConfidence(question.id, level)}
      />

      <button
        type="button"
        className={clsx('toggle-icon', progress.redo && 'active')}
        onClick={(event) => {
          event.stopPropagation()
          handlers.toggleRedo(question.id)
        }}
        aria-pressed={Boolean(progress.redo)}
        title={progress.redo ? 'Marked to redo' : 'Mark to redo'}
        aria-label={`${progress.redo ? 'Unmark' : 'Mark'} ${question.title} to redo`}
      >
        <Repeat size={15} />
      </button>

      {editing ? (
        <button
          type="button"
          className="toggle-icon active"
          onClick={(event) => {
            event.stopPropagation()
            onRemove(listId, question.id)
          }}
          aria-label={`Remove ${question.title} from ${listName}`}
        >
          <X size={15} />
        </button>
      ) : (
        <button
          type="button"
          className={clsx('toggle-icon fav', progress.favorite && 'active')}
          onClick={(event) => {
            event.stopPropagation()
            handlers.toggleFavorite(question.id)
          }}
          aria-label={`${progress.favorite ? 'Remove' : 'Add'} favorite`}
        >
          <Heart size={15} fill={progress.favorite ? 'currentColor' : 'none'} />
        </button>
      )}

      {settings.showTopics && (
        <div className="topic-list">
          {question.tags.length ? (
            <>
              {question.tags.slice(0, 2).map((tag) => (
                <span className="chip" key={tag}>{tag}</span>
              ))}
              {question.tags.length > 2 && <span className="chip" title={question.tags.slice(2).join(', ')}>+{question.tags.length - 2}</span>}
            </>
          ) : (
            <span className="chip">Unsorted</span>
          )}
        </div>
      )}

      {settings.showNotes && (
        <input
          className="notes-input"
          value={progress.notes ?? ''}
          placeholder="Notes"
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => handlers.updateNotes(question.id, event.target.value)}
          aria-label={`Notes for ${question.title}`}
        />
      )}
    </div>
  )
})

export type ListSheetProps = {
  list: QuestionList
  state: TrackerState
  handlers: SheetHandlers
  renameList: (listId: string, name: string) => void
  removeQuestionFromList: (listId: string, questionId: string) => void
  deleteList: (listId: string) => void
  addManualQuestion: (title: string, link: string) => void
  refreshList?: (listId: string) => void
  refreshing?: boolean
  allLists: QuestionList[]
  /** Parsed interview feed; undefined when none is loaded, in which case no follow-up UI appears. */
  feed?: FeedIndex
}

export function ListSheet({
  list,
  state,
  handlers,
  renameList,
  removeQuestionFromList,
  deleteList,
  addManualQuestion,
  refreshList,
  refreshing,
  allLists,
  feed,
}: ListSheetProps) {
  const entries = list.entries
  const hasFrequency = useMemo(() => Boolean(entries && Object.values(entries).some((entry) => entry.frequency !== undefined)), [entries])
  const hasAcceptance = useMemo(() => Boolean(entries && Object.values(entries).some((entry) => entry.acceptance !== undefined)), [entries])
  const hasRank = Boolean(entries)
  // One list per source; its time windows (30 days, 3 months, all time...) are filters over the same questions.
  const windows = list.windows ?? []
  const counts = useMemo(() => windowCounts(list), [list])
  const [windowKey, setWindowKey] = useState('all')
  const activeWindow = windows.some((item) => item.key === windowKey) ? windowKey : 'all'
  const scopeIds = useMemo(
    () => (activeWindow === 'all' ? list.questionIds : list.questionIds.filter((id) => list.entries?.[id]?.byWindow?.[activeWindow])),
    [activeWindow, list.entries, list.questionIds],
  )
  /** Rank, frequency and acceptance as they are in the chosen window (they differ per window). */
  const viewEntries = useMemo(() => {
    if (activeWindow === 'all' || !list.entries) return list.entries
    const result: Record<string, ListEntry> = {}
    scopeIds.forEach((id) => {
      const entry = list.entries?.[id]
      const inWindow = entry?.byWindow?.[activeWindow]
      if (entry && inWindow) result[id] = { ...entry, rank: inWindow.rank, frequency: inWindow.frequency, acceptance: inWindow.acceptance }
    })
    return result
  }, [activeWindow, list.entries, scopeIds])

  const [sortKey, setSortKey] = useState<SortKey>(hasFrequency ? 'frequency' : hasRank ? 'rank' : 'title')
  const [descending, setDescending] = useState(hasFrequency)
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [difficulty, setDifficulty] = useState<Question['difficulty'] | 'all'>('all')
  const [confidence, setConfidence] = useState<Confidence | 'all'>('all')
  const [topN, setTopN] = useState(0)
  const [limit, setLimit] = useState(PAGE)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [manualTitle, setManualTitle] = useState('')
  const [manualLink, setManualLink] = useState('')

  const questions = state.questions
  const progressMap = state.progress
  const settings = state.settings
  const showFrequency = hasFrequency && settings.showFrequency
  const system = isSystemList(list.id)
  const custom = !system && !list.source && !list.id.startsWith('company-all:')
  const canEdit = !system && !list.id.startsWith('company-all:')

  const topics = useMemo(
    () =>
      Array.from(new Set(list.questionIds.flatMap((id) => questions[id]?.tags ?? []))).sort((a, b) => a.localeCompare(b)),
    [list.questionIds, questions],
  )

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const rank = (id: string) => viewEntries?.[id]?.rank ?? Number.MAX_SAFE_INTEGER
    let ids = scopeIds.filter((id) => questions[id])

    if (topN > 0) {
      // "Top N" always means the N most frequent (or first N in source order) before other filters.
      ids = [...ids]
        .sort((a, b) =>
          hasFrequency ? (viewEntries?.[b]?.frequency ?? -1) - (viewEntries?.[a]?.frequency ?? -1) : rank(a) - rank(b),
        )
        .slice(0, topN)
    }

    const filtered = ids.filter((id) => {
      const question = questions[id]
      const progress = progressMap[id] ?? createProgress()
      if (needle) {
        const text = `${question.title} ${question.tags.join(' ')} ${question.aliases.join(' ')}`.toLowerCase()
        if (!text.includes(needle)) return false
      }
      if (topic !== 'all' && !question.tags.includes(topic)) return false
      if (difficulty !== 'all' && question.difficulty !== difficulty) return false
      if (confidence !== 'all' && progress.confidence !== confidence) return false
      if (status === 'todo' && progress.done) return false
      if (status === 'done' && !progress.done) return false
      if (status === 'redo' && !progress.redo) return false
      if (status === 'favorite' && !progress.favorite) return false
      if (!settings.showSolvedInLists && progress.done) return false
      return true
    })

    const direction = descending ? -1 : 1
    const number = (value: number | undefined) => value ?? Number.NEGATIVE_INFINITY
    return filtered.sort((a, b) => {
      const qa = questions[a]
      const qb = questions[b]
      const pa = progressMap[a] ?? createProgress()
      const pb = progressMap[b] ?? createProgress()
      let result = 0
      switch (sortKey) {
        case 'rank':
          result = rank(a) - rank(b)
          break
        case 'frequency':
          result = number(viewEntries?.[a]?.frequency) - number(viewEntries?.[b]?.frequency)
          break
        case 'acceptance':
          result = number(viewEntries?.[a]?.acceptance) - number(viewEntries?.[b]?.acceptance)
          break
        case 'difficulty':
          result = difficultyRank[qa.difficulty] - difficultyRank[qb.difficulty]
          break
        case 'topics':
          result = (qa.tags[0] ?? '').localeCompare(qb.tags[0] ?? '')
          break
        case 'count':
          result = (pa.doneCount ?? 0) - (pb.doneCount ?? 0)
          break
        case 'confidence':
          result = confidenceLevels.indexOf(pa.confidence) - confidenceLevels.indexOf(pb.confidence)
          break
        case 'lastDone':
          result = (Date.parse(pa.lastDoneAt ?? '') || 0) - (Date.parse(pb.lastDoneAt ?? '') || 0)
          break
        default:
          result = qa.title.localeCompare(qb.title)
      }
      return (result || qa.title.localeCompare(qb.title)) * (result ? direction : 1)
    })
  }, [confidence, descending, difficulty, viewEntries, hasFrequency, scopeIds, progressMap, query, questions, settings.showSolvedInLists, sortKey, status, topN, topic])

  const completion = listCompletion({ questionIds: scopeIds }, progressMap)
  const redoCount = scopeIds.filter((id) => progressMap[id]?.redo).length
  const selected = selectedId ? questions[selectedId] : null
  const selectedProgress = selectedId ? progressMap[selectedId] ?? createProgress() : null

  // [minimum px, grid track]. The table scrolls sideways instead of clipping when the window is narrow.
  const tracks: ([number, string] | null)[] = [
    [60, '60px'], // done
    [190, 'minmax(190px, 1.4fr)'], // question
    [100, 'minmax(100px, .6fr)'], // platform links
    settings.showDifficulty ? [96, '96px'] : null,
    showFrequency ? [64, '64px'] : null,
    [118, '118px'], // count
    [148, 'minmax(148px, .7fr)'], // confidence
    [46, '46px'], // redo
    [50, '50px'], // favorite
    settings.showTopics ? [150, 'minmax(150px, 1fr)'] : null,
    settings.showNotes ? [130, 'minmax(130px, .9fr)'] : null,
  ]
  const active = tracks.filter((track): track is [number, string] => Boolean(track))
  const columns = active.map(([, css]) => css).join(' ')
  const minWidth = active.reduce((sum, [min]) => sum + min, 0) + (active.length - 1) * 12 + 28

  const containingLists = selectedId ? allLists.filter((item) => item.questionIds.includes(selectedId)) : []
  const selectedEntry = selectedId ? viewEntries?.[selectedId] : undefined
  const selectedWindows = selectedId ? windows.filter((item) => list.entries?.[selectedId]?.byWindow?.[item.key]) : []

  const submitManual = () => {
    if (!manualTitle.trim()) return
    addManualQuestion(manualTitle, manualLink)
    setManualTitle('')
    setManualLink('')
  }

  const sortOptions: [SortKey, string][] = [
    ...(hasRank ? ([['rank', 'Source order']] as [SortKey, string][]) : []),
    ...(hasFrequency ? ([['frequency', 'Frequency']] as [SortKey, string][]) : []),
    ...(hasAcceptance ? ([['acceptance', 'Acceptance']] as [SortKey, string][]) : []),
    ['title', 'Question name'],
    ['difficulty', 'Difficulty'],
    ['topics', 'Topic'],
    ['count', 'Solve count'],
    ['confidence', 'Confidence'],
    ['lastDone', 'Last solved'],
  ]

  useEffect(() => {
    if (!selectedId) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setSelectedId(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedId])

  const topicOptions = useMemo(() => [{ value: 'all', label: 'All topics' }, ...topics.map((tag) => ({ value: tag, label: tag }))], [topics])
  const topNOptions = useMemo(
    () => [
      { value: 0, label: 'All questions' },
      ...[25, 50, 100, 150, 200, 300]
        .filter((n) => n < scopeIds.length)
        .map((n) => ({ value: n, label: `Top ${n}${hasFrequency ? ' by frequency' : ''}` })),
    ],
    [hasFrequency, scopeIds.length],
  )

  return (
    <>
      <section className="sheet-head">
        {editing && canEdit && !list.source && (
          <input className="field list-name-editor" value={list.name} onChange={(event) => renameList(list.id, event.target.value)} aria-label="Edit list name" />
        )}
        <div className="toolbar">
          <span className="muted">
            {completion.done} done · {completion.total - completion.done} remaining · {completion.percent}% complete
            {redoCount > 0 && ` · ${redoCount} to redo`}
          </span>
          <div className="page-actions" style={{ marginLeft: 'auto' }}>
            {list.source?.kind === 'github' && refreshList && (
              <button type="button" className="btn btn-quiet" disabled={refreshing} onClick={() => refreshList(list.id)} title="Re-download this list from GitHub; your progress is kept">
                <RefreshCw size={15} className={clsx(refreshing && 'spin')} />
                {refreshing ? 'Refreshing' : 'Refresh'}
              </button>
            )}
            {canEdit && (
              <button type="button" className={clsx('btn btn-quiet', editing && 'is-on')} onClick={() => setEditing(!editing)}>
                <Pencil size={15} />
                {editing ? 'Done editing' : 'Edit'}
              </button>
            )}
            {canEdit && (
              <button type="button" className="btn btn-danger" onClick={() => deleteList(list.id)}>
                <Trash2 size={15} />
                Delete
              </button>
            )}
          </div>
        </div>
        <div className="bar" role="progressbar" aria-valuenow={completion.percent} aria-valuemin={0} aria-valuemax={100} aria-label="List completion">
          <span style={{ width: `${completion.percent}%` }} />
        </div>
        {list.source && (
          <div className="source-line">
            {list.company && <span className="chip">{list.company}</span>}
            {windows.length > 0 && <span className="chip">{windows.length} time window{windows.length === 1 ? '' : 's'}</span>}
            {(list.source.parts?.length ?? 0) > 1 && <span className="chip">{list.source.parts?.length} files</span>}
            {list.source.url ? (
              <a href={list.source.url} target="_blank" rel="noreferrer">
                {list.source.repo ?? list.source.url}
                {list.source.path ? ` / ${list.source.path}` : ''}
                <ExternalLink size={12} />
              </a>
            ) : (
              <span>{list.source.fileName}</span>
            )}
            <span title={list.sourceUpdatedAt}>Updated upstream {formatDay(list.sourceUpdatedAt)} ({timeAgo(list.sourceUpdatedAt)})</span>
            <span title={list.importedAt}>Imported {formatDay(list.importedAt)}</span>
          </div>
        )}
      </section>

      {windows.length > 0 && (
        <section className="sheet-tools window-tools" aria-label="Time window">
          <div className="chip-row" role="group" aria-label="Filter by time window">
            <span className="label">Time window</span>
            <button type="button" className={clsx('chip', activeWindow === 'all' && 'is-on')} aria-pressed={activeWindow === 'all'} onClick={() => setWindowKey('all')}>
              All windows · {list.questionIds.length}
            </button>
            {windows.map((item) => (
              <button
                type="button"
                key={item.key}
                className={clsx('chip', activeWindow === item.key && 'is-on')}
                aria-pressed={activeWindow === item.key}
                onClick={() => setWindowKey(activeWindow === item.key ? 'all' : item.key)}
              >
                {item.label} · {counts[item.key] ?? 0}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="sheet-tools" aria-label="Filters">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search questions, topics, aliases" aria-label="Search questions" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <Select label="Status" value={status} onChange={setStatus} options={statusOptions} />
        <Select label="Difficulty" value={difficulty} onChange={setDifficulty} options={difficultyOptions} />
        <Select label="Topic" value={topic} onChange={setTopic} options={topicOptions} />
        <Select label="Confidence" value={confidence} onChange={setConfidence} options={confidenceFilterOptions} />
      </section>

      <section className="sheet-tools" aria-label="Sorting">
        <Select
          label="Sort"
          prefix
          value={sortKey}
          options={sortOptions.map(([value, label]) => ({ value, label }))}
          onChange={(next) => {
            setSortKey(next)
            setDescending(next === 'frequency' || next === 'acceptance' || next === 'lastDone')
          }}
        />
        <button type="button" className="btn" onClick={() => setDescending(!descending)} aria-label={descending ? 'Sorted descending' : 'Sorted ascending'} title="Reverse the order">
          {descending ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          {descending ? 'Descending' : 'Ascending'}
        </button>
        {scopeIds.length > 25 && <Select label="Show" prefix value={topN} onChange={setTopN} options={topNOptions} />}
        <span className="count">
          {visible.length} of {scopeIds.length} questions
        </span>
      </section>

      <div key={activeWindow} className={clsx('question-table stagger', settings.compactMode && 'compact')} style={{ ['--row-min' as string]: `${minWidth}px` }}>
        <div className="table-row table-header" style={{ gridTemplateColumns: columns }}>
          <span>Done</span>
          <span>Question</span>
          <span>Links</span>
          {settings.showDifficulty && <span>Difficulty</span>}
          {showFrequency && <span>Freq.</span>}
          <span>Count</span>
          <span>Confidence</span>
          <span>Redo</span>
          <span>Fav</span>
          {settings.showTopics && <span>Topics</span>}
          {settings.showNotes && <span>Notes</span>}
        </div>
        {visible.length === 0 ? (
          <div className="empty-state">
            <Upload size={22} />
            <strong>No questions match this view</strong>
            <span>{list.questionIds.length ? 'Relax your filters.' : 'Import a list or add a question below.'}</span>
          </div>
        ) : (
          visible.slice(0, limit).map((id) => (
            <QuestionRow
              key={id}
              question={questions[id]}
              progress={progressMap[id] ?? createProgress()}
              entry={viewEntries?.[id]}
              columns={columns}
              showFrequency={showFrequency}
              settings={settings}
              selected={selectedId === id}
              editing={editing && canEdit}
              listId={list.id}
              listName={list.name}
              handlers={handlers}
              onSelect={setSelectedId}
              onRemove={removeQuestionFromList}
            />
          ))
        )}
      </div>
      {visible.length > limit && (
        <div className="show-more">
          <button type="button" className="btn" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, visible.length - limit)} more ({visible.length - limit} hidden)
          </button>
        </div>
      )}

      {(custom || list.id === 'dashboard') && (
        <div className="add-question">
          <strong>Add a question</strong>
          <input className="field" placeholder="Title" aria-label="Question title" value={manualTitle} onChange={(event) => setManualTitle(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && submitManual()} />
          <input className="field" placeholder="Link (optional)" aria-label="Question link" value={manualLink} onChange={(event) => setManualLink(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && submitManual()} />
          <button type="button" className="btn btn-primary" onClick={submitManual}>
            <Plus size={16} />
            Add
          </button>
        </div>
      )}

      {selected && selectedProgress && (
        <>
          <div className="drawer-scrim" onClick={() => setSelectedId(null)} />
          <aside className="question-details stagger" role="dialog" aria-label={`Details for ${selected.title}`}>
            <div className="details-head">
              <h2>{selected.title}</h2>
              <button type="button" className="icon-btn" onClick={() => setSelectedId(null)} aria-label="Close details">
                <X size={18} />
              </button>
            </div>
            <div className="details-grid">
              <span>
                Difficulty
                <strong>{selected.difficulty}</strong>
              </span>
              <span>
                Solves
                <strong>{selectedProgress.doneCount}</strong>
              </span>
              <span>
                Confidence
                <strong>{selectedProgress.confidence}</strong>
              </span>
              <span>
                Last solved
                <strong>{formatDate(selectedProgress.lastDoneAt)}</strong>
              </span>
              {selectedEntry?.frequency !== undefined && (
                <span>
                  Frequency here
                  <strong>{formatNumber(selectedEntry.frequency)}</strong>
                </span>
              )}
              {selectedEntry?.acceptance !== undefined && (
                <span>
                  Acceptance
                  <strong>{formatNumber(selectedEntry.acceptance)}</strong>
                </span>
              )}
            </div>
            <FollowUps
              key={selected.id}
              feed={feed}
              questionId={selected.id}
              title={selected.title}
              progress={selectedProgress}
              onToggle={handlers.toggleFollowUp}
            />
            {selectedEntry?.extra && (
              <div className="details-section">
                <h3>From the source list</h3>
                <dl className="extra-fields">
                  {Object.entries(selectedEntry.extra).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{/^https?:\/\//.test(value) ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {selectedWindows.length > 0 && (
              <div className="details-section">
                <h3>Time windows</h3>
                <div className="topic-list">
                  {selectedWindows.map((item) => <span className="chip" key={item.key}>{item.label}</span>)}
                </div>
              </div>
            )}
            <div className="details-section">
              <h3>Topics</h3>
              <div className="topic-list">
                {selected.tags.length ? selected.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>) : <span className="muted">None</span>}
              </div>
            </div>
            <div className="details-section">
              <h3>Companies</h3>
              <div className="topic-list">
                {(selected.companies ?? []).length ? selected.companies.map((company) => <span className="chip" key={company}>{company}</span>) : <span className="muted">None</span>}
              </div>
            </div>
            <div className="details-section">
              <h3>Appears in lists</h3>
              <div className="topic-list">
                {containingLists.map((item) => (
                  <span className="chip" key={item.id}>{item.name}</span>
                ))}
              </div>
            </div>
            <div className="details-section">
              <h3>Links</h3>
              <PlatformLinks question={selected} enabled={Object.fromEntries(platforms.map((p) => [p, true])) as Record<Platform, boolean>} />
            </div>
            <div className="details-section">
              <h3>Notes</h3>
              <textarea
                value={selectedProgress.notes ?? ''}
                onChange={(event) => handlers.updateNotes(selected.id, event.target.value)}
                placeholder="Approach, mistakes, revision cues"
                aria-label="Notes"
              />
            </div>
          </aside>
        </>
      )}
    </>
  )
}
