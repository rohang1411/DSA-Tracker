import { memo, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowUpRight, Check, Circle, ExternalLink, Heart, Pencil, Plus, RefreshCw, Repeat, Search, Trash2, Upload, X } from 'lucide-react'
import { confidenceLevels, createProgress, platforms } from '../data'
import { isSystemList, listCompletion } from '../tracker'
import { confidenceClass, difficultyRank, formatDate, formatDay, formatNumber, platformMeta, timeAgo } from '../ui'
import type { Confidence, ListEntry, Platform, Progress, Question, QuestionList, Settings, TrackerState } from '../types'

export type SheetHandlers = {
  toggleDone: (questionId: string) => void
  updateDoneCount: (questionId: string, amount: number) => void
  setConfidence: (questionId: string, confidence: Confidence) => void
  updateNotes: (questionId: string, notes: string) => void
  toggleFavorite: (questionId: string) => void
  toggleRedo: (questionId: string) => void
}

type SortKey = 'rank' | 'frequency' | 'acceptance' | 'title' | 'difficulty' | 'topics' | 'count' | 'confidence' | 'lastDone'
type StatusFilter = 'all' | 'todo' | 'done' | 'redo' | 'favorite'

const PAGE = 200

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
        {progress.done ? <Check size={16} /> : <Circle size={16} />}
      </button>

      <div className="question-cell">
        <strong>{question.title}</strong>
        <span>{progress.lastDoneAt ? `Last solved ${formatDate(progress.lastDoneAt)}` : 'Not solved yet'}</span>
      </div>

