import { strFromU8, unzipSync } from 'fflate'
import { platforms } from './data'
import { knownCompanies, normalizeCompany, normalizeTopic } from './normalizers'
import { parsePeriod } from './structure'
import type { ImportedQuestion, Platform, Question, WindowInfo } from './types'

/**
 * List parsing. Everything here is pure (text/bytes in, questions out) so it can run in the
 * browser and under Node tests. File and network access live in `github.ts` and `App.tsx`.
 */

type CellValue = { value: string; link?: string }

export type ParsedList = {
  questions: ImportedQuestion[]
  /** Original headers of the source table(s), for showing preserved extra columns. */
  columns: string[]
  /** Time windows the source itself spells out (sheet tabs, headings, a "Period" column); questions point at them. */
  windows?: WindowInfo[]
}

export type ParseOptions = {
  /** Company the whole list belongs to; added to every question's companies. */
  company?: string
}

// ---------------------------------------------------------------------------------------------
// Header vocabulary
// ---------------------------------------------------------------------------------------------

const normalizeLoose = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')

export const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const platformLookup = platforms.reduce(
  (lookup, platform) => ({
    ...lookup,
    [normalizeLoose(platform)]: platform,
  }),
  {} as Record<string, Platform>,
)

/** Columns that carry the *author's* working notes. They are kept as extras, never used as the title. */
const noteColumnPattern = /^(notes?|takeaways?|approach|intuition|explanation|solution|status|done|completed|revision|revise|tc|sc|timecomplexity|spacecomplexity|complexity|comments?|remarks?)$/

const headerAliases: Record<string, string> = {
  problem: 'title',
  problems: 'title',
  problemname: 'title',
  problemstatement: 'title',
  problemtitle: 'title',
  question: 'title',
  questions: 'title',
  questionname: 'title',
  questiontitle: 'title',
  title: 'title',
  name: 'title',
  topic: 'tags',
  topics: 'tags',
  tag: 'tags',
  tags: 'tags',
  category: 'tags',
  pattern: 'tags',
  patterns: 'tags',
  company: 'companies',
  companies: 'companies',
  askedin: 'companies',
  askedby: 'companies',
  companytag: 'companies',
  companytags: 'companies',
  difficulty: 'difficulty',
  level: 'difficulty',
  diff: 'difficulty',
  aliases: 'aliases',
  alias: 'aliases',
  id: 'number',
  no: 'number',
  number: 'number',
  qid: 'number',
  questionid: 'number',
  questionno: 'number',
  questionnumber: 'number',
  leetcodeid: 'number',
  freq: 'frequency',
  frequency: 'frequency',
  frequencyscore: 'frequency',
  occurrences: 'frequency',
  timesasked: 'frequency',
  acceptance: 'acceptance',
  acceptancerate: 'acceptance',
  acceptancepercentage: 'acceptance',
  acc: 'acceptance',
}

/** Maps a raw header to a canonical key. Unknown headers come back as their loose form. */
const canonicalHeader = (raw: string) => {
  const loose = normalizeLoose(raw)
  if (headerAliases[loose]) return headerAliases[loose]
  if (platformLookup[loose]) return loose
  if (noteColumnPattern.test(loose)) return loose
  // "Leetcode Question Link", "Practice URL", "Link (LC)" ...
  if (/(link|url|href)/.test(loose)) {
    if (loose.includes('gfg')) return 'geeksforgeeks'
    const platform = platforms.find((item) => loose.includes(normalizeLoose(item)))
    return platform ? normalizeLoose(platform) : 'link'
  }
  if (loose.includes('frequen')) return 'frequency'
  if (loose.includes('accept')) return 'acceptance'
  if (loose.includes('difficult')) return 'difficulty'
  if (loose.includes('compan')) return 'companies'
  if (/(topic|^tags?$)/.test(loose)) return 'tags'
  if (/(question|problem)/.test(loose) && !/(no|number|id)$/.test(loose)) return 'title'
  return loose
}

const knownKeys = new Set([
  'title',
  'link',
  'tags',
  'companies',
  'difficulty',
  'aliases',
  'number',
  'frequency',
  'acceptance',
])

