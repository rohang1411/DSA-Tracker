import type { LearnedPatterns, LearnedUpdate, LayoutKind } from './structure'

/**
 * What the importer has learned, kept in this browser so later scans start smarter and cheaper:
 *
 *  - `patterns`: company names and filter names (folder/file names that repeat under many companies)
 *    seen in repos whose structure was clear, plus the layout of each repo. Tiny.
 *  - `scans`: the compact file list of the last few repos scanned, with the ETag of the tree request.
 *    Re-scanning an unchanged repo sends `If-None-Match`; GitHub answers 304, which does not count
 *    against the API rate limit, and the cached list is reused.
 *  - `dates`: upstream "last updated" per file blob, so refreshing never asks for a date twice.
 *
 * Everything here is a cache: deleting it only makes the next scan slower.
 */

const patternsKey = 'dsa-tracker:v2:patterns'
const scansKey = 'dsa-tracker:v2:scans'

type Patterns = {
  companies: string[]
  filters: string[]
  layouts: Record<string, { kind: LayoutKind; at: string }>
}

export type CachedScan = {
  etag?: string
  ref: string
  pushedAt?: string
  /** [path, size, blob sha] */
  files: [string, number, string][]
  truncated: boolean
  at: string
}

type Scans = { entries: Record<string, CachedScan>; dates: Record<string, string> }

const MAX_COMPANIES = 3000
const MAX_FILTERS = 300
const MAX_LAYOUTS = 40
const MAX_SCANS = 4
const MAX_DATES = 3000
/** Do not cache a repo listing larger than this many characters; huge repos are rescanned. */
const MAX_SCAN_CHARS = 350_000

const storage = () => (typeof window === 'undefined' ? undefined : window.localStorage)

const read = <T>(key: string, fallback: T): T => {
  try {
    const raw = storage()?.getItem(key)
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback
  } catch {
    return fallback
  }
}

const write = (key: string, value: unknown) => {
  try {
    storage()?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full: the cache is optional, never fail an import because of it.
  }
}

const emptyPatterns = (): Patterns => ({ companies: [], filters: [], layouts: {} })

export const loadLearned = (): LearnedPatterns => {
  const patterns = read(patternsKey, emptyPatterns())
  return { companies: new Set(patterns.companies), filters: new Set(patterns.filters) }
}

const addCapped = (existing: string[], incoming: string[], cap: number) => {
  const seen = new Set(existing)
  const merged = [...existing]
  incoming.forEach((value) => {
    if (!seen.has(value)) {
      seen.add(value)
      merged.push(value)
    }
  })
  // Newest learning is at the end; drop the oldest when over the cap.
  return merged.slice(-cap)
}

/** Folds what one scan learned into the stored patterns. Cheap enough to call after every scan. */
export const rememberPatterns = (repoKey: string, update: LearnedUpdate) => {
  const patterns = read(patternsKey, emptyPatterns())
  patterns.companies = addCapped(patterns.companies, update.companies, MAX_COMPANIES)
  patterns.filters = addCapped(patterns.filters, update.filters, MAX_FILTERS)
  patterns.layouts[repoKey] = { kind: update.layout, at: new Date().toISOString() }
  const keys = Object.keys(patterns.layouts)
  if (keys.length > MAX_LAYOUTS) {
    keys
      .sort((a, b) => patterns.layouts[a].at.localeCompare(patterns.layouts[b].at))
      .slice(0, keys.length - MAX_LAYOUTS)
      .forEach((key) => delete patterns.layouts[key])
  }
  write(patternsKey, patterns)
}

export const rememberedLayout = (repoKey: string) => read(patternsKey, emptyPatterns()).layouts[repoKey]

const emptyScans = (): Scans => ({ entries: {}, dates: {} })

export const getCachedScan = (repoKey: string): CachedScan | undefined => read(scansKey, emptyScans()).entries[repoKey]

export const putCachedScan = (repoKey: string, scan: CachedScan) => {
  if (JSON.stringify(scan.files).length > MAX_SCAN_CHARS) return
  const scans = read(scansKey, emptyScans())
  scans.entries[repoKey] = scan
  const keys = Object.keys(scans.entries)
  if (keys.length > MAX_SCANS) {
    keys
      .sort((a, b) => scans.entries[a].at.localeCompare(scans.entries[b].at))
      .slice(0, keys.length - MAX_SCANS)
      .forEach((key) => delete scans.entries[key])
  }
  write(scansKey, scans)
}

export const getCachedDate = (blobSha: string | undefined) => (blobSha ? read(scansKey, emptyScans()).dates[blobSha] : undefined)

export const putCachedDates = (entries: Record<string, string>) => {
  if (!Object.keys(entries).length) return
  const scans = read(scansKey, emptyScans())
  scans.dates = { ...scans.dates, ...entries }
  const keys = Object.keys(scans.dates)
  if (keys.length > MAX_DATES) keys.slice(0, keys.length - MAX_DATES).forEach((key) => delete scans.dates[key])
  write(scansKey, scans)
}

export const clearPatternCache = () => {
  storage()?.removeItem(patternsKey)
  storage()?.removeItem(scansKey)
}
