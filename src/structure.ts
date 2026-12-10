import { knownCompanies, normalizeCompany } from './normalizers'
import type { WindowInfo } from './types'

/**
 * Structure detection for list repos. Pure and synchronous, so it is cheap to run on every scan and easy
 * to test. Given the file paths of a repo (one `git/trees` response) it works out, for every list file,
 * which company it belongs to and which time window it covers, whatever the layout:
 *
 *   Amazon/thirty-days/questions.csv     company folder -> period sub-folder          (shape A)
 *   Amazon/3months.csv                   company folder -> period in the file name    (shape B)
 *   30-days/amazon.csv                   period folder  -> company in the file name   (shape C)
 *   amazon_6months.csv, google-alltime   company and period in one file name          (shape D)
 *   Amazon/Amazon.csv, Amazon/Easy.csv   company folder -> one or more plain lists    (shape E)
 *   amazon.csv, google.csv               one file per company                         (shape F)
 *
 * Period names are understood semantically ("thirtydays", "30 days", "1 month", "last30days" all mean the
 * same thing), and names the vocabulary does not know but that repeat under several company folders are
 * treated as filters too. What was learned can be fed back in (`LearnedPatterns`) so later scans of other
 * repos recognise the same company and filter names from the first file.
 */

// ---------------------------------------------------------------------------------------------
// Time-window vocabulary
// ---------------------------------------------------------------------------------------------

export type PeriodInfo = WindowInfo

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90,
}

const UNIT_DAYS: Record<string, 'd' | 'w' | 'm' | 'y'> = {
  d: 'd', day: 'd', days: 'd',
  w: 'w', wk: 'w', wks: 'w', week: 'w', weeks: 'w',
  m: 'm', mo: 'm', mos: 'm', mon: 'm', month: 'm', months: 'm',
  y: 'y', yr: 'y', yrs: 'y', year: 'y', years: 'y',
}
/** Units that may stand alone ("year", "monthly") and mean "1 of them". */
const BARE_UNITS: Record<string, 'd' | 'w' | 'm' | 'y'> = {
  day: 'd', week: 'w', month: 'm', year: 'y', daily: 'd', weekly: 'w', monthly: 'm', yearly: 'y', annual: 'y', annually: 'y',
}
const FILLER = new Set([
  'last', 'past', 'previous', 'prev', 'recent', 'within', 'in', 'the', 'of', 'from', 'since', 'ago', 'questions', 'question',
  'problems', 'problem', 'list', 'lists', 'only', 'data', 'leetcode', 'lc', 'csv', 'sheet', 'sheets', 'top', 'interview', 'time',
  'times', 'asked', 'for',
])
const MODIFIERS = new Set(['more', 'than', 'over', 'older', 'beyond', 'above', 'plus', '+', 'gt'])
const ALL_WORDS = new Set(['all', 'overall', 'everything', 'total', 'lifetime', 'full', 'complete', 'ever', 'alltime'])

const VOCAB = new Set([
  ...Object.keys(NUMBER_WORDS),
  ...Object.keys(UNIT_DAYS),
  ...Object.keys(BARE_UNITS),
  ...FILLER,
  ...MODIFIERS,
  ...ALL_WORDS,
])
const VOCAB_BY_LENGTH = [...VOCAB].filter((word) => /^[a-z]+$/.test(word)).sort((a, b) => b.length - a.length)

/** Splits "thirtydays" or "morethan" into known words; null when the token is not made of known words. */
const segment = (token: string, memo = new Map<string, string[] | null>()): string[] | null => {
  if (!token) return []
  if (memo.has(token)) return memo.get(token) ?? null
  let found: string[] | null = null
  for (const word of VOCAB_BY_LENGTH) {
    if (!token.startsWith(word)) continue
    const rest = segment(token.slice(word.length), memo)
    if (rest) {
      found = [word, ...rest]
      break
    }
  }
  memo.set(token, found)
  return found
}

const tokenize = (text: string) => {
  const raw = text.toLowerCase().match(/[a-z]+|\d+|\+/g) ?? []
  return raw.flatMap((token) => (/^[a-z]+$/.test(token) && !VOCAB.has(token) ? (segment(token) ?? [token]) : [token]))
}

const toNumber = (token: string) => (/^\d+$/.test(token) ? Number.parseInt(token, 10) : NUMBER_WORDS[token])