const headerScore = (raw: string) => {
  const key = canonicalHeader(raw)
  if (knownKeys.has(key) && key !== 'number') return 4
  if (platformLookup[key]) return 4
  return 0
}

// ---------------------------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------------------------

export const platformFromUrl = (url: string): Platform | undefined => {
  const lower = url.toLowerCase()
  if (lower.includes('leetcode.com') || lower.includes('leetcode.cn')) return 'LeetCode'
  if (lower.includes('geeksforgeeks.org')) return 'GeeksForGeeks'
  if (lower.includes('interviewbit.com')) return 'InterviewBit'
  if (lower.includes('codechef.com')) return 'CodeChef'
  if (lower.includes('codeforces.com')) return 'Codeforces'
  if (lower.includes('hackerrank.com')) return 'HackerRank'
  if (lower.includes('hackerearth.com')) return 'HackerEarth'
  if (lower.includes('neetcode.io')) return 'NeetCode'
  return undefined
}

/** Canonical form so the same problem reached through different URLs dedupes. */
export const normalizeUrl = (raw: string) => {
  const url = raw.trim().replace(/[).,;]+$/, '')
  const leetcode = url.match(/^https?:\/\/(?:www\.)?leetcode\.com\/problems\/([a-z0-9-]+)/i)
  return leetcode ? `https://leetcode.com/problems/${leetcode[1].toLowerCase()}/` : url
}

