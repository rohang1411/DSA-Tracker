import { getGithubToken } from './storage'
import { isKnownCompany, parseListText, parseXlsx, isXlsxName, slugify } from './importers'
import type { ParsedList } from './importers'
import { normalizeCompany } from './normalizers'
import type { ListSource } from './types'

/**
 * Reads list files straight from public GitHub repos in the browser. `api.github.com` and
 * `raw.githubusercontent.com` both send CORS headers, so this works from localhost and GitHub Pages.
 * Anonymous API use is limited to 60 requests/hour per IP; if a token is saved for sync it is used here too.
 */

export type GithubRef = {
  owner: string
  repo: string
  /** Branch, tag or commit. Empty means "default branch". */
  ref: string
  /** Folder or file path inside the repo, no leading slash. */
  path: string
  kind: 'repo' | 'tree' | 'blob'
}

export const parseGithubUrl = (input: string): GithubRef | null => {
  const text = input.trim().replace(/[#?].*$/, '')
  if (!text) return null

  const raw = text.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i)
  if (raw) return { owner: raw[1], repo: raw[2], ref: raw[3], path: decodeURIComponent(raw[4]), kind: 'blob' }

  const web = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/i)
  if (web) {
    return {
      owner: web[1],
      repo: web[2],
      ref: web[4] ?? '',
      path: decodeURIComponent(web[5] ?? '').replace(/\/$/, ''),
      kind: (web[3]?.toLowerCase() as 'tree' | 'blob' | undefined) ?? 'repo',
    }
  }

  const short = text.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/)
  if (short) return { owner: short[1], repo: short[2], ref: '', path: '', kind: 'repo' }
  return null
}

const apiHeaders = (): HeadersInit => {
  const token = getGithubToken()
  return {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

export class GithubError extends Error {}

export const githubFetch = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, { ...init, headers: { ...apiHeaders(), ...init?.headers } })
  if (response.ok) return response
  if (response.status === 403 || response.status === 429) {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
    const when = reset ? ` Try again after ${new Date(reset).toLocaleTimeString()}, or add a GitHub token in Settings to raise the limit.` : ''
    throw new GithubError(`GitHub rate limit reached.${when}`)
  }
  if (response.status === 404) throw new GithubError('Not found on GitHub. Check the URL (private repos need a token with read access).')
  throw new GithubError(`GitHub request failed (${response.status}).`)
}

const apiJson = async <T>(path: string): Promise<T> =>
  (await githubFetch(`https://api.github.com${path}`)).json() as Promise<T>

// ---------------------------------------------------------------------------------------------
// Scanning a repo for list files
// ---------------------------------------------------------------------------------------------

export type ListCandidate = {
  path: string
  size: number
  company?: string
  period?: string
  /** Display name without extension or ordering prefix. */
  label: string
  /** Pre-checked in the picker. */
  recommended: boolean
}

export type RepoScan = {
  ref: GithubRef & { ref: string }
  repoPushedAt?: string
  candidates: ListCandidate[]
  truncated: boolean
  /** True when the repo is laid out as one folder per company. */
  companyLayout: boolean
}

const listExtensions = /\.(csv|tsv|json|md|markdown|xlsx)$/i
const ignoredFile = /^(license|licence|contributing|changelog|code_of_conduct|security|package(-lock)?|tsconfig.*|\.?eslintrc.*|manifest|composer|renovate|dependabot)\b/i
const ignoredDir = /^(\.github|\.git|node_modules|docs?|assets|images?|scripts?|\.vscode|dist|build|src|test|tests)$/i
const genericDir = /^(data|lists?|companies|company|company[-_ ]?wise|questions?|problems?|csv|files?|sheets?|leetcode|dsa|interview|interviews)$/i

const periodLabels: [RegExp, string][] = [
  [/^(all|alltime|all time|everything)$/i, 'All time'],
  [/^(thirty days|30 days|1 month|one month|last month)$/i, 'Last 30 days'],
  [/^(three months|3 months)$/i, 'Last 3 months'],
  [/^(six months|6 months)$/i, 'Last 6 months'],
  [/^(more than six months|older|6\+ months)$/i, 'More than 6 months ago'],
  [/^(one year|1 year|12 months|year)$/i, 'Last year'],
  [/^(two years|2 years)$/i, 'Last 2 years'],
]

export const prettyPeriod = (stem: string) => {
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return periodLabels.find(([pattern]) => pattern.test(cleaned))?.[1] ?? cleaned
}

/** "5. All" -> "All"; "amazon_alltime" -> stem tokens. */
const stripOrder = (name: string) => name.replace(/^\d+\s*[.)_-]\s*/, '').trim()

export const describePath = (path: string, repoName: string) => {
  const segments = path.split('/')
  const file = segments.at(-1) ?? path
  const stem = stripOrder(file.replace(/\.[^.]+$/, ''))
  const dirs = segments.slice(0, -1).filter((dir) => !ignoredDir.test(dir))
  const parent = dirs.at(-1)

  let company: string | undefined
  let period: string | undefined
  if (parent && !genericDir.test(parent) && !/^\d+$/.test(parent)) {
    company = normalizeCompany(parent)
    // "Amazon/Amazon.csv" has no separate period.
    period = slugify(stem) === slugify(parent) || /^readme$/i.test(stem) ? undefined : prettyPeriod(stem)
  } else {
    // "amazon_alltime.csv", "Amazon.csv", "google-30-days.csv". Only trust the file name when it
    // starts with a company we recognise; "NeetCode 150.csv" is a list, not a company.
    const tokens = stem.split(/[_\s-]+/).filter(Boolean)
    const two = tokens.slice(0, 2).join(' ')
    const take = isKnownCompany(two) ? 2 : isKnownCompany(tokens[0] ?? '') ? 1 : 0
    if (take) {
      company = normalizeCompany(tokens.slice(0, take).join(' '))
      const rest = tokens.slice(take).join(' ')
      period = rest && !/^(list|lists|questions?|problems?|sheet|leetcode)$/i.test(rest) ? prettyPeriod(rest) : undefined
    }
  }

  // Single-list repos (README.md) take their company from a folder or from the repo name.
  if (/^readme$/i.test(stem)) {
    period = undefined
    const fromFolder = parent && !genericDir.test(parent) ? normalizeCompany(parent) : undefined
    const fromRepo = repoName.split(/[-_.\s]+/).find((token) => token && isKnownCompany(token))
    company = fromFolder ?? (fromRepo ? normalizeCompany(fromRepo) : undefined)
  }

  return { company, period, label: period ? `${company ?? ''} · ${period}`.replace(/^ · /, '') : (company ?? stem) }
}

