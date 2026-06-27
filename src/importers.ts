import { strFromU8, unzipSync } from 'fflate'
import { platforms } from './data'
import { normalizeCompany, normalizeTopic } from './normalizers'
import type { ImportedQuestion, Platform, Question } from './types'

type CellValue = {
  value: string
  link?: string
}

const platformLookup = platforms.reduce(
  (lookup, platform) => ({
    ...lookup,
    [normalizeLoose(platform)]: platform,
    [platform.toLowerCase()]: platform,
  }),
  {} as Record<string, Platform>,
)

const headerAliases: Record<string, string> = {
  problem: 'title',
  problems: 'title',
  problemname: 'title',
  problemstatement: 'title',
  question: 'title',
  questions: 'title',
  questionname: 'title',
  title: 'title',
  name: 'title',
  url: 'link',
  urls: 'link',
  link: 'link',
  links: 'link',
  questionlink: 'link',
  problemlink: 'link',
  practicelink: 'link',
  leetcodelink: 'leetcode',
  gfglink: 'geeksforgeeks',
  topic: 'tags',
  topics: 'tags',
  tag: 'tags',
  tags: 'tags',
  category: 'tags',
  pattern: 'tags',
  company: 'companies',
  companies: 'companies',
  askedin: 'companies',
  askedby: 'companies',
  companytag: 'companies',
  companytags: 'companies',
  difficulty: 'difficulty',
  level: 'difficulty',
  aliases: 'aliases',
  alias: 'aliases',
  note: 'ignore',
  notes: 'ignore',
  takeaway: 'ignore',
  takeaways: 'ignore',
  approach: 'ignore',
  intuition: 'ignore',
  explanation: 'ignore',
  solution: 'ignore',
  status: 'ignore',
  done: 'ignore',
  completed: 'ignore',
  revision: 'ignore',
  revise: 'ignore',
  tc: 'ignore',
  timecomplexity: 'ignore',
  sc: 'ignore',
  spacecomplexity: 'ignore',
  complexity: 'ignore',
  comments: 'ignore',
  remark: 'ignore',
  remarks: 'ignore',
}

const genericSheetNames = new Set(['sheet1', 'sheet2', 'sheet3', 'questions', 'problems', 'list'])
const genericWorkbookNames = new Set(['leetcode', 'neetcode', 'striver', 'lovebabbar', 'babbar', 'dsa', 'sheet'])
const ignoredTitleColumns = new Set([
  'ignore',
  'difficulty',
  'tags',
  'companies',
  'aliases',
  'link',
  'sheetname',
])

function normalizeLoose(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

export const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const normalizeHeader = (value: string) => {
  const normalized = normalizeLoose(value)
  return headerAliases[normalized] ?? normalized
}

const normalizeRowKey = (key: string) => {
  if (key.endsWith('__link')) {
    return `${normalizeHeader(key.slice(0, -6))}__link`
  }
  return normalizeHeader(key)
}

const platformFromUrl = (url: string): Platform | undefined => {
  const lower = url.toLowerCase()
  if (lower.includes('leetcode.com')) return 'LeetCode'
  if (lower.includes('geeksforgeeks.org')) return 'GeeksForGeeks'
  if (lower.includes('interviewbit.com')) return 'InterviewBit'
  if (lower.includes('codechef.com')) return 'CodeChef'
  if (lower.includes('codeforces.com')) return 'Codeforces'
  if (lower.includes('hackerrank.com')) return 'HackerRank'
  if (lower.includes('hackerearth.com')) return 'HackerEarth'
  if (lower.includes('neetcode.io')) return 'NeetCode'
  return undefined
}

const urlsFromText = (value: unknown) =>
  Array.from(String(value ?? '').matchAll(/https?:\/\/[^\s),\]]+/gi)).map((match) =>
    match[0].replace(/[).,;]+$/, ''),
  )

const cleanTitle = (value: unknown) =>
  String(value ?? '')
    .replace(/\[([^\]]+)]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-*]|\d+[.)])\s*/, '')
    .trim()

