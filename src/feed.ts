/**
 * Reader for the interview feed (reported follow-ups and variations of a question).
 *
 * Pure: no network, no React. The feed is produced elsewhere (see the feed plan, section 4.3) and only read here.
 * Everything is defensive: a malformed shard is treated as "no data", and every view function returns `null`
 * when there is nothing worth showing, so the UI can render nothing without special cases.
 */

export type FeedReport = {
  url: string
  domain: string
  askedAt?: string
  company?: string
  round?: string
}

export type FeedVariation = {
  id: string
  statement: string
  relation: 'same' | 'variation'
  deltaTags: string[]
  deltaText?: string
  reports: FeedReport[]
}

export type FeedQuestion = {
  appId: string
  title: string
  counts: { w30: number; w90: number; y1: number; all: number }
  independentSources: number
  lastAskedAt?: string
  confidence: 'high' | 'medium' | 'low'
  variations: FeedVariation[]
}

/** Parsed feed, keyed by the app's question id (the LeetCode slug). */
export type FeedIndex = ReadonlyMap<string, FeedQuestion>

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)

/** Only plain web links are ever rendered as links. */
const safeUrl = (value: unknown) => {
  const url = text(value, 600)
  return /^https?:\/\//i.test(url) ? url : ''
}

const parseReport = (raw: unknown): FeedReport | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  const url = safeUrl(item.url)
  if (!url) return null
  const domain = text(item.domain, 80) || (() => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } })()
  const report: FeedReport = { url, domain }
  const askedAt = text(item.askedAt, 32)
  const company = text(item.company, 60)
  const round = text(item.round, 32)
  if (askedAt) report.askedAt = askedAt
  if (company) report.company = company.toLowerCase()
  if (round) report.round = round.toLowerCase()
  return report
}

const parseVariation = (raw: unknown): FeedVariation | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  const id = text(item.id, 80)
  const statement = text(item.statement, 400)
  if (!id || !statement) return null
  const relation = item.relation === 'same' ? 'same' : item.relation === 'variation' ? 'variation' : null
  if (!relation) return null
  const reports = (Array.isArray(item.reports) ? item.reports : []).map(parseReport).filter((report): report is FeedReport => report !== null)
  const deltaTags = (Array.isArray(item.deltaTags) ? item.deltaTags : []).map((tag) => text(tag, 40)).filter(Boolean).slice(0, 8)
  const variation: FeedVariation = { id, statement, relation, deltaTags, reports }
  const deltaText = text(item.deltaText, 240)
  if (deltaText) variation.deltaText = deltaText
  return variation
}

export const parseFeedQuestion = (raw: unknown): FeedQuestion | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const item = raw as Record<string, unknown>
  const appId = text(item.appId, 120)
  if (!appId) return null
  const variations = (Array.isArray(item.variations) ? item.variations : []).map(parseVariation).filter((v): v is FeedVariation => v !== null)
  const rawCounts = (typeof item.counts === 'object' && item.counts !== null ? item.counts : {}) as Record<string, unknown>
  const confidence = item.confidence === 'high' || item.confidence === 'medium' || item.confidence === 'low' ? item.confidence : 'low'
  const question: FeedQuestion = {
    appId,
    title: text(item.title, 200) || appId,
    counts: { w30: count(rawCounts.w30), w90: count(rawCounts.w90), y1: count(rawCounts.y1), all: count(rawCounts.all) },
    independentSources: count(item.independentSources),
    confidence,
    variations,
  }
  const lastAskedAt = text(item.lastAskedAt, 32)
  if (lastAskedAt) question.lastAskedAt = lastAskedAt
  return question
}

/**
 * A shard is a JSON array of FeedQuestion (or `{ questions: [...] }`). Anything malformed is dropped; a wrong
 * top-level shape yields an empty list, never an error.
 */
export const parseFeedShard = (raw: unknown): FeedQuestion[] => {
  const list = Array.isArray(raw) ? raw : typeof raw === 'object' && raw !== null && Array.isArray((raw as { questions?: unknown }).questions) ? (raw as { questions: unknown[] }).questions : []
  return list.map(parseFeedQuestion).filter((question): question is FeedQuestion => question !== null)
}