export const scanRepo = async (target: GithubRef): Promise<RepoScan> => {
  const meta = await apiJson<{ default_branch: string; pushed_at?: string }>(`/repos/${target.owner}/${target.repo}`)
  const ref = target.ref || meta.default_branch
  const tree = await apiJson<{ tree: { path: string; type: string; size?: number }[]; truncated?: boolean }>(
    `/repos/${target.owner}/${target.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
  )

  const prefix = target.kind === 'tree' && target.path ? `${target.path}/` : ''
  const files = tree.tree.filter((entry) => {
    if (entry.type !== 'blob') return false
    if (target.kind === 'blob') return entry.path === target.path
    if (prefix && !entry.path.startsWith(prefix)) return false
    const segments = entry.path.split('/')
    if (segments.slice(0, -1).some((dir) => ignoredDir.test(dir))) return false
    const name = segments.at(-1) ?? ''
    return listExtensions.test(name) && !ignoredFile.test(name)
  })

  const described = files.map((entry) => ({ entry, ...describePath(entry.path, target.repo) }))
  const companies = new Set(described.map((item) => item.company).filter(Boolean))
  const hasData = described.some((item) => !/^readme\./i.test(item.entry.path.split('/').at(-1) ?? ''))

  const candidates: ListCandidate[] = described
    .map((item) => ({
      path: item.entry.path,
      size: item.entry.size ?? 0,
      company: item.company,
      period: item.period,
      label: item.label,
      // READMEs are usually prose; only pre-select them when nothing else is there.
      recommended: !/^readme\./i.test(item.entry.path.split('/').at(-1) ?? '') || !hasData,
    }))
    .sort((a, b) => (a.company ?? '').localeCompare(b.company ?? '') || a.path.localeCompare(b.path, undefined, { numeric: true }))

  return {
    ref: { ...target, ref },
    repoPushedAt: meta.pushed_at,
    candidates,
    truncated: Boolean(tree.truncated),
    companyLayout: companies.size > 2,
  }
}

// ---------------------------------------------------------------------------------------------
// Fetching one list
// ---------------------------------------------------------------------------------------------

const rawUrl = (ref: GithubRef, path: string) =>
  `https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${encodeURIComponent(ref.ref)}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`

/** Date of the last commit that touched the file; falls back to the repo's last push. */
export const fileUpdatedAt = async (ref: GithubRef, path: string, fallback?: string) => {
  try {
    const commits = await apiJson<{ commit: { committer?: { date?: string }; author?: { date?: string } } }[]>(
      `/repos/${ref.owner}/${ref.repo}/commits?sha=${encodeURIComponent(ref.ref)}&path=${encodeURIComponent(path)}&per_page=1`,
    )
    const commit = commits[0]?.commit
    return commit?.committer?.date ?? commit?.author?.date ?? fallback
  } catch {
    return fallback
  }
}

export type FetchedList = {
  parsed: ParsedList
  source: ListSource
  sourceUpdatedAt?: string
  company?: string
  period?: string
  label: string
}

export const fetchList = async (
  ref: GithubRef & { ref: string },
  path: string,
  options: { company?: string; period?: string; repoPushedAt?: string; skipDate?: boolean } = {},
): Promise<FetchedList> => {
  const response = await fetch(rawUrl(ref, path))
  if (!response.ok) throw new GithubError(`Could not download ${path} (${response.status}).`)

  const described = describePath(path, ref.repo)
  const company = options.company ?? described.company
  const parsed = isXlsxName(path)
    ? parseXlsx(await response.arrayBuffer(), { company })
    : parseListText(await response.text(), path, { company })

  return {
    parsed,
    company,
    period: options.period ?? described.period,
    label: described.label,
    sourceUpdatedAt: options.skipDate ? options.repoPushedAt : await fileUpdatedAt(ref, path, options.repoPushedAt),
    source: {
      kind: 'github',
      url: `https://github.com/${ref.owner}/${ref.repo}/blob/${ref.ref}/${path}`,
      repo: `${ref.owner}/${ref.repo}`,
      ref: ref.ref,
      path,
    },
  }
}

/** Stable list id so importing the same file twice updates the list instead of duplicating it. */
export const githubListId = (repo: string, path: string) => slugify(`${repo}-${path.replace(/\.[^.]+$/, '')}`)

/** Runs `worker` over `items` with a small concurrency cap, collecting successes and failures. */
export const mapLimit = async <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => {
  const results: ({ ok: true; value: R } | { ok: false; error: Error; item: T })[] = new Array(items.length)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++
        try {
          results[index] = { ok: true, value: await worker(items[index]) }
        } catch (error) {
          results[index] = { ok: false, error: error instanceof Error ? error : new Error(String(error)), item: items[index] }
        }
      }
    }),
  )
  return results
}