const splitTags = (value: unknown) =>
  String(value ?? '')
    .split(/[,;/|>]/)
    .map((tag) => tag.trim())
    .filter(Boolean)

const normalizeDifficulty = (value: unknown): Question['difficulty'] => {
  const lower = String(value ?? '').trim().toLowerCase()
  if (['easy', 'e'].includes(lower)) return 'Easy'
  if (['medium', 'med', 'm'].includes(lower)) return 'Medium'
  if (['hard', 'h'].includes(lower)) return 'Hard'
  return 'Unknown'
}

const looksLikeDifficulty = (value: unknown) => normalizeDifficulty(value) !== 'Unknown'

const cellText = (cell: CellValue | undefined) => cell?.value.trim() ?? ''

const toCellRows = (rows: string[][]): CellValue[][] =>
  rows.map((row) => row.map((value) => ({ value: value.trim() })))

const scoreHeaderCell = (value: string) => {
  const normalized = normalizeHeader(value)
  if (['title', 'link', 'tags', 'difficulty', 'aliases', 'companies'].includes(normalized)) return 4
  if (platformLookup[normalized]) return 4
  if (normalized.includes('question') || normalized.includes('problem')) return 3
  if (normalized.includes('url') || normalized.includes('link')) return 3
  return 0
}

const detectHeaderIndex = (rows: CellValue[][]) => {
  let best = { index: -1, score: 0 }
  rows.slice(0, 30).forEach((row, index) => {
    const score = row.reduce((sum, cell) => sum + scoreHeaderCell(cellText(cell)), 0)
    if (score > best.score) best = { index, score }
  })
  return best.score >= 4 ? best.index : -1
}

const rowsToObjects = (rows: CellValue[][], sheetName?: string): Record<string, unknown>[] => {
  const headerIndex = detectHeaderIndex(rows)
  const headerRow = headerIndex >= 0 ? rows[headerIndex] : []
  const dataRows = headerIndex >= 0 ? rows.slice(headerIndex + 1) : rows
  const maxColumns = Math.max(...rows.map((row) => row.length), 0)
  const headers = Array.from({ length: maxColumns }, (_, index) => {
    const header = cellText(headerRow[index])
    return header || `column${index + 1}`
  })

  return dataRows
    .filter((row) => row.some((cell) => cellText(cell) || cell?.link))
    .map((row) => {
      const object: Record<string, unknown> = { __sheetName: sheetName }
      headers.forEach((header, index) => {
        const cell = row[index]
        const key = header || `column${index + 1}`
        object[key] = cell?.value ?? ''
        if (cell?.link) object[`${key}__link`] = cell.link
      })
      return object
    })
}

const inferTitle = (normalized: Record<string, unknown>) => {
  const explicit = cleanTitle(normalized.title)
  if (explicit) return explicit

  const titleLike = Object.entries(normalized).find(([key, value]) => {
    const text = cleanTitle(value)
    if (/notes?|takeaways?|approach|revision|complexity|status|solution|intuition|comment|remark/.test(key)) {
      return false
    }
    return /(?:question|problem|title|name)/.test(key) && !key.endsWith('__link') && text
  })?.[1]
  if (titleLike) return titleLike

  return Object.entries(normalized)
    .filter(([key, value]) => {
      const text = cleanTitle(value)
      if (!text || key.endsWith('__link')) return false
      if (ignoredTitleColumns.has(key)) return false
      if (/notes?|takeaways?|approach|revision|complexity|status|solution|intuition|comment|remark/.test(key)) {
        return false
      }
      if (looksLikeDifficulty(text) || urlsFromText(text).length) return false
      if (/^\d+$/.test(text)) return false
      return text.length >= 3 && text.length <= 160
    })
    .sort(([, first], [, second]) => cleanTitle(second).length - cleanTitle(first).length)[0]?.[1]
}