const urlsFromText = (value: unknown) =>
  Array.from(String(value ?? '').matchAll(/https?:\/\/[^\s)"'<>\],]+/gi)).map((match) =>
    normalizeUrl(match[0]),
  )

const cleanTitle = (value: unknown) =>
  String(value ?? '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\((?:https?:\/\/)?[^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()

const splitList = (value: unknown) =>
  String(value ?? '')
    .split(/[,;|]|\s\/\s|\s>\s/)
    .map((item) => item.trim())
    .filter(Boolean)

export const normalizeDifficulty = (value: unknown): Question['difficulty'] => {
  const lower = String(value ?? '').trim().toLowerCase().replace(/[^a-z]/g, '')
  if (['easy', 'e', 'beginner', 'basic', 'school'].includes(lower)) return 'Easy'
  if (['medium', 'med', 'm', 'intermediate'].includes(lower)) return 'Medium'
  if (['hard', 'h', 'difficult', 'advanced'].includes(lower)) return 'Hard'
  return 'Unknown'
}

const parseNumber = (value: unknown) => {
  const text = String(value ?? '').trim().replace(/,/g, '').replace(/%$/, '')
  if (!text || !/^-?\d*\.?\d+(e-?\d+)?$/i.test(text)) return undefined
  const number = Number(text)
  return Number.isFinite(number) ? number : undefined
}

const titleFromSlug = (slug: string) =>
  slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

const titleFromUrl = (url: string) => {
  const slug =
    url.match(/leetcode\.[a-z]+\/problems\/([a-z0-9-]+)/i)?.[1] ??
    url.match(/neetcode\.io\/problems\/([a-z0-9-]+)/i)?.[1] ??
    url.match(/geeksforgeeks\.org\/(?:problems\/)?([a-z0-9-]+)/i)?.[1]
  return slug ? titleFromSlug(slug) : ''
}

const cellText = (cell: CellValue | undefined) => cell?.value.trim() ?? ''

// ---------------------------------------------------------------------------------------------
// Tables -> questions
// ---------------------------------------------------------------------------------------------

type Table = { rows: CellValue[][]; section?: string }

const detectHeaderIndex = (rows: CellValue[][]) => {
  let best = { index: -1, score: 0 }
  rows.slice(0, 30).forEach((row, index) => {
    // A header row is mostly short text cells; skip rows that contain URLs.
    if (row.some((cell) => /^https?:\/\//.test(cellText(cell)))) return
    const score = row.reduce((sum, cell) => sum + headerScore(cellText(cell)), 0)
    if (score > best.score) best = { index, score }
  })
  return best.score >= 4 ? best.index : -1
}

type RawRow = Record<string, CellValue>

const tableToRows = (table: Table) => {
  const headerIndex = detectHeaderIndex(table.rows)
  const width = Math.max(...table.rows.map((row) => row.length), 0)
  const headers = Array.from({ length: width }, (_, index) =>
    headerIndex >= 0 ? cellText(table.rows[headerIndex]?.[index]) : '',
  )
  const dataRows = headerIndex >= 0 ? table.rows.slice(headerIndex + 1) : table.rows
  const rows = dataRows
    .filter((row) => row.some((cell) => cellText(cell) || cell?.link))
    .map((row) => {
      const raw: RawRow = {}
      headers.forEach((header, index) => {
        const cell = row[index]
        if (!cell || (!cell.value.trim() && !cell.link)) return
        // Unnamed columns keep a positional name so they still take part in inference.
        raw[header || `column${index + 1}`] = cell
      })
      return raw
    })
  return { headers: headers.filter(Boolean), rows, hasHeader: headerIndex >= 0 }
}

const reservedColumn = /^column\d+$/

const rowToQuestion = (raw: RawRow, section: string | undefined, options: ParseOptions) => {
  const byKey = new Map<string, { header: string; cell: CellValue }[]>()
  Object.entries(raw).forEach(([header, cell]) => {
    const key = canonicalHeader(header)
    byKey.set(key, [...(byKey.get(key) ?? []), { header, cell }])
  })
  const first = (key: string) => byKey.get(key)?.[0]?.cell

  // Links: every URL in the row, mapped to a platform; cell hyperlinks count too.
  const links: Partial<Record<Platform, string>> = {}
  let primaryLink: string | undefined
  Object.entries(raw).forEach(([header, cell]) => {
    const key = canonicalHeader(header)
    if (noteColumnPattern.test(key) && !platformLookup[key]) return
    const urls = [...urlsFromText(cell.link), ...urlsFromText(cell.value)]
    urls.forEach((url) => {
      const platform = platformLookup[key] ?? platformFromUrl(url)
      if (platform) links[platform] ??= url
      else primaryLink ??= url
    })
  })

  // Title: explicit title column, else the best text cell.
  let title = cleanTitle(first('title')?.value)
  if (!title) {
    const candidate = Object.entries(raw)
      .filter(([header, cell]) => {
        const key = canonicalHeader(header)
        if (knownKeys.has(key) || platformLookup[key] || noteColumnPattern.test(key)) return false
        const text = cleanTitle(cell.value)
        return Boolean(text) && !/^[\d.%,\s-]+$/.test(text) && normalizeDifficulty(text) === 'Unknown' && text.length >= 3 && text.length <= 160
      })
      .sort(([, a], [, b]) => cleanTitle(b.value).length - cleanTitle(a.value).length)[0]
    title = candidate ? cleanTitle(candidate[1].value) : ''
  }
  if (!title) {
    const url = Object.values(links)[0] ?? primaryLink
    title = url ? titleFromUrl(url) : ''
  }
  if (!title) return null

  // A hyperlink attached to the title cell is the question link.
  const titleCell = first('title')
  const titleLinks = [...urlsFromText(titleCell?.link), ...urlsFromText(titleCell?.value)]
  titleLinks.forEach((url) => {
    const platform = platformFromUrl(url)
    if (platform) links[platform] ??= url
  })

  const difficultyCell = first('difficulty')?.value
  let difficulty = normalizeDifficulty(difficultyCell)
  if (difficulty === 'Unknown') {
    difficulty = normalizeDifficulty(
      Object.values(raw).find((cell) => normalizeDifficulty(cell.value) !== 'Unknown')?.value,
    )
  }

  const tags = [
    ...splitList(byKey.get('tags')?.map((item) => item.cell.value).join(',')),
    ...(section ? [section] : []),
  ]
    .map(normalizeTopic)
    .filter(Boolean)

  const companies = [
    ...splitList(byKey.get('companies')?.map((item) => item.cell.value).join(',')),
    ...(options.company ? [options.company] : []),
  ]
    .map(normalizeCompany)
    .filter(Boolean)

  const extra: Record<string, string> = {}
  Object.entries(raw).forEach(([header, cell]) => {
    const key = canonicalHeader(header)
    if (['title', 'tags', 'companies', 'difficulty', 'aliases', 'link', 'frequency', 'acceptance'].includes(key)) return
    if (platformLookup[key]) return
    if (reservedColumn.test(header)) return
    const value = cell.value.trim() || cell.link || ''
    if (value) extra[header] = value
  })

  if (primaryLink && !Object.keys(links).length) extra.Link = primaryLink

  return {
    title,
    difficulty,
    tags,
    companies,
    links,
    aliases: splitList(first('aliases')?.value),
    frequency: parseNumber(first('frequency')?.value),
    acceptance: parseNumber(first('acceptance')?.value),
    section,
    extra: Object.keys(extra).length ? extra : undefined,
  } satisfies ImportedQuestion
}

const periodColumn = /^(period|timeperiod|timeframe|timewindow|window|duration|recency|askedin|askedwithin|askedinlast|lastasked|time|when|range|daterange|bucket|lastseen)$/

/**
 * Some sources spell out time windows inside one file: one sheet tab per window, one heading per window, or a
 * "Period" column. Rows then get `windows` and that scaffolding is not also shown as a topic or a column.
 */
export const applyWindowHints = (list: ParsedList): ParsedList => {
  const found = new Map<string, WindowInfo>()
  const questions = list.questions.map((question) => ({ ...question }))
  let columns = list.columns

  // 1. A column whose values are windows ("30 days", "3 months, 6 months").
  const candidates = list.columns.filter((header) => periodColumn.test(normalizeLoose(header)))
  for (const header of candidates) {
    const values = questions.map((question) => question.extra?.[header]).filter((value): value is string => Boolean(value))
    if (!values.length) continue
    const parsedValues = values.map((value) => value.split(/\s*(?:[,;|/&]|\band\b)\s*/i).map((part) => parsePeriod(part)))
    const understood = parsedValues.filter((parts) => parts.every(Boolean)).length
    if (understood / values.length < 0.8) continue
    questions.forEach((question) => {
      const value = question.extra?.[header]
      if (!value) return
      const infos = value.split(/\s*(?:[,;|/&]|\band\b)\s*/i).map((part) => parsePeriod(part)).filter((info): info is WindowInfo => Boolean(info))
      infos.forEach((info) => found.set(info.key, info))
      question.windows = [...new Set([...(question.windows ?? []), ...infos.map((info) => info.key)])]
      const { [header]: _removed, ...rest } = question.extra ?? {}
      void _removed
      question.extra = Object.keys(rest).length ? rest : undefined
    })
    columns = columns.filter((column) => column !== header)
  }

  // 2. Sections (tabs, headings, JSON keys) that are windows. Needs real evidence: two windows, or most rows.
  const sections = new Map<string, WindowInfo>()
  questions.forEach((question) => {
    if (!question.section || sections.has(question.section)) return
    const info = parsePeriod(question.section)
    if (info) sections.set(question.section, info)
  })
  const sectioned = questions.filter((question) => question.section)
  const inWindowSection = sectioned.filter((question) => sections.has(question.section ?? '')).length
  if (sections.size && (sections.size >= 2 || inWindowSection / Math.max(sectioned.length, 1) >= 0.5)) {
    questions.forEach((question) => {
      const info = question.section ? sections.get(question.section) : undefined
      if (!info) return
      found.set(info.key, info)
      question.windows = [...new Set([...(question.windows ?? []), info.key])]
      const topic = normalizeTopic(question.section ?? '')
      question.tags = (question.tags ?? []).filter((tag) => tag !== topic)
      question.section = undefined
    })
  }

  return found.size ? { ...list, questions, columns, windows: [...found.values()].sort((a, b) => a.rank - b.rank) } : list
}

const tablesToList = (tables: Table[], options: ParseOptions): ParsedList => {
  const questions: ImportedQuestion[] = []
  const columns: string[] = []
  tables.forEach((table) => {
    const { headers, rows } = tableToRows(table)
    headers.forEach((header) => {
      const key = canonicalHeader(header)
      if (!columns.includes(header) && !['title'].includes(key)) columns.push(header)
    })
    rows.forEach((row) => {
      const question = rowToQuestion(row, table.section, options)
      if (question) questions.push(question)
    })
  })
  return applyWindowHints({ questions, columns })
}

// ---------------------------------------------------------------------------------------------
// CSV / TSV
// ---------------------------------------------------------------------------------------------

export const parseDelimited = (text: string, delimiter: string) => {
  const rows: string[][] = []
  let current = ''
  let row: string[] = []
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]

    if (char === '"' && quoted && next === '"') {
      current += '"'
      index += 1
    } else if (char === '"') {
      quoted = !quoted
    } else if (char === delimiter && !quoted) {
      row.push(current)
      current = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') index += 1
      row.push(current)
      rows.push(row)
      current = ''
      row = []
    } else {
      current += char
    }
  }

  row.push(current)
  rows.push(row)
  return rows.filter((item) => item.some((cell) => cell.trim()))
}

const sniffDelimiter = (text: string) => {
  const sample = text.split(/\r?\n/).slice(0, 5).join('\n')
  const best = [',', '\t', ';', '|']
    .map((delimiter) => ({ delimiter, count: sample.split(delimiter).length - 1 }))
    .sort((a, b) => b.count - a.count)[0]
  return best.count > 0 ? best.delimiter : ','
}

const parseCsv = (text: string, options: ParseOptions, delimiter?: string) => {
  const rows = parseDelimited(text, delimiter ?? sniffDelimiter(text)).map((row) =>
    row.map((value) => ({ value: value.trim() })),
  )
  return tablesToList([{ rows }], options)
}

// ---------------------------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------------------------

const separatorLine = /^[\s|:-]*-[\s|:-]*$/

const splitTableLine = (line: string) => {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  // Split on pipes that are not escaped and not inside a [text](url) group.
  const cells: string[] = []
  let current = ''
  let depth = 0
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === '\\' && trimmed[index + 1] === '|') {
      current += '|'
      index += 1
    } else if (char === '(' || char === '[') {
      depth += 1
      current += char
    } else if (char === ')' || char === ']') {
      depth = Math.max(0, depth - 1)
      current += char
    } else if (char === '|' && depth === 0) {
      cells.push(current)
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current)
  return cells
}

/** Turns markdown/HTML cell text into a value plus its first hyperlink. */
const markdownCell = (text: string): CellValue => {
  const trimmed = text.trim()
  const mdLink = trimmed.match(/\[([^\]]*)]\(\s*<?([^)\s>]+)>?[^)]*\)/)
  const htmlLink = trimmed.match(/<a\s[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/i)
  const link = mdLink?.[2] ?? htmlLink?.[1]
  return { value: trimmed, link: link && /^https?:\/\//.test(link) ? link : undefined }
}

const difficultyFromLine = (line: string) => {
  if (/🟢|\beasy\b/i.test(line)) return 'Easy'
  if (/🟡|🟠|\bmedium\b/i.test(line)) return 'Medium'
  if (/🔴|\bhard\b/i.test(line)) return 'Hard'
  return ''
}

const trailingDifficulty = /\s*[-–—:|([]*\s*(?:🟢|🟡|🟠|🔴|easy|medium|hard)\s*[)\]]*\s*$/i

const parseMarkdown = (text: string, options: ParseOptions): ParsedList => {
  const lines = text.split(/\r?\n/)
  const tables: Table[] = []
  let bullets: CellValue[][] = []
  let section: string | undefined
  let bulletSection: string | undefined
  let index = 0

  const flushBullets = () => {
    if (bullets.length) {
      tables.push({ rows: [[{ value: 'Title' }, { value: 'Difficulty' }], ...bullets], section: bulletSection })
    }
    bullets = []
  }

  while (index < lines.length) {
    const line = lines[index]
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/)
    if (heading) {
      flushBullets()
      section = cleanTitle(heading[1]) || undefined
      index += 1
      continue
    }

    if (line.includes('|') && separatorLine.test(lines[index + 1] ?? '')) {
      flushBullets()
      const rows: CellValue[][] = [splitTableLine(line).map(markdownCell)]
      index += 2
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(splitTableLine(lines[index]).map(markdownCell))
        index += 1
      }
      tables.push({ rows, section })
      continue
    }

    // "- [Two Sum](https://leetcode.com/problems/two-sum/) - Easy" and numbered variants.
    const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/)
    if (item && /https?:\/\//.test(item[1])) {
      if (bulletSection !== section) flushBullets()
      bulletSection = section
      const cell = markdownCell(item[1])
      bullets.push([
        { value: cleanTitle(item[1]).replace(trailingDifficulty, ''), link: cell.link ?? urlsFromText(item[1])[0] },
        { value: difficultyFromLine(item[1]) },
      ])
    }
    index += 1
  }
  flushBullets()

  return tablesToList(tables, options)
}

