import { type ChangeEvent, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { FileUp, GitBranch, Loader2, Search } from 'lucide-react'
import { describePath, fetchList, groupFetched, mapLimit, parseGithubUrl, scanRepo } from '../github'
import type { ListCandidate, RepoScan } from '../github'
import { parseImportFile } from '../importers'
import { normalizeCompany } from '../normalizers'
import { groupUploads } from '../tracker'
import type { GroupInput, UploadedFile } from '../tracker'

/** One list to create or update. Several files of one source arrive as one payload with several parts. */
export type ImportedListPayload = { group: GroupInput }

type Props = {
  /** Pre-fill and pin the company (used from a company page). */
  company?: string
  onImport: (items: ImportedListPayload[]) => void
}

const MAX_ROWS = 100
const idleMessage = 'Paste a GitHub repo, folder or file link, or upload a file. The structure is detected for you.'

export function ImportPanel({ company, onImport }: Props) {
  const [url, setUrl] = useState('')
  const [companyOverride, setCompanyOverride] = useState(company ?? '')
  const [scan, setScan] = useState<RepoScan | null>(null)
  const [filter, setFilter] = useState(company ?? '')
  const [period, setPeriod] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [message, setMessage] = useState(idleMessage)
  const fileInput = useRef<HTMLInputElement>(null)

  const matches = useMemo(() => {
    if (!scan) return []
    const needle = filter.trim().toLowerCase()
    return scan.candidates.filter((candidate) => {
      if (period && candidate.periodKey !== period) return false
      return !needle || `${candidate.path} ${candidate.company ?? ''} ${candidate.period ?? ''}`.toLowerCase().includes(needle)
    })
  }, [filter, period, scan])

  // Only what is visible and ticked is imported, so a filter never hides surprise selections.
  const chosen = matches.filter((candidate) => selected.has(candidate.path))

  const say = (text: string, error = false) => {
    setMessage(text)
    setFailed(error)
  }

  const doScan = async () => {
    const target = parseGithubUrl(url)
    if (!target) {
      say('That does not look like a GitHub link. Try https://github.com/owner/repo', true)
      return
    }
    setBusy(true)
    setScan(null)
    setPeriod(null)
    say('Reading the repository tree...')
    try {
      const result = await scanRepo(target)
      setScan(result)
      const recommended = result.candidates.filter((candidate) => candidate.recommended)
      // Small repos / single files: pick everything. Big company-wise repos: let the user choose.
      const preselect = recommended.length <= 12 || target.kind !== 'repo' ? recommended : []
      setSelected(new Set(preselect.map((candidate) => candidate.path)))
      say(
        result.candidates.length
          ? `Found ${result.candidates.length} list file${result.candidates.length === 1 ? '' : 's'}${result.truncated ? ' (the repo is huge, so the listing is partial)' : ''}.${
              preselect.length ? '' : ' Pick a time window or search for a company, then select what you want.'
            }`
          : 'No CSV, Markdown, JSON or XLSX files found there.',
      )
    } catch (error) {
      say(error instanceof Error ? error.message : 'Scan failed.', true)
    } finally {
      setBusy(false)
    }
  }

  const toggle = (path: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  const doImport = async () => {
    if (!scan || !chosen.length) return
    const paths = chosen
    setBusy(true)
    say(`Downloading ${paths.length} list${paths.length === 1 ? '' : 's'}...`)
    const forced = companyOverride.trim() ? normalizeCompany(companyOverride) : undefined
    const results = await mapLimit(paths, 4, (candidate: ListCandidate) =>
      fetchList(scan.ref, candidate.path, {
        company: forced ?? candidate.company,
        period: candidate.period,
        periodKey: candidate.periodKey,
        periodRank: candidate.periodRank,
        label: candidate.label,
        blobSha: candidate.sha,
        knownDate: scan.knownDates[candidate.path],
        repoPushedAt: scan.repoPushedAt,
        // Dates cost one API request per file; past five or so use the repo's last push instead.
        skipDate: paths.length > 5,
      }),
    )
    const fetched = results.flatMap((result) =>
      result.ok ? [{ ...result.value, repo: `${scan.ref.owner}/${scan.ref.repo}`, path: result.value.source.path ?? '' }] : [],
    )
    const bad = results.filter((result) => !result.ok)
    // Files of one company from this repo become ONE list; their time windows become its filters.
    const groups = groupFetched(fetched)
    if (groups.length) onImport(groups.map((group) => ({ group })))
    const windows = new Set(fetched.map((item) => item.window?.key).filter(Boolean)).size
    say(
      bad.length
        ? `Imported ${fetched.length} file${fetched.length === 1 ? '' : 's'}, ${bad.length} failed: ${(bad[0] as { error: Error }).error.message}`
        : `Imported ${fetched.length} file${fetched.length === 1 ? '' : 's'} as ${groups.length} list${groups.length === 1 ? '' : 's'}${windows ? ` with ${windows} time window${windows === 1 ? '' : 's'} to filter by` : ''}.`,
      bad.length > 0,
    )
    if (fetched.length) setSelected(new Set())
    setBusy(false)
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      const forced = companyOverride.trim() ? normalizeCompany(companyOverride) : undefined
      const uploaded: UploadedFile[] = []
      for (const file of files) {
        const fileCompany = forced ?? describePath(file.name, '').company
        const parsed = await parseImportFile(file, { company: fileCompany })
        uploaded.push({ name: file.name, parsed, company: fileCompany, lastModified: new Date(file.lastModified).toISOString() })
      }
      const groups = groupUploads(uploaded)
      onImport(groups.map((group) => ({ group })))
      say(`Imported ${uploaded.length} file${uploaded.length === 1 ? '' : 's'} as ${groups.length} list${groups.length === 1 ? '' : 's'}.`)
    } catch (error) {
      say(error instanceof Error ? error.message : 'Import failed.', true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel import" aria-label="Import a list">
      <div className="section-head">
        <h2>Import lists</h2>
      </div>
      <div className="import-bar">
        <input
          className="field url"
          placeholder="https://github.com/owner/repo  (or a folder or file link)"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && !busy && void doScan()}
          aria-label="GitHub URL"
        />
        <input
          className="field company"
          placeholder="Company (optional)"
          value={companyOverride}
          onChange={(event) => setCompanyOverride(event.target.value)}
          aria-label="Company override"
        />
        <button type="button" className="btn btn-primary" disabled={busy || !url.trim()} onClick={() => void doScan()}>
          {busy ? <Loader2 size={16} className="spin" /> : <GitBranch size={16} />}
          Scan repo
        </button>
        <input ref={fileInput} type="file" multiple accept=".xlsx,.csv,.tsv,.json,.md,.markdown,.txt" hidden onChange={onFile} />
        <button type="button" className="btn" disabled={busy} onClick={() => fileInput.current?.click()}>
          <FileUp size={16} />
          Upload files
        </button>
      </div>
      <p className={clsx('import-status', failed && 'is-error')} role="status">
        {busy && <Loader2 size={14} className="spin" />} {message}
      </p>

      {scan && scan.candidates.length > 0 && (
        <>
          <div className="detected">
            <strong>{scan.layout.title}</strong>
            <p>
              {scan.layout.detail} {scan.companies.length > 0 && `${scan.companies.length} compan${scan.companies.length === 1 ? 'y' : 'ies'} found. `}
              {scan.fromCache && 'Unchanged since your last scan, so no API quota was used.'}
            </p>
            {scan.periods.length > 0 && (
              <div className="chip-row" role="group" aria-label="Filter by time window">
                <span className="label">Time window</span>
                <button type="button" className={clsx('chip', period === null && 'is-on')} onClick={() => setPeriod(null)}>
                  Any
                </button>
                {scan.periods.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    className={clsx('chip', period === item.key && 'is-on')}
                    aria-pressed={period === item.key}
                    onClick={() => setPeriod(period === item.key ? null : item.key)}
                  >
                    {item.label} · {item.count}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="toolbar">
            <div className="search">
              <Search size={16} />
              <input placeholder="Filter by company or file name" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter list files" />
            </div>
            <button type="button" className="btn" onClick={() => setSelected(new Set([...selected, ...matches.map((candidate) => candidate.path)]))}>
              Select {matches.length > MAX_ROWS ? `all ${matches.length}` : `${matches.length} shown`}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setSelected(new Set())}>
              Clear
            </button>
            <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0} onClick={() => void doImport()}>
              Import {chosen.length} selected
            </button>
          </div>

          <div className="scan-list stagger">
            {matches.slice(0, MAX_ROWS).map((candidate) => (
              <label key={candidate.path} className="scan-row">
                <input type="checkbox" className="check" checked={selected.has(candidate.path)} onChange={() => toggle(candidate.path)} />
                <span className="name">
                  <strong>{candidate.company ?? candidate.label}</strong>
                  {candidate.period && <span className="chip">{candidate.period}</span>}
                </span>
                <small title={candidate.path}>{candidate.path}</small>
              </label>
            ))}
            {matches.length > MAX_ROWS && <p className="empty-copy" style={{ padding: '10px 14px' }}>{matches.length - MAX_ROWS} more match. Narrow the filter to see them.</p>}
            {matches.length === 0 && <p className="empty-copy" style={{ padding: '10px 14px' }}>No files match that filter.</p>}
          </div>
        </>
      )}
    </section>
  )
}