const fromRows = (rows: Record<string, unknown>[]): ImportedQuestion[] =>
  rows
    .map((row) => {
      const normalized = Object.fromEntries(
        Object.entries(row).map(([key, value]) => [normalizeRowKey(key), value]),
      )
      const links: Partial<Record<Platform, string>> = {}

      Object.entries(normalized).forEach(([key, value]) => {
        const urls = [...urlsFromText(value), ...urlsFromText(normalized[`${key}__link`])]
        urls.forEach((url) => {
          const mapped = platformLookup[key] ?? platformFromUrl(url)
          if (mapped) links[mapped] = url
        })
      })

      platforms.forEach((platform) => {
        const direct = normalized[normalizeHeader(platform)]
        const directLink = normalized[`${normalizeHeader(platform)}__link`]
        const url = urlsFromText(direct)[0] ?? urlsFromText(directLink)[0]
        if (url) links[platform] = url
      })

      const title = cleanTitle(inferTitle(normalized))
      if (!title) return null

      const sheetName = String(normalized.sheetname ?? '').trim()
      const sheetCompany =
        sheetName &&
        !genericSheetNames.has(normalizeLoose(sheetName)) &&
        !genericWorkbookNames.has(normalizeLoose(sheetName))
          ? [sheetName]
          : []

      return {
        title,
        difficulty:
          normalizeDifficulty(normalized.difficulty) === 'Unknown'
            ? normalizeDifficulty(Object.values(normalized).find(looksLikeDifficulty))
            : normalizeDifficulty(normalized.difficulty),
        tags: splitTags(normalized.tags).map(normalizeTopic).filter(Boolean),
        companies: [...splitTags(normalized.companies), ...sheetCompany].map(normalizeCompany).filter(Boolean),
        links,
        aliases: splitTags(normalized.aliases),
      }
    })
    .filter(Boolean) as ImportedQuestion[]

const parseDelimited = (text: string, delimiter: ',' | '\t') => {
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
      continue
    }
    if (char === '"') {
      quoted = !quoted
      continue
    }
    if (char === delimiter && !quoted) {
      row.push(current)
      current = ''
      continue
    }
    if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && next === '\n') index += 1
      row.push(current)
      rows.push(row)
      current = ''
      row = []
      continue
    }
    current += char
  }

  row.push(current)
  rows.push(row)
  return rows.filter((item) => item.some((cell) => cell.trim()))
}

const parseMarkdown = (text: string): ImportedQuestion[] => {
  const rows: Record<string, unknown>[] = []
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)

  for (const line of lines) {
    if (line.includes('|')) {
      const cells = line
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)

      if (cells.length >= 2 && !cells.every((cell) => /^-+$/.test(cell))) {
        rows.push({
          title: cells[0].replace(/^\d+\.?\s*/, ''),
          difficulty: cells[1],
          tags: cells[2],
          link: cells[3],
        })
      }
      continue
    }

    const markdownLink = line.match(/\[([^\]]+)]\((https?:\/\/[^)]+)\)/)
    const plainUrl = line.match(/(https?:\/\/\S+)/)
    const title = markdownLink?.[1] ?? line.replace(/^[-*]\s*/, '').replace(/https?:\/\/\S+/, '').trim()
    const url = markdownLink?.[2] ?? plainUrl?.[1]

    if (title) {
      rows.push({ title: title.replace(/^\d+\.?\s*/, ''), link: url })
    }
  }

  return fromRows(rows)
}

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')

const zipText = (zip: Record<string, Uint8Array>, path: string) =>
  zip[path] ? strFromU8(zip[path]) : ''

const relationshipMap = (xml: string) => {
  if (!xml) return new Map<string, string>()
  const document = parseXml(xml)
  const map = new Map<string, string>()
  Array.from(document.getElementsByTagName('Relationship')).forEach((node) => {
    const id = node.getAttribute('Id')
    const target = node.getAttribute('Target')
    if (id && target) map.set(id, target)
  })
  return map
}