const ALL_PERIOD: PeriodInfo = { key: 'all', label: 'All time', rank: 1e9 }

const buildPeriod = (count: number, unit: 'd' | 'w' | 'm' | 'y', older: boolean): PeriodInfo | null => {
  if (!Number.isFinite(count) || count <= 0 || count > 3650) return null
  let months: number | undefined = unit === 'y' ? count * 12 : unit === 'm' ? count : undefined
  let days = unit === 'w' ? count * 7 : unit === 'd' ? count : undefined
  if (days !== undefined && (days === 30 || (days >= 60 && days % 30 === 0))) {
    months = days / 30
    days = undefined
  }
  if (days === 365) {
    months = 12
    days = undefined
  }

  let key: string
  let label: string
  let rank: number
  if (months !== undefined) {
    if (months % 12 === 0) {
      const years = months / 12
      key = `${years}y`
      label = older ? `More than ${years} year${years === 1 ? '' : 's'} ago` : years === 1 ? 'Last year' : `Last ${years} years`
      rank = years * 365
    } else if (months === 1) {
      key = '30d'
      label = older ? 'More than 30 days ago' : 'Last 30 days'
      rank = 30
    } else {
      key = `${months}m`
      label = older ? `More than ${months} months ago` : `Last ${months} months`
      rank = months * 30
    }
  } else {
    const total = days ?? count
    const weeks = unit === 'w' ? count : undefined
    key = `${total}d`
    label = weeks ? `Last ${weeks} week${weeks === 1 ? '' : 's'}` : `Last ${total} day${total === 1 ? '' : 's'}`
    if (older) label = label.replace('Last', 'More than') + ' ago'
    rank = total
  }
  return older ? { key: `gt-${key}`, label, rank: rank + 1e6 } : { key, label, rank }
}

const parseTokens = (tokens: string[]): PeriodInfo | null => {
  const hasOlder = tokens.includes('older')
  let older = false
  const rest: string[] = []
  for (const token of tokens) {
    if (FILLER.has(token) && !ALL_WORDS.has(token)) continue
    if (MODIFIERS.has(token)) {
      older = true
      continue
    }
    rest.push(token)
  }
  if (!rest.length) return older && hasOlder ? { key: 'older', label: 'Older', rank: 1e8 } : null
  if (rest.length === 1 && ALL_WORDS.has(rest[0])) return older ? null : ALL_PERIOD
  if (rest.length === 1 && BARE_UNITS[rest[0]]) return buildPeriod(1, BARE_UNITS[rest[0]], older)
  if (rest.length === 2) {
    const count = toNumber(rest[0])
    const unit = UNIT_DAYS[rest[1]]
    if (count && unit) return buildPeriod(count, unit, older)
  }
  return null
}

/** "5. All", "1. Thirty Days", "3months", "last_30_days", "More than six months" -> a period, else null. */
export const parsePeriod = (text: string): PeriodInfo | null => {
  const base = text.replace(/\.(csv|tsv|json|md|markdown|xlsx)$/i, '').trim()
  if (!base) return null
  const tokens = tokenize(base.replace(/^\s*\d+\s*[.)]\s*/, ''))
  const direct = parseTokens(tokens)
  if (direct) return direct
  // "01_30days", "2-all": a leading ordering number in front of the real name.
  if (/^\d+$/.test(tokens[0] ?? '') && tokens.length > 1) return parseTokens(tokens.slice(1))
  return null
}

/**
 * A filter option for any label or name: known time windows resolve to their canonical key, anything else
 * ("Easy", "Premium") becomes a custom filter keyed by its letters, so the same text always gives the same key.
 */
export const windowFromName = (text: string): WindowInfo | null => {
  const known = parsePeriod(text)
  if (known) return known
  const label = text.replace(/\.[^.]+$/, '').replace(/^\d+\s*[.)_-]\s*/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '')
  return key ? { key: `f-${key}`, label, rank: 5e8 } : null
}