// ---------------------------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------------------------

const objectRows = (items: unknown[]): CellValue[][] => {
  const objects = items.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item),
  )
  const headers = Array.from(new Set(objects.flatMap((item) => Object.keys(item))))
  const toCell = (value: unknown): CellValue => ({
    value: Array.isArray(value) ? value.join(', ') : typeof value === 'object' && value ? JSON.stringify(value) : String(value ?? ''),
  })
  return [headers.map((header) => ({ value: header })), ...objects.map((item) => headers.map((header) => toCell(item[header])))]
}

const parseJson = (text: string, options: ParseOptions): ParsedList => {
  const parsed: unknown = JSON.parse(text)
  const tables: Table[] = []

  const visit = (node: unknown, section: string | undefined, depth: number) => {
    if (Array.isArray(node)) {
      if (node.length && node.every((item) => typeof item === 'string')) {
        const rows = (node as string[]).map((value) => [markdownCell(value)])
        tables.push({ rows: [[{ value: 'Title' }], ...rows], section })
      } else if (node.some((item) => typeof item === 'object' && item)) {
        tables.push({ rows: objectRows(node), section })
      }
      return
    }
    if (node && typeof node === 'object' && depth < 3) {
      Object.entries(node as Record<string, unknown>).forEach(([key, value]) => {
        if (Array.isArray(value) || (value && typeof value === 'object')) {
          const isWrapper = /^(questions?|problems?|data|items|list|results)$/i.test(key)
          visit(value, isWrapper ? section : key, depth + 1)
        }
      })
    }
  }
  visit(parsed, undefined, 0)
  return tablesToList(tables, options)
}