const sharedStrings = (xml: string) => {
  if (!xml) return []
  const document = parseXml(xml)
  return Array.from(document.getElementsByTagName('si')).map((item) =>
    Array.from(item.getElementsByTagName('t'))
      .map((text) => text.textContent ?? '')
      .join(''),
  )
}

const columnIndex = (reference: string) => {
  const letters = reference.replace(/[^A-Z]/gi, '').toUpperCase()
  return letters.split('').reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1
}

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

const sheetRows = (
  xml: string,
  strings: string[],
  links: Map<string, string>,
): CellValue[][] => {
  const document = parseXml(xml)
  const hyperlinkByReference = Array.from(document.getElementsByTagName('hyperlink')).map((node) => ({
    ref: node.getAttribute('ref') ?? '',
    link: links.get(node.getAttribute('r:id') ?? '') ?? node.getAttribute('location') ?? undefined,
  }))

  return Array.from(document.getElementsByTagName('row')).map((rowNode) => {
    const row: CellValue[] = []
    Array.from(rowNode.getElementsByTagName('c')).forEach((cellNode) => {
      const reference = cellNode.getAttribute('r') ?? ''
      const type = cellNode.getAttribute('t')
      const valueNode = cellNode.getElementsByTagName('v')[0]
      const inlineText = cellNode.getElementsByTagName('t')[0]?.textContent ?? ''
      const formula = cellNode.getElementsByTagName('f')[0]?.textContent ?? ''
      const raw = valueNode?.textContent ?? inlineText
      const value = type === 's' ? strings[Number(raw)] ?? '' : raw
      const formulaLink = formula.match(/HYPERLINK\("([^"]+)"/i)?.[1]
      const link =
        formulaLink ??
        hyperlinkByReference.find((item) => item.link && rangeContains(item.ref, reference))?.link

      row[columnIndex(reference)] = { value, link }
    })
    return row
  })
}

const normalizeTarget = (target: string) =>
  `xl/${target.replace(/^\/?xl\//, '').replace(/^\//, '')}`.replace(/\/\.\//g, '/')

const parseXlsx = async (file: File) => {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const workbook = parseXml(zipText(zip, 'xl/workbook.xml'))
  const workbookRels = relationshipMap(zipText(zip, 'xl/_rels/workbook.xml.rels'))
  const strings = sharedStrings(zipText(zip, 'xl/sharedStrings.xml'))

  return Array.from(workbook.getElementsByTagName('sheet')).flatMap((sheet) => {
    const name = sheet.getAttribute('name') ?? 'Sheet'
    const relId = sheet.getAttribute('r:id') ?? ''
    const path = normalizeTarget(workbookRels.get(relId) ?? '')
    const relPath = path.replace('worksheets/', 'worksheets/_rels/').replace(/\.xml$/, '.xml.rels')
    const rows = sheetRows(zipText(zip, path), strings, relationshipMap(zipText(zip, relPath)))
    return rowsToObjects(rows, name)
  })
}

export const parseImportFile = async (file: File): Promise<ImportedQuestion[]> => {
  const extension = file.name.split('.').pop()?.toLowerCase()

  if (extension === 'json') {
    const text = await file.text()
    const parsed = JSON.parse(text)
    return fromRows(Array.isArray(parsed) ? parsed : parsed.questions ?? [])
  }

  if (extension === 'md' || extension === 'markdown') {
    return parseMarkdown(await file.text())
  }

  if (extension === 'csv' || extension === 'tsv') {
    const rows = parseDelimited(await file.text(), extension === 'tsv' ? '\t' : ',')
    return fromRows(rowsToObjects(toCellRows(rows), file.name.replace(/\.[^.]+$/, '')))
  }

  if (extension === 'xlsx') {
    return fromRows(await parseXlsx(file))
  }

  throw new Error('Unsupported file type. Use XLSX, CSV, TSV, JSON, or Markdown.')
}

export const canonicalQuestionId = (question: ImportedQuestion) => {
  const leetcodeSlug = question.links?.LeetCode?.match(/problems\/([^/]+)/)?.[1]
  return slugify(leetcodeSlug ?? question.title)
}