/** Readable label for a file or folder name: known windows are canonical, anything else is tidied. */
export const prettyPeriod = (stem: string) => {
  const known = parsePeriod(stem)
  if (known) return known.label
  return stem
    .replace(/\.[^.]+$/, '')
    .replace(/^\d+\s*[.)_-]\s*/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------------------------------
// Path vocabulary
// ---------------------------------------------------------------------------------------------

export const listExtensions = /\.(csv|tsv|json|md|markdown|xlsx)$/i
export const ignoredFile = /^(license|licence|contributing|changelog|code_of_conduct|security|package(-lock)?|tsconfig.*|\.?eslintrc.*|manifest|composer|renovate|dependabot)\b/i
export const ignoredDir = /^(\.github|\.git|node_modules|docs?|assets|images?|scripts?|\.vscode|dist|build|src|test|tests)$/i
/** Folders that only wrap the real structure ("data/", "companies/", "A-C/"), never a company or a window. */
const genericDir = new RegExp(
  '^(data|datasets?|lists?|companies|company|company[-_ ]?wise|companywise|questions?|problems?|csv|files?|sheets?|leetcode|lc|dsa|interviews?|resources?|[a-z0-9]|[a-z][-–][a-z]|[a-z] to [a-z]|0-9|#)$',
  'i',
)
const genericStem = /^(readme|index|list|lists|questions?|problems?|data|sheet|leetcode|all[-_ ]?questions|questions[-_ ]?list)$/i
const companyNoise = /\b(leetcode|questions?|problems?|lists?|interview|sheet|dsa|coding|prep|wise|asked|frequently|tagged|premium)\b/gi

export const stripOrder = (name: string) => name.replace(/^\d+\s*[.)_-]\s*(?=\D)/, '').trim()
/** File name without extension and ordering prefix ("5. All.csv" -> "All"), keeping names like "3-months". */
const stemOf = (fileName: string) => {
  const base = fileName.replace(/\.[^.]+$/, '')
  return parsePeriod(base) ? base : stripOrder(base)
}
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '')

export const isListPath = (path: string) => {
  const segments = path.split('/')
  if (segments.slice(0, -1).some((dir) => ignoredDir.test(dir))) return false
  const name = segments.at(-1) ?? ''
  return listExtensions.test(name) && !ignoredFile.test(name)
}

/** Learned vocabulary carried between scans (see `patternCache.ts`). */
export type LearnedPatterns = {
  /** Lower-cased company names confirmed by earlier scans. */
  companies: ReadonlySet<string>
  /** Slugs of folder/file names that act as filters ("recent", "older"), learned from repeated structure. */
  filters: ReadonlySet<string>
}

export const noLearning: LearnedPatterns = { companies: new Set(), filters: new Set() }

const cleanCompany = (value: string) => {
  const base = stemOf(value)
  const stripped = base.replace(companyNoise, ' ').replace(/[\s_-]+/g, ' ').trim()
  return normalizeCompany(stripped || base)
}

type Context = { learned: LearnedPatterns; variants: ReadonlySet<string>; repoName: string }

const isKnown = (name: string, ctx: Context) => {
  const normal = normalizeCompany(name).toLowerCase()
  return knownCompanies.has(normal) || ctx.learned.companies.has(normal)
}

const periodOfName = (name: string, ctx: Context): PeriodInfo | null => {
  const parsed = parsePeriod(name)
  if (parsed) return parsed
  const key = slug(stemOf(name))
  if (key && (ctx.variants.has(key) || ctx.learned.filters.has(key))) {
    return { key: `f-${key}`, label: prettyPeriod(name), rank: 5e8 }
  }
  return null
}