// ---------------------------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------------------------

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')

const zipText = (zip: Record<string, Uint8Array>, path: string) =>
  zip[path] ? strFromU8(zip[path]) : ''

const relationshipMap = (xml: string) => {
  const map = new Map<string, string>()
  if (!xml) return map
  Array.from(parseXml(xml).getElementsByTagName('Relationship')).forEach((node) => {
    const id = node.getAttribute('Id')
    const target = node.getAttribute('Target')
    if (id && target) map.set(id, target)
  })
  return map
}

const sharedStrings = (xml: string) => {
  if (!xml) return []
  return Array.from(parseXml(xml).getElementsByTagName('si')).map((item) =>
    Array.from(item.getElementsByTagName('t'))
      .map((text) => text.textContent ?? '')
      .join(''),
  )
}

const columnIndex = (reference: string) =>
  reference
    .replace(/[^A-Z]/gi, '')
    .toUpperCase()
    .split('')
    .reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1

const cellPosition = (reference: string) => ({
  column: columnIndex(reference),
  row: Number(reference.replace(/[^0-9]/g, '')) || 0,
})

const rangeContains = (range: string, reference: string) => {
  const [start, end = start] = range.split(':')
  const from = cellPosition(start)
  const to = cellPosition(end)
  const cell = cellPosition(reference)
  return cell.column >= from.column && cell.column <= to.column && cell.row >= from.row && cell.row <= to.row
}

