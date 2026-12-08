import { type ChangeEvent, useRef, useState } from 'react'
import clsx from 'clsx'
import { FileUp, GitBranch, Loader2, Search } from 'lucide-react'
import { describePath, fetchList, mapLimit, parseGithubUrl, scanRepo } from '../github'
import type { FetchedList, ListCandidate, RepoScan } from '../github'
import { parseImportFile } from '../importers'
import type { ParsedList } from '../importers'
import { normalizeCompany } from '../normalizers'

export type ImportedListPayload = {
  /** Present for GitHub imports. */
  fetched?: FetchedList & { repo: string; path: string }
  /** Present for uploaded files. */
  file?: { name: string; parsed: ParsedList; company?: string; lastModified?: string }
}

type Props = {
  /** Pre-fill and pin the company (used from a company page). */
  company?: string
  onImport: (items: ImportedListPayload[]) => void
}

const MAX_ROWS = 80

export function ImportPanel({ company, onImport }: Props) {
  const [url, setUrl] = useState('')
  const [companyOverride, setCompanyOverride] = useState(company ?? '')
  const [scan, setScan] = useState<RepoScan | null>(null)
  const [filter, setFilter] = useState(company ?? '')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('Paste a GitHub repo, folder or file link, or upload a file.')
  const fileInput = useRef<HTMLInputElement>(null)

  const matches = scan
    ? scan.candidates.filter((candidate) => {
        const needle = filter.trim().toLowerCase()
        return !needle || `${candidate.path} ${candidate.company ?? ''} ${candidate.period ?? ''}`.toLowerCase().includes(needle)
      })
    : []

  // Only what is visible and ticked is imported, so a filter never hides surprise selections.
  const chosen = matches.filter((candidate) => selected.has(candidate.path))

  const doScan = async () => {
    const target = parseGithubUrl(url)
    if (!target) {
      setMessage('That does not look like a GitHub link. Try https://github.com/owner/repo')
      return
    }
    setBusy(true)
    setScan(null)
    setMessage('Scanning repository...')
    try {
      const result = await scanRepo(target)
      setScan(result)
      const recommended = result.candidates.filter((candidate) => candidate.recommended)
      // Small repos / single files: pick everything. Big company-wise repos: let the user choose.
      const preselect = recommended.length <= 12 || target.kind !== 'repo' ? recommended : []
      setSelected(new Set(preselect.map((candidate) => candidate.path)))
      setMessage(
        result.candidates.length
          ? `Found ${result.candidates.length} list file${result.candidates.length === 1 ? '' : 's'}${result.truncated ? ' (repo is huge; the listing is partial)' : ''}. ${
              preselect.length ? '' : 'Type a company name to narrow them down.'
            }`
          : 'No CSV, Markdown, JSON or XLSX files found there.',
      )
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Scan failed.')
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
    if (!scan) return
    const paths = chosen
    if (!paths.length) return
    setBusy(true)
    setMessage(`Downloading ${paths.length} list${paths.length === 1 ? '' : 's'}...`)
    const forced = companyOverride.trim() ? normalizeCompany(companyOverride) : undefined
    const results = await mapLimit(paths, 4, (candidate: ListCandidate) =>
      fetchList(scan.ref, candidate.path, { company: forced, repoPushedAt: scan.repoPushedAt, skipDate: paths.length > 25 }),
    )
    const ok = results.flatMap((result) =>
      result.ok ? [{ fetched: { ...result.value, repo: `${scan.ref.owner}/${scan.ref.repo}`, path: result.value.source.path ?? '' } }] : [],
    )
    const failed = results.filter((result) => !result.ok)
    if (ok.length) onImport(ok)
    setMessage(
      failed.length
        ? `Imported ${ok.length}, ${failed.length} failed: ${(failed[0] as { error: Error }).error.message}`
        : `Imported ${ok.length} list${ok.length === 1 ? '' : 's'}.`,
    )
    if (ok.length) setSelected(new Set())
    setBusy(false)
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      const forced = companyOverride.trim() ? normalizeCompany(companyOverride) : undefined
      const items: ImportedListPayload[] = []
      for (const file of files) {
        const fileCompany = forced ?? describePath(file.name, '').company
        const parsed = await parseImportFile(file, { company: fileCompany })
        items.push({ file: { name: file.name, parsed, company: fileCompany, lastModified: new Date(file.lastModified).toISOString() } })
      }
      onImport(items)
      setMessage(`Imported ${items.length} file${items.length === 1 ? '' : 's'}.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Import failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="import-panel">
      <div className="import-head">
        <div>
          <h2>
            <GitBranch size={18} /> Import a list
          </h2>
          <p className={clsx('import-message', busy && 'busy')}>
            {busy && <Loader2 size={14} className="spin" />} {message}
          </p>
        </div>
      </div>
      <div className="import-row">
        <input
          className="import-url"
          placeholder="https://github.com/owner/repo  (or a folder / file link)"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && !busy && void doScan()}
          aria-label="GitHub URL"
        />
        <input
          className="import-company"
          placeholder="Company (optional)"
          value={companyOverride}
          onChange={(event) => setCompanyOverride(event.target.value)}
          aria-label="Company override"
        />
        <button type="button" disabled={busy || !url.trim()} onClick={() => void doScan()}>
          <Search size={16} />
          Scan
        </button>
        <input ref={fileInput} type="file" multiple accept=".xlsx,.csv,.tsv,.json,.md,.markdown,.txt" hidden onChange={onFile} />
        <button type="button" className="secondary-button" disabled={busy} onClick={() => fileInput.current?.click()}>
          <FileUp size={16} />
          Upload file
        </button>
      </div>

      {scan && scan.candidates.length > 0 && (
        <div className="scan-results">
          <div className="scan-tools">
            <input placeholder="Filter files, e.g. amazon" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter list files" />
            <button
              type="button"
              className="secondary-button"
              onClick={() => setSelected(new Set([...selected, ...matches.map((candidate) => candidate.path)]))}
            >
              Select {matches.length > MAX_ROWS ? `all ${matches.length}` : 'shown'}
            </button>
            <button type="button" className="secondary-button" onClick={() => setSelected(new Set())}>
              Clear
            </button>
            <button type="button" disabled={busy || chosen.length === 0} onClick={() => void doImport()}>
              Import {chosen.length} selected
            </button>
          </div>
          <div className="scan-list">
            {matches.slice(0, MAX_ROWS).map((candidate) => (
              <label key={candidate.path} className="scan-row">
                <input type="checkbox" checked={selected.has(candidate.path)} onChange={() => toggle(candidate.path)} />
                <span>
                  <strong>{candidate.company ?? 'No company detected'}</strong>
                  {candidate.period && <em>{candidate.period}</em>}
                </span>
                <small>{candidate.path}</small>
              </label>
            ))}
            {matches.length > MAX_ROWS && <p className="empty-copy">{matches.length - MAX_ROWS} more match. Narrow the filter to see them.</p>}
            {matches.length === 0 && <p className="empty-copy">No files match that filter.</p>}
          </div>
        </div>
      )}
    </section>
  )
}