/** Splits "Goldman Sachs 6 months", "amazon_alltime", "30days-google" into company text and period. */
const splitStem = (stem: string, ctx: Context): { company: string; period: PeriodInfo } | null => {
  const parts = [...stem.matchAll(/[A-Za-z]+|\d+|\+/g)]
  // Suffix windows, longest first, then prefix windows.
  for (let take = Math.min(4, parts.length - 1); take >= 1; take -= 1) {
    const start = parts[parts.length - take]
    const period = periodOfName(stem.slice(start.index), ctx)
    const company = stem.slice(0, start.index).replace(/[\s_.-]+$/, '')
    if (period && company) return { company, period }
  }
  for (let take = Math.min(4, parts.length - 1); take >= 1; take -= 1) {
    const end = parts[take - 1]
    const period = periodOfName(stem.slice(0, (end.index ?? 0) + end[0].length), ctx)
    const company = stem.slice((end.index ?? 0) + end[0].length).replace(/^[\s_.-]+/, '')
    if (period && company) return { company, period }
  }
  // No separators at all: "googlealltime", "meta3months".
  const last = parts.at(-1)
  if (last && /^[A-Za-z]+$/.test(last[0]) && last[0].length >= 7) {
    for (let cut = 3; cut <= last[0].length - 5; cut += 1) {
      const period = parsePeriod(last[0].slice(cut))
      if (period) return { company: stem.slice(0, (last.index ?? 0) + cut), period }
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Per-file analysis
// ---------------------------------------------------------------------------------------------

export type Shape = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'R' | 'N'

type Draft = {
  path: string
  size: number
  stem: string
  shape: Shape
  company?: string
  /** How trustworthy the company guess is before the repo-wide pass. */
  companyFrom?: 'folder' | 'known' | 'pattern' | 'plain' | 'repo'
  period?: PeriodInfo
  group: string
}

const analyzeFile = (path: string, size: number, ctx: Context): Draft => {
  const segments = path.split('/')
  const fileName = segments.at(-1) ?? path
  const stem = stemOf(fileName)
  const meaningful = segments.slice(0, -1).filter((dir) => !genericDir.test(dir) && !ignoredDir.test(dir))
  const last = meaningful.at(-1)
  const group = segments.slice(0, -1).join('/')
  const base = { path, size, stem, group }

  if (/^readme$/i.test(stem)) {
    const fromRepo = ctx.repoName.split(/[-_.\s]+/).find((token) => token && isKnown(token, ctx))
    return {
      ...base,
      shape: 'R',
      company: last ? cleanCompany(last) : fromRepo ? normalizeCompany(fromRepo) : undefined,
      companyFrom: last ? 'folder' : fromRepo ? 'repo' : undefined,
    }
  }

  const lastPeriod = last ? periodOfName(last, ctx) : null
  if (last && lastPeriod) {
    const companyDir = meaningful.slice(0, -1).filter((dir) => !periodOfName(dir, ctx)).at(-1)
    if (companyDir) return { ...base, shape: 'A', company: cleanCompany(companyDir), companyFrom: 'folder', period: lastPeriod }
    // Period folder holding one file per company: the file name is the company.
    const split = splitStem(stem, ctx)
    const name = split?.company ?? (genericStem.test(stem) ? undefined : stem)
    return { ...base, shape: 'C', company: name ? cleanCompany(name) : undefined, companyFrom: name ? 'folder' : undefined, period: lastPeriod }
  }

  const stemPeriod = periodOfName(stem, ctx)
  if (stemPeriod) {
    return last
      ? { ...base, shape: 'B', company: cleanCompany(last), companyFrom: 'folder', period: stemPeriod }
      : { ...base, shape: 'N', period: stemPeriod }
  }

  const split = splitStem(stem, ctx)
  if (split) {
    if (last) {
      // "Amazon/amazon_30days.csv": the folder is the company, the file name only adds the window.
      return { ...base, shape: 'B', company: cleanCompany(last), companyFrom: 'folder', period: split.period }
    }
    const company = cleanCompany(split.company)
    return { ...base, shape: 'D', company, companyFrom: isKnown(company, ctx) ? 'known' : 'pattern', period: split.period }
  }

  if (last) {
    const same = slug(cleanCompany(last)) === slug(cleanCompany(stem)) || genericStem.test(stem)
    const period: PeriodInfo | undefined = same ? undefined : { key: `f-${slug(stem)}`, label: prettyPeriod(fileName), rank: 5e8 }
    return { ...base, shape: 'E', company: cleanCompany(last), companyFrom: 'folder', period }
  }

  if (genericStem.test(stem)) return { ...base, shape: 'N' }
  const company = cleanCompany(stem)
  return { ...base, shape: 'F', company, companyFrom: isKnown(company, ctx) ? 'known' : 'plain' }
}

// ---------------------------------------------------------------------------------------------
// Whole-repo detection
// ---------------------------------------------------------------------------------------------

export type LayoutKind =
  | 'company-period-folders'
  | 'company-period-files'
  | 'period-folders'
  | 'flat-company-period'
  | 'company-folders'
  | 'company-files'
  | 'single'
  | 'unstructured'

export type Layout = {
  kind: LayoutKind
  title: string
  detail: string
  /** True when several layouts are mixed in one repo. */
  mixed: boolean
}

const layoutText: Record<LayoutKind, { title: string; detail: string }> = {
  'company-period-folders': { title: 'Company folders with time-window sub-folders', detail: 'Folders became companies and sub-folders became time filters.' },
  'company-period-files': { title: 'Company folders with time-window files', detail: 'Folders became companies and file names became time filters.' },
  'period-folders': { title: 'Time-window folders with one file per company', detail: 'Folders became time filters and file names became companies.' },
  'flat-company-period': { title: 'Flat files named company + time window', detail: 'File names were split into a company and a time filter.' },
  'company-folders': { title: 'One folder per company', detail: 'Folders became companies.' },
  'company-files': { title: 'One file per company', detail: 'File names became companies.' },
  single: { title: 'A single list', detail: 'One list file.' },
  unstructured: { title: 'No company structure found', detail: 'Pick files by hand and set a company if you want one.' },
}

export type Assignment = {
  path: string
  size: number
  company?: string
  period?: string
  periodKey?: string
  periodRank?: number
  /** "Amazon · Last 30 days". */
  label: string
  /** Pre-ticked in the picker. */
  recommended: boolean
  shape: Shape
}

export type LearnedUpdate = { companies: string[]; filters: string[]; layout: LayoutKind }

export type StructureResult = {
  assignments: Assignment[]
  layout: Layout
  companies: string[]
  periods: { key: string; label: string; rank: number; count: number }[]
  learned: LearnedUpdate
}

const layoutOf = (counts: Record<Shape, number>, total: number): { kind: LayoutKind; mixed: boolean } => {
  if (total === 1) return { kind: 'single', mixed: false }
  const order: [Shape, LayoutKind][] = [
    ['A', 'company-period-folders'],
    ['B', 'company-period-files'],
    ['C', 'period-folders'],
    ['D', 'flat-company-period'],
    ['E', 'company-folders'],
    ['F', 'company-files'],
  ]
  const ranked = order.filter(([shape]) => counts[shape] > 0).sort((a, b) => counts[b[0]] - counts[a[0]])
  if (!ranked.length) return { kind: 'unstructured', mixed: false }
  const mixed = ranked.length > 1 && counts[ranked[1][0]] >= Math.max(2, total * 0.15)
  return { kind: ranked[0][1], mixed }
}

/**
 * Names that recur under several different parents ("recent", "older", "easy") are filters, not companies,
 * even when the vocabulary has never seen them.
 */
const findRepeatedFilters = (paths: string[], learned: LearnedPatterns) => {
  const parents = new Map<string, Set<string>>()
  const note = (name: string, parent: string) => {
    const key = slug(stemOf(name))
    if (!key || genericStem.test(name) || parsePeriod(name)) return
    const set = parents.get(key) ?? new Set<string>()
    set.add(parent)
    parents.set(key, set)
  }
  paths.forEach((path) => {
    const segments = path.split('/')
    const dirs = segments.slice(0, -1).filter((dir) => !genericDir.test(dir) && !ignoredDir.test(dir))
    dirs.forEach((dir, index) => {
      if (index > 0) note(dir, dirs.slice(0, index).join('/'))
    })
    if (dirs.length) note(segments.at(-1) ?? '', dirs.join('/'))
  })
  const result = new Set<string>()
  parents.forEach((set, key) => {
    const known = knownCompanies.has(key) || [...knownCompanies].some((company) => slug(company) === key) || learned.companies.has(key)
    if (set.size >= 3 && !known) result.add(key)
  })
  return result
}

const placeholderLabel = (company: string | undefined, period: string | undefined, stem: string) =>
  period ? `${company ?? ''} · ${period}`.replace(/^ · /, '') : (company ?? stem)

export const detectStructure = (
  files: { path: string; size?: number }[],
  options: { repoName?: string; learned?: LearnedPatterns } = {},
): StructureResult => {
  const learned = options.learned ?? noLearning
  const listFiles = files.filter((file) => isListPath(file.path))
  const ctx: Context = {
    learned,
    variants: findRepeatedFilters(
      listFiles.map((file) => file.path),
      learned,
    ),
    repoName: options.repoName ?? '',
  }

  const drafts = listFiles.map((file) => analyzeFile(file.path, file.size ?? 0, ctx))

  // Which uncertain company guesses to trust, judged over the whole repo.
  const flat = drafts.filter((d) => d.shape === 'D')
  const patternDrafts = flat.filter((d) => d.companyFrom === 'pattern')
  const prefixes = new Set(patternDrafts.map((d) => slug(d.company ?? '')))
  const windows = new Set(flat.map((d) => d.period?.key))
  // "<name>_<window>" is a company list when several different names share several different windows,
  // or when most of the repo's names are companies we already know. One-off "blind75_all" is not enough.
  const trustPattern =
    drafts.length === 1 ||
    (prefixes.size >= 3 && windows.size >= 2) ||
    (flat.length >= 3 && flat.filter((d) => d.companyFrom === 'known').length / flat.length >= 0.5)
  const groups = new Map<string, Draft[]>()
  drafts.filter((d) => d.shape === 'F').forEach((d) => groups.set(d.group, [...(groups.get(d.group) ?? []), d]))
  const trustedGroups = new Set<string>()
  groups.forEach((members, group) => {
    const knownShare = members.filter((d) => d.companyFrom === 'known').length / members.length
    if (knownShare >= 0.3) trustedGroups.add(group)
  })

  drafts.forEach((draft) => {
    if (draft.companyFrom === 'pattern' && !trustPattern) {
      draft.company = undefined
      draft.period = undefined
      draft.shape = 'N'
    }
    if (draft.shape === 'F' && draft.companyFrom === 'plain' && !trustedGroups.has(draft.group)) {
      draft.company = undefined
      draft.shape = 'N'
    }
  })

  const counts = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, R: 0, N: 0 } satisfies Record<Shape, number>
  drafts.forEach((draft) => (counts[draft.shape] += 1))
  const hasData = drafts.some((draft) => draft.shape !== 'R')
  const layoutInfo = layoutOf(counts, drafts.length)
  const layout: Layout = { ...layoutInfo, ...layoutText[layoutInfo.kind] }
  if (layout.mixed) layout.detail = `${layout.detail} Other layouts appear too; each file was read on its own merits.`

  const assignments: Assignment[] = drafts
    .map((draft) => ({
      path: draft.path,
      size: draft.size,
      company: draft.company,
      period: draft.period?.label,
      periodKey: draft.period?.key,
      periodRank: draft.period?.rank,
      label: placeholderLabel(draft.company, draft.period?.label, draft.stem),
      // READMEs are usually prose; only pre-select them when nothing else is there.
      recommended: draft.shape !== 'R' || !hasData,
      shape: draft.shape,
    }))
    .sort(
      (a, b) =>
        Number(!a.company) - Number(!b.company) ||
        (a.company ?? '').localeCompare(b.company ?? '') ||
        (a.periodRank ?? 0) - (b.periodRank ?? 0) ||
        a.path.localeCompare(b.path, undefined, { numeric: true }),
    )

  const companies = [...new Set(assignments.map((a) => a.company).filter((name): name is string => Boolean(name)))]
  const periodMap = new Map<string, { key: string; label: string; rank: number; count: number }>()
  assignments.forEach((a) => {
    if (!a.periodKey || !a.period) return
    const current = periodMap.get(a.periodKey)
    if (current) current.count += 1
    else periodMap.set(a.periodKey, { key: a.periodKey, label: a.period, rank: a.periodRank ?? 0, count: 1 })
  })
  const periods = [...periodMap.values()].sort((a, b) => a.rank - b.rank)

  // Only learn from repos whose structure was clear: several companies and a recognisable layout.
  const confident = companies.length >= 3 && ['A', 'B', 'C', 'D', 'E'].some((shape) => counts[shape as Shape] >= 3)
  const learnedCompanies = confident ? companies.map((name) => name.toLowerCase()) : []
  const learnedFilters = confident ? [...ctx.variants] : []

  return {
    assignments,
    layout,
    companies,
    periods,
    learned: { companies: learnedCompanies, filters: learnedFilters, layout: layout.kind },
  }
}

/** Single-path convenience used for uploaded file names and the "Company" fallback. */
export const describePath = (path: string, repoName = '', learned?: LearnedPatterns) => {
  const result = detectStructure([{ path }], { repoName, learned })
  const hit = result.assignments[0]
  return { company: hit?.company, period: hit?.period, periodKey: hit?.periodKey, periodRank: hit?.periodRank, label: hit?.label ?? path }
}