const sheetRows = (xml: string, strings: string[], links: Map<string, string>): CellValue[][] => {
  const document = parseXml(xml)
  const hyperlinks = Array.from(document.getElementsByTagName('hyperlink')).map((node) => ({
    ref: node.getAttribute('ref') ?? '',
    link: links.get(node.getAttribute('r:id') ?? '') ?? node.getAttribute('location') ?? undefined,
  }))

  return Array.from(document.getElementsByTagName('row')).map((rowNode) => {
    const row: CellValue[] = []
    Array.from(rowNode.getElementsByTagName('c')).forEach((cellNode) => {
      const reference = cellNode.getAttribute('r') ?? ''
      const type = cellNode.getAttribute('t')
      const raw = cellNode.getElementsByTagName('v')[0]?.textContent ?? cellNode.getElementsByTagName('t')[0]?.textContent ?? ''
      const value = type === 's' ? strings[Number(raw)] ?? '' : raw
      const formula = cellNode.getElementsByTagName('f')[0]?.textContent ?? ''
      const link =
        formula.match(/HYPERLINK\("([^"]+)"/i)?.[1] ??
        hyperlinks.find((item) => item.link && rangeContains(item.ref, reference))?.link
      row[columnIndex(reference)] = { value, link }
    })
    // Sparse arrays from skipped columns become empty cells.
    return Array.from(row, (cell) => cell ?? { value: '' })
  })
}

