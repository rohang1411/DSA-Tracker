import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { Building2, ExternalLink, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { listCompletion, virtualCompanyList } from '../tracker'
import type { CompanySummary } from '../tracker'
import { formatDay, timeAgo } from '../ui'
import type { QuestionList, TrackerState } from '../types'
import { ImportPanel } from './ImportPanel'
import { Select } from './Select'
import type { ImportedListPayload } from './ImportPanel'

type CompaniesProps = {
  companies: CompanySummary[]
  open: (path: string) => void
  onImport: (items: ImportedListPayload[]) => void
}

type CompanySort = 'lists' | 'questions' | 'name' | 'progress' | 'updated'

const companySortOptions: { value: CompanySort; label: string }[] = [
  { value: 'lists', label: 'Most lists' },
  { value: 'questions', label: 'Most questions' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'progress', label: 'Most complete' },
  { value: 'name', label: 'Name' },
]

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
      <section className="toolbar">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search companies" aria-label="Search companies" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <Select label="Sort" prefix value={sort} onChange={setSort} options={companySortOptions} />
      </section>
      {companies.length === 0 ? (
        <div className="empty-state">
          <Building2 size={22} />
          <strong>No companies yet</strong>
          <span>Paste a GitHub link to a company-wise repo above. Folders become companies and time windows become filters.</span>
        </div>
      ) : (
        <div className="company-grid stagger">
          {shown.map((company) => {
            const percent = company.questionIds.length ? Math.round((company.done / company.questionIds.length) * 100) : 0
            return (
              <button type="button" key={company.slug} className="company-card" onClick={() => open(`/company/${company.slug}`)}>
                <span className="head">
                  <strong>{company.name}</strong>
                  <span className="meta">
                    <span>
                      {company.listIds.length} list{company.listIds.length === 1 ? '' : 's'}
                    </span>
                    <span>{company.questionIds.length} questions</span>
                    {company.redo > 0 && <span>{company.redo} to redo</span>}
                  </span>
                </span>
                <span className="bar" aria-hidden>
                  <span style={{ width: `${percent}%` }} />
                </span>
                <span className="foot">
                  <span>
                    {company.done} done · {percent}%
                  </span>
                  {company.lastUpdated && <span>{timeAgo(company.lastUpdated)}</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

type ListSort = 'updated' | 'imported' | 'questions' | 'remaining' | 'progress' | 'name'

const listSortOptions: { value: ListSort; label: string }[] = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'imported', label: 'Recently imported' },
  { value: 'questions', label: 'Most questions' },
  { value: 'remaining', label: 'Most left to do' },
  { value: 'progress', label: 'Most complete' },
  { value: 'name', label: 'Name' },
]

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
  // Every time window any of the company's lists has (one list holds many), shortest first.
  const periods = Array.from(new Map(lists.flatMap((list) => list.windows ?? []).map((item) => [item.key, item])).values()).sort(
    (a, b) => a.rank - b.rank || a.label.localeCompare(b.label),
  )
  const sources = Array.from(new Set(lists.map((list) => list.source?.repo ?? list.source?.fileName ?? 'Manual')))
  const everything = virtualCompanyList(state, company.name)

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const completion = (list: QuestionList) => listCompletion(list, state.progress)
    return lists
      .filter((list) => {
        const origin = list.source?.repo ?? list.source?.fileName ?? 'Manual'
        if (period !== 'all' && !list.windows?.some((item) => item.key === period)) return false
        if (source !== 'all' && origin !== source) return false
        return !needle || `${list.name} ${(list.windows ?? []).map((item) => item.label).join(' ')} ${origin}`.toLowerCase().includes(needle)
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

  const renderRow = (list: QuestionList, virtual = false) => {
    const completion = listCompletion(list, state.progress)
    const redo = list.questionIds.filter((id) => state.progress[id]?.redo).length
    const origin = list.source?.repo ?? list.source?.fileName
    return (
      <div key={list.id} className="list-row">
        <button type="button" className="list-row-main" onClick={() => open(`/list/${encodeURIComponent(list.id)}`)}>
          <span className="list-row-title">
            <strong>{list.name}</strong>
            {origin && <span className="chip">{origin}</span>}
          </span>
          <span className="list-row-meta">
            <span>{list.questionIds.length} questions</span>
            {!virtual && (
              <span title={list.sourceUpdatedAt}>
                Updated {formatDay(list.sourceUpdatedAt ?? list.importedAt)} ({timeAgo(list.sourceUpdatedAt ?? list.importedAt)})
              </span>
            )}
            {redo > 0 && <span>{redo} to redo</span>}
            {(list.windows?.length ?? 0) > 0 && (
              <span className="list-row-windows" title="Time windows you can filter this list by">
                {list.windows?.slice(0, 6).map((item) => (
                  <span className="chip" key={item.key}>{item.label}</span>
                ))}
                {(list.windows?.length ?? 0) > 6 && <span className="chip">+{(list.windows?.length ?? 0) - 6}</span>}
              </span>
            )}
          </span>
        </button>
        <div className="list-row-progress">
          <span className="bar" aria-hidden>
            <span style={{ width: `${completion.percent}%` }} />
          </span>
          <span>
            {completion.done}/{completion.total} done · {completion.percent}%
          </span>
        </div>
        <div className="list-row-actions">
          {!virtual && list.source?.url && (
            <a href={list.source.url} target="_blank" rel="noreferrer" title="Open source on GitHub" aria-label="Open source on GitHub">
              <ExternalLink size={15} />
            </a>
          )}
          {!virtual && list.source?.kind === 'github' && (
            <button type="button" className="icon-btn" onClick={() => refreshList(list.id)} title="Refresh from source" aria-label="Refresh from source">
              <RefreshCw size={15} className={clsx(refreshingIds.includes(list.id) && 'spin')} />
            </button>
          )}
          {!virtual && (
            <button type="button" className="icon-btn" onClick={() => deleteList(list.id)} title="Remove list" aria-label="Remove list">
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>
    )
  }

  const periodOptions = [{ value: 'all', label: 'Any time window' }, ...periods.map((item) => ({ value: item.key, label: item.label }))]
  const sourceOptions = [{ value: 'all', label: 'Any source' }, ...sources.map((item) => ({ value: item, label: item }))]
  const showEverything = everything.questionIds.length > 0 && !query && period === 'all' && source === 'all'

  return (
    <>
      <div className="toolbar">
        <span className="muted">
          {lists.length} list{lists.length === 1 ? '' : 's'} · {company.questionIds.length} distinct questions · {company.done} done
          {company.redo > 0 ? ` · ${company.redo} to redo` : ''}
        </span>
        <button type="button" className={clsx('btn', adding && 'is-on')} style={{ marginLeft: 'auto' }} onClick={() => setAdding(!adding)}>
          <Plus size={16} />
          {adding ? 'Close import' : `Add a ${company.name} list`}
        </button>
      </div>
      {adding && <ImportPanel company={company.name} onImport={onImport} />}

      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input placeholder="Filter lists" aria-label="Filter lists" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <Select label="Sort" prefix value={sort} onChange={setSort} options={listSortOptions} />
        {periods.length > 0 && <Select label="Time window" value={period} onChange={setPeriod} options={periodOptions} />}
        {sources.length > 1 && <Select label="Source" value={source} onChange={setSource} options={sourceOptions} />}
      </div>

      <div className="panel list-rows stagger">
        {shown.map((list) => renderRow(list))}
        {showEverything && renderRow(everything, true)}
        {shown.length === 0 && !showEverything && <p className="empty-copy" style={{ padding: '18px 22px' }}>No lists match. Add one with the button above.</p>}
      </div>
    </>
  )
}