/** Builds the lookup. Questions with no variations are left out entirely: they can never produce a view. */
export const buildFeedIndex = (questions: FeedQuestion[]): FeedIndex => {
  const index = new Map<string, FeedQuestion>()
  questions.forEach((question) => {
    if (!question.variations.length) return
    const existing = index.get(question.appId)
    // The same question can come from the all-shard and a company shard; keep the one that knows more.
    if (!existing || reportTotal(question) > reportTotal(existing)) index.set(question.appId, question)
  })
  return index
}

const reportTotal = (question: FeedQuestion) => question.variations.reduce((sum, variation) => sum + variation.reports.length, 0)

export type FollowUpView = {
  /** Reports behind this question, as the pipeline counted them (falls back to the reports we can see). */
  reports: number
  sources: number
  /** Companies with reports, most reports first. */
  companies: { company: string; reports: number }[]
  /** Variations that changed or extended the question, most reported first. */
  followUps: FeedVariation[]
  /** The same problem reworded. */
  rewordings: FeedVariation[]
  /** Follow-ups held back because the pipeline is not confident in them. */
  unconfirmed: number
}

export type FollowUpOptions = {
  /** Narrow to one company (lowercase slug). */
  company?: string
  showUnconfirmed?: boolean
}

const byReports = (a: FeedVariation, b: FeedVariation) => b.reports.length - a.reports.length || a.statement.localeCompare(b.statement)

/**
 * What the drawer shows for a question, or `null` when there is nothing to show. A null view means the section
 * is not rendered at all: no heading, no placeholder.
 */
export const followUpsFor = (feed: FeedIndex | undefined, appId: string, options: FollowUpOptions = {}): FollowUpView | null => {
  const question = feed?.get(appId)
  if (!question) return null

  const companyCounts = new Map<string, number>()
  question.variations.forEach((variation) =>
    variation.reports.forEach((report) => {
      if (report.company) companyCounts.set(report.company, (companyCounts.get(report.company) ?? 0) + 1)
    }),
  )
  const companies = [...companyCounts.entries()].map(([company, reports]) => ({ company, reports })).sort((a, b) => b.reports - a.reports || a.company.localeCompare(b.company))

  const visible = (variation: FeedVariation) =>
    options.company ? variation.reports.some((report) => report.company === options.company) : true
  const narrow = (variation: FeedVariation): FeedVariation =>
    options.company ? { ...variation, reports: variation.reports.filter((report) => report.company === options.company) } : variation

  const matching = question.variations.filter(visible).map(narrow)
  const changed = matching.filter((variation) => variation.relation === 'variation').sort(byReports)
  const rewordings = matching.filter((variation) => variation.relation === 'same').sort(byReports)
  const hold = question.confidence === 'low' && !options.showUnconfirmed

  if (!changed.length && !rewordings.length) return null
  const total = question.counts.all || reportTotal(question)
  return {
    reports: total,
    sources: question.independentSources,
    companies,
    followUps: hold ? [] : changed,
    rewordings,
    unconfirmed: hold ? changed.length : 0,
  }
}

/** Follow-ups (not rewordings) a row badge should count; zero means no badge. */
export const followUpCount = (feed: FeedIndex | undefined, appId: string) => {
  const question = feed?.get(appId)
  if (!question || question.confidence === 'low') return 0
  return question.variations.filter((variation) => variation.relation === 'variation').length
}

const roundLabels: Record<string, string> = {
  oa: 'Online assessment',
  screen: 'Phone screen',
  onsite: 'Onsite',
  'virtual-onsite': 'Virtual onsite',
}

export const roundLabel = (round: string | undefined) => (round && round !== 'unknown' ? roundLabels[round] ?? round : '')

export const companyLabel = (slug: string) =>
  slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-11-14" -> "Nov 14, 2026"; "2026-11" -> "Nov 2026"; "2026" -> "2026"; anything else is dropped. */
export const askedLabel = (value: string | undefined) => {
  const match = value?.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/)
  if (!match) return ''
  const [, year, month, day] = match
  const name = month ? months[Number(month) - 1] : undefined
  if (!name) return year
  return day ? `${name} ${Number(day)}, ${year}` : `${name} ${year}`
}

/** One line of context for a report: "Amazon · Onsite · Nov 2026". */
export const reportContext = (report: FeedReport) =>
  [report.company ? companyLabel(report.company) : '', roundLabel(report.round), askedLabel(report.askedAt)].filter(Boolean).join(' · ')