<PlatformLinks question={question} enabled={settings.enabledPlatforms} onClick />

      {settings.showDifficulty && (
        <span className={clsx('difficulty-pill', question.difficulty.toLowerCase())}>{question.difficulty}</span>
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

      <select
        value={progress.confidence}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => handlers.setConfidence(question.id, event.target.value as Confidence)}
        aria-label={`Confidence for ${question.title}`}
      >
        {confidenceLevels.map((level) => (
          <option key={level}>{level}</option>
        ))}
      </select>

      <button
        type="button"
        className={clsx('redo-button', progress.redo && 'active')}
        onClick={(event) => {
          event.stopPropagation()
          handlers.toggleRedo(question.id)
        }}
        aria-pressed={Boolean(progress.redo)}
        title={progress.redo ? 'Marked to redo' : 'Mark to redo'}
        aria-label={`${progress.redo ? 'Unmark' : 'Mark'} ${question.title} to redo`}
      >
        <Repeat size={16} />
      </button>

      {editing ? (
        <button
          type="button"
          className="remove-row-button"
          onClick={(event) => {
            event.stopPropagation()
            onRemove(listId, question.id)
          }}
          aria-label={`Remove ${question.title} from ${listName}`}
        >
          <X size={17} />
        </button>
      ) : (
        <button
          type="button"
          className={clsx('favorite-button', progress.favorite && 'active')}
          onClick={(event) => {
            event.stopPropagation()
            handlers.toggleFavorite(question.id)
          }}
          aria-label={`${progress.favorite ? 'Remove' : 'Add'} favorite`}
        >
          <Heart size={17} fill={progress.favorite ? 'currentColor' : 'none'} />
        </button>
      )}

      {settings.showTopics && (
        <div className="topic-list">
          {question.tags.length ? (
            <>
              {question.tags.slice(0, 2).map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
              {question.tags.length > 2 && <span title={question.tags.slice(2).join(', ')}>+{question.tags.length - 2}</span>}
            </>
          ) : (
            <span>Unsorted</span>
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
}: ListSheetProps) {
  const entries = list.entries
  const hasFrequency = useMemo(() => Boolean(entries && Object.values(entries).some((entry) => entry.frequency !== undefined)), [entries])
  const hasAcceptance = useMemo(() => Boolean(entries && Object.values(entries).some((entry) => entry.acceptance !== undefined)), [entries])
  const hasRank = Boolean(entries)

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
    const rank = (id: string) => entries?.[id]?.rank ?? Number.MAX_SAFE_INTEGER
    let ids = list.questionIds.filter((id) => questions[id])

    if (topN > 0) {
      // "Top N" always means the N most frequent (or first N in source order) before other filters.
      ids = [...ids]
        .sort((a, b) =>
          hasFrequency ? (entries?.[b]?.frequency ?? -1) - (entries?.[a]?.frequency ?? -1) : rank(a) - rank(b),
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
          result = number(entries?.[a]?.frequency) - number(entries?.[b]?.frequency)
          break
        case 'acceptance':
          result = number(entries?.[a]?.acceptance) - number(entries?.[b]?.acceptance)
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
  }, [confidence, descending, difficulty, entries, hasFrequency, list.questionIds, progressMap, query, questions, settings.showSolvedInLists, sortKey, status, topN, topic])

  const completion = listCompletion(list, progressMap)
  const redoCount = list.questionIds.filter((id) => progressMap[id]?.redo).length
  const selected = selectedId ? questions[selectedId] : null
  const selectedProgress = selectedId ? progressMap[selectedId] ?? createProgress() : null

  // [minimum px, grid track]. The table scrolls sideways instead of clipping when the window is narrow.
  const tracks: ([number, string] | null)[] = [
    [60, '60px'], // done
    [210, 'minmax(210px, 1.4fr)'], // question
    [118, 'minmax(118px, .6fr)'], // platform links
    settings.showDifficulty ? [96, '96px'] : null,
    showFrequency ? [64, '64px'] : null,
    [118, '118px'], // count
    [190, '190px'], // confidence
    [46, '46px'], // redo
    [50, '50px'], // favorite
    settings.showTopics ? [190, 'minmax(190px, 1fr)'] : null,
    settings.showNotes ? [160, 'minmax(160px, .9fr)'] : null,
  ]
  const active = tracks.filter((track): track is [number, string] => Boolean(track))
  const columns = active.map(([, css]) => css).join(' ')
  const minWidth = active.reduce((sum, [min]) => sum + min, 0) + (active.length - 1) * 12 + 28

  const containingLists = selectedId ? allLists.filter((item) => item.questionIds.includes(selectedId)) : []
  const selectedEntry = selectedId ? entries?.[selectedId] : undefined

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

  return (
    <>
      <section className="command-band sheet-filters">
        <div className="search-box">
          <Search size={18} />
          <input placeholder="Search questions, topics, aliases..." value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)} aria-label="Filter by status">
          <option value="all">Any status</option>
          <option value="todo">To do</option>
          <option value="done">Done</option>
          <option value="redo">To redo</option>
          <option value="favorite">Favorites</option>
        </select>
        <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as typeof difficulty)} aria-label="Filter by difficulty">
          <option value="all">Any difficulty</option>
          <option>Easy</option>
          <option>Medium</option>
          <option>Hard</option>
        </select>
        <select value={topic} onChange={(event) => setTopic(event.target.value)} aria-label="Filter by topic">
          <option value="all">All topics</option>
          {topics.map((tag) => (
            <option key={tag}>{tag}</option>
          ))}
        </select>
        <select value={confidence} onChange={(event) => setConfidence(event.target.value as Confidence | 'all')} aria-label="Filter by confidence">
          <option value="all">All confidence</option>
          {confidenceLevels.map((level) => (
            <option key={level}>{level}</option>
          ))}
        </select>
      </section>

      <section className="table-section">
        <div className="table-heading">
          <div>
            {editing && canEdit && !list.source ? (
              <input className="list-name-editor" value={list.name} onChange={(event) => renameList(list.id, event.target.value)} aria-label="Edit list name" />
            ) : (
              <h2>{list.name}</h2>
            )}
            <p>
              {completion.done} done, {completion.total - completion.done} remaining, {completion.percent}% complete
              {redoCount > 0 && `, ${redoCount} to redo`}
            </p>
          </div>
          <div className="heading-actions">
            {list.source?.kind === 'github' && refreshList && (
              <button type="button" className="secondary-button" disabled={refreshing} onClick={() => refreshList(list.id)} title="Re-download this list from GitHub; your progress is kept">
                <RefreshCw size={16} className={clsx(refreshing && 'spin')} />
                {refreshing ? 'Refreshing' : 'Refresh from source'}
              </button>
            )}
            {canEdit && (
              <button type="button" className={clsx('secondary-button', editing && 'active')} onClick={() => setEditing(!editing)}>
                <Pencil size={16} />
                {editing ? 'Done editing' : 'Edit list'}
              </button>
            )}
            {canEdit && (
              <button type="button" className="danger-button" onClick={() => deleteList(list.id)}>
                <Trash2 size={16} />
                Delete list
              </button>
            )}
          </div>
        </div>

        {list.source && (
          <div className="source-strip">
            {list.company && <span className="source-chip">{list.company}</span>}
            {list.period && <span className="source-chip">{list.period}</span>}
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

        <div className="progress-track" aria-label={`${completion.percent}% complete`}>
          <span style={{ width: `${completion.percent}%`, background: list.color }} />
        </div>

        <div className="table-tools">
          <label>
            Sort by
            <select
              value={sortKey}
              onChange={(event) => {
                const next = event.target.value as SortKey
                setSortKey(next)
                setDescending(next === 'frequency' || next === 'acceptance' || next === 'lastDone')
              }}
            >
              {sortOptions.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="secondary-button" onClick={() => setDescending(!descending)}>
            {descending ? 'Descending' : 'Ascending'}
          </button>
          {list.questionIds.length > 25 && (
            <label>
              Show
              <select value={topN} onChange={(event) => setTopN(Number(event.target.value))}>
                <option value={0}>All questions</option>
                {[25, 50, 100, 150, 200, 300].filter((n) => n < list.questionIds.length).map((n) => (
                  <option key={n} value={n}>
                    Top {n}{hasFrequency ? ' by frequency' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="result-count">
            {visible.length} of {list.questionIds.length} questions
          </span>
        </div>

        <div className="question-table" style={{ ['--row-min' as string]: `${minWidth}px` }}>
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
              <strong>No questions match this view.</strong>
              <span>{list.questionIds.length ? 'Relax your filters.' : 'Import a list or add a question below.'}</span>
            </div>
          ) : (
            visible.slice(0, limit).map((id) => (
              <QuestionRow
                key={id}
                question={questions[id]}
                progress={progressMap[id] ?? createProgress()}
                entry={entries?.[id]}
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
            <button type="button" className="secondary-button" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, visible.length - limit)} more ({visible.length - limit} hidden)
            </button>
          </div>
        )}

        {(custom || list.id === 'dashboard') && (
          <div className="add-question-row">
            <strong>Add a question</strong>
            <input placeholder="Title" value={manualTitle} onChange={(event) => setManualTitle(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && submitManual()} />
            <input placeholder="Link (optional)" value={manualLink} onChange={(event) => setManualLink(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && submitManual()} />
            <button type="button" onClick={submitManual}>
              <Plus size={17} />
              Add
            </button>
          </div>
        )}

        {selected && selectedProgress && (
          <aside className="question-details">
            <div className="details-heading">
              <div>
                <p className="eyebrow">Question details</p>
                <h2>{selected.title}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setSelectedId(null)} aria-label="Close details">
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
            <div className="details-section">
              <h3>Topics</h3>
              <div className="topic-list">
                {selected.tags.length ? selected.tags.map((tag) => <span key={tag}>{tag}</span>) : <span>None</span>}
              </div>
            </div>
            <div className="details-section">
              <h3>Companies</h3>
              <div className="topic-list company-tags">
                {(selected.companies ?? []).length ? selected.companies.map((company) => <span key={company}>{company}</span>) : <span>None</span>}
              </div>
            </div>
            <div className="details-section">
              <h3>Appears in lists</h3>
              <div className="list-chip-row">
                {containingLists.map((item) => (
                  <span key={item.id}>{item.company && item.period ? `${item.company} · ${item.period}` : item.name}</span>
                ))}
              </div>
            </div>
            <div className="details-section">
              <h3>Links</h3>
              <div className="detail-links">
                <PlatformLinks question={selected} enabled={Object.fromEntries(platforms.map((p) => [p, true])) as Record<Platform, boolean>} />
              </div>
            </div>
            <div className="details-section">
              <h3>Notes</h3>
              <textarea
                value={selectedProgress.notes ?? ''}
                onChange={(event) => handlers.updateNotes(selected.id, event.target.value)}
                placeholder="Add notes, mistakes, approach, or revision cues..."
              />
            </div>
          </aside>
        )}
      </section>
    </>
  )
}
