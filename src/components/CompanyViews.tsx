import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { Building2, ChevronRight, ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { listCompletion, virtualCompanyList } from '../tracker'
import type { CompanySummary } from '../tracker'
import { formatDay, timeAgo } from '../ui'
import type { QuestionList, TrackerState } from '../types'
import { ImportPanel } from './ImportPanel'
import type { ImportedListPayload } from './ImportPanel'

type CompaniesProps = {
  companies: CompanySummary[]
  open: (path: string) => void
  onImport: (items: ImportedListPayload[]) => void
}

type CompanySort = 'lists' | 'questions' | 'name' | 'progress' | 'updated'

export function CompaniesView({ companies, open, onImport }: CompaniesProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<CompanySort>('lists')

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const pct = (company: CompanySummary) => (company.questionIds.length ? company.done / company.questionIds.length : 0)
    return companies
      .filter((company) => !needle || company.name.toLowerCase().includes(needle))
      .sort((a, b) => {
        switch (sort) {
          case 'name':
            return a.name.localeCompare(b.name)
          case 'questions':
            return b.questionIds.length - a.questionIds.length
          case 'progress':
            return pct(b) - pct(a)
          case 'updated':
            return (b.lastUpdated ?? '').localeCompare(a.lastUpdated ?? '')
          default:
            return b.listIds.length - a.listIds.length || b.questionIds.length - a.questionIds.length
        }
      })
  }, [companies, query, sort])

  return (
    <>
      <ImportPanel onImport={onImport} />
      <section className="company-grid-controls">
        <div className="search-box">
          <Search size={18} />
          <input placeholder="Search companies..." value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <label>
          Sort by
          <select value={sort} onChange={(event) => setSort(event.target.value as CompanySort)}>
            <option value="lists">Most lists</option>
            <option value="questions">Most questions</option>
            <option value="updated">Recently updated</option>
            <option value="progress">Most complete</option>
            <option value="name">Name</option>
          </select>
        </label>
      </section>
      {companies.length === 0 ? (
        <div className="empty-state">
          <Building2 size={22} />
          <strong>No companies yet.</strong>
          <span>Paste a GitHub link to a company-wise list repo above, for example a repo with one folder per company.</span>
        </div>
      ) : (
        <div className="company-grid">
          {shown.map((company) => {
            const percent = company.questionIds.length ? Math.round((company.done / company.questionIds.length) * 100) : 0
            return (
              <button type="button" key={company.slug} className="company-card" onClick={() => open(`/company/${company.slug}`)}>
                <div className="company-card-head">
                  <strong>{company.name}</strong>
                  <ChevronRight size={18} />
                </div>
                <div className="company-card-stats">
                  <span>
                    <b>{company.listIds.length}</b> list{company.listIds.length === 1 ? '' : 's'}
                  </span>
                  <span>
                    <b>{company.questionIds.length}</b> questions
                  </span>
                  {company.redo > 0 && (
                    <span>
                      <b>{company.redo}</b> to redo
                    </span>
                  )}
                </div>
                <div className="progress-track">
                  <span style={{ width: `${percent}%` }} />
                </div>
                <small>
                  {company.done} done ({percent}%)
                  {company.lastUpdated ? ` · updated ${timeAgo(company.lastUpdated)}` : ''}
                </small>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

type ListSort = 'updated' | 'imported' | 'questions' | 'remaining' | 'progress' | 'name'

type CompanyProps = {
  company: CompanySummary
  state: TrackerState
  open: (path: string) => void
  onImport: (items: ImportedListPayload[]) => void
  deleteList: (listId: string) => void
  refreshList: (listId: string) => void
  refreshingIds: string[]
}

export function CompanyView({ company, state, open, onImport, deleteList, refreshList, refreshingIds }: CompanyProps) {
  const [sort, setSort] = useState<ListSort>('updated')
  const [query, setQuery] = useState('')
  const [period, setPeriod] = useState('all')
  const [source, setSource] = useState('all')
  const [adding, setAdding] = useState(false)

  const lists = company.listIds.map((id) => state.lists[id]).filter(Boolean)
  const periods = Array.from(new Set(lists.map((list) => list.period).filter(Boolean) as string[]))
  const sources = Array.from(new Set(lists.map((list) => list.source?.repo ?? list.source?.fileName ?? 'Manual')))
  const everything = virtualCompanyList(state, company.name)

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const completion = (list: QuestionList) => listCompletion(list, state.progress)
    return lists
      .filter((list) => {
        const origin = list.source?.repo ?? list.source?.fileName ?? 'Manual'
        if (period !== 'all' && list.period !== period) return false
        if (source !== 'all' && origin !== source) return false
        return !needle || `${list.name} ${list.period ?? ''} ${origin}`.toLowerCase().includes(needle)
      })
      .sort((a, b) => {
        switch (sort) {
          case 'imported':
            return (b.importedAt ?? '').localeCompare(a.importedAt ?? '')
          case 'questions':
            return b.questionIds.length - a.questionIds.length
          case 'remaining': {
            const [ca, cb] = [completion(a), completion(b)]
            return cb.total - cb.done - (ca.total - ca.done)
          }
          case 'progress':
            return completion(b).percent - completion(a).percent
          case 'name':
            return a.name.localeCompare(b.name)
          default:
            return (b.sourceUpdatedAt ?? b.importedAt ?? '').localeCompare(a.sourceUpdatedAt ?? a.importedAt ?? '')
        }
      })
  }, [lists, period, query, sort, source, state.progress])

  const renderCard = (list: QuestionList, virtual = false) => {
    const completion = listCompletion(list, state.progress)
    const redo = list.questionIds.filter((id) => state.progress[id]?.redo).length
    const origin = list.source?.repo ?? list.source?.fileName
    return (
      <div key={list.id} className={clsx('list-card', virtual && 'virtual')}>
        <button type="button" className="list-card-main" onClick={() => open(`/list/${encodeURIComponent(list.id)}`)}>
          <div className="list-card-title">
            <strong>{virtual ? list.name : (list.period ?? list.name)}</strong>
            {origin && <span className="source-chip">{origin}</span>}
          </div>
          <div className="list-card-meta">
            {!virtual && (
              <span title={list.sourceUpdatedAt}>
                Updated {formatDay(list.sourceUpdatedAt ?? list.importedAt)} ({timeAgo(list.sourceUpdatedAt ?? list.importedAt)})
              </span>
            )}
            <span>{list.questionIds.length} questions</span>
            {redo > 0 && <span>{redo} to redo</span>}
          </div>
          <div className="progress-track">
            <span style={{ width: `${completion.percent}%`, background: list.color }} />
          </div>
          <small>
            {completion.done}/{completion.total} done ({completion.percent}%)
          </small>
        </button>
        {!virtual && (
          <div className="list-card-actions">
            {list.source?.url && (
              <a href={list.source.url} target="_blank" rel="noreferrer" title="Open source on GitHub" aria-label="Open source on GitHub">
                <ExternalLink size={16} />
              </a>
            )}
            {list.source?.kind === 'github' && (
              <button type="button" onClick={() => refreshList(list.id)} title="Refresh from source" aria-label="Refresh from source">
                <RefreshCw size={16} className={clsx(refreshingIds.includes(list.id) && 'spin')} />
              </button>
            )}
            <button type="button" onClick={() => deleteList(list.id)} title="Remove list" aria-label="Remove list">
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <section className="company-summary">
        <span>
          <b>{lists.length}</b> lists
        </span>
        <span>
          <b>{company.questionIds.length}</b> distinct questions
        </span>
        <span>
          <b>{company.done}</b> done
        </span>
        <span>
          <b>{company.redo}</b> to redo
        </span>
        <button type="button" onClick={() => setAdding(!adding)}>
          <Plus size={16} />
          {adding ? 'Close import' : `Add a ${company.name} list`}
        </button>
      </section>
      {adding && <ImportPanel company={company.name} onImport={onImport} />}

      <section className="command-band company-list-filters">
        <div className="search-box">
          <Search size={18} />
          <input placeholder="Filter lists..." value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <select value={sort} onChange={(event) => setSort(event.target.value as ListSort)} aria-label="Sort lists">
          <option value="updated">Sort: most recently updated</option>
          <option value="imported">Sort: recently imported</option>
          <option value="questions">Sort: most questions</option>
          <option value="remaining">Sort: most left to do</option>
          <option value="progress">Sort: most complete</option>
          <option value="name">Sort: name</option>
        </select>
        <select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Filter by time window">
          <option value="all">Any time window</option>
          {periods.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <select value={source} onChange={(event) => setSource(event.target.value)} aria-label="Filter by source">
          <option value="all">Any source</option>
          {sources.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </section>

      <div className="list-card-grid">
        {shown.map((list) => renderCard(list))}
        {everything.questionIds.length > 0 && !query && period === 'all' && source === 'all' && renderCard(everything, true)}
        {shown.length === 0 && <p className="empty-copy">No lists match. Add one with the button above.</p>}
      </div>
    </>
  )
}