const normalizeTarget = (target: string) =>
  `xl/${target.replace(/^\/?xl\//, '').replace(/^\//, '')}`.replace(/\/\.\//g, '/')

export const parseXlsx = (buffer: ArrayBuffer, options: ParseOptions = {}): ParsedList => {
  const zip = unzipSync(new Uint8Array(buffer))
  const workbook = parseXml(zipText(zip, 'xl/workbook.xml'))
  const workbookRels = relationshipMap(zipText(zip, 'xl/_rels/workbook.xml.rels'))
  const strings = sharedStrings(zipText(zip, 'xl/sharedStrings.xml'))
  const sheets = Array.from(workbook.getElementsByTagName('sheet'))
  const genericSheet = /^(sheet\d*|questions?|problems?|list|data)$/i

  const tables = sheets.map((sheet): Table => {
    const name = sheet.getAttribute('name') ?? 'Sheet'
    const path = normalizeTarget(workbookRels.get(sheet.getAttribute('r:id') ?? '') ?? '')
    const relPath = path.replace('worksheets/', 'worksheets/_rels/').replace(/\.xml$/, '.xml.rels')
    const rows = sheetRows(zipText(zip, path), strings, relationshipMap(zipText(zip, relPath)))
    // With several tabs, the tab name is usually the topic (or company).
    const useName = sheets.length > 1 && !genericSheet.test(name)
    return { rows, section: useName ? name : undefined }
  })
  return tablesToList(tables, options)
}

// ---------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------

const stripBom = (text: string) => text.replace(/^﻿/, '')

const looksLikeMarkdown = (text: string) =>
  /^#{1,6}\s/m.test(text) || /^\s*\|.*\|\s*$/m.test(text) || /^\s*(?:[-*+]|\d+[.)])\s+.*\]\(/m.test(text)

/** Parses text content. `fileName` decides the format; unknown extensions are sniffed. */
export const parseListText = (rawText: string, fileName: string, options: ParseOptions = {}): ParsedList => {
  const text = stripBom(rawText)
  const extension = fileName.split('.').pop()?.toLowerCase()

  const known = extension && /^(csv|tsv|md|markdown|json)$/.test(extension)
  if (extension === 'json' || (!known && /^\s*[[{]/.test(text))) return parseJson(text, options)
  if (extension === 'tsv') return parseCsv(text, options, '\t')
  if (extension === 'csv') return parseCsv(text, options)
  if (extension === 'md' || extension === 'markdown' || looksLikeMarkdown(text)) {
    const markdown = parseMarkdown(text, options)
    if (markdown.questions.length || extension === 'md' || extension === 'markdown') return markdown
  }
  return parseCsv(text, options)
}

export const isXlsxName = (name: string) => /\.xlsx$/i.test(name)

export const parseImportFile = async (file: File, options: ParseOptions = {}): Promise<ParsedList> => {
  if (isXlsxName(file.name)) return parseXlsx(await file.arrayBuffer(), options)
  if (!/\.(csv|tsv|json|md|markdown|txt)$/i.test(file.name)) {
    throw new Error('Unsupported file type. Use XLSX, CSV, TSV, JSON, or Markdown.')
  }
  return parseListText(await file.text(), file.name, options)
}

export const canonicalQuestionId = (question: ImportedQuestion) => {
  const leetcodeSlug = question.links?.LeetCode?.match(/problems\/([^/?#]+)/)?.[1]
  return slugify(leetcodeSlug ?? question.title)
}

/** True when the string is (or contains) a company we have a canonical spelling for. */
export const isKnownCompany = (value: string) => knownCompanies.has(normalizeCompany(value).toLowerCase())
