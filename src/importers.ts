import { platforms } from './data'
import type { ImportedQuestion, Platform, Question } from './types'

const platformLookup = platforms.reduce(
  (lookup, platform) => ({ ...lookup, [platform.toLowerCase()]: platform }),
  {} as Record<string, Platform>,
)

const aliases: Record<string, string> = {
  problem: 'title',
  question: 'title',
  name: 'title',
  url: 'leetcode',
  link: 'leetcode',
  topic: 'tags',
  tag: 'tags',
}

export const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const normalizeHeader = (value: string) => {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return aliases[normalized] ?? normalized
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

const splitTags = (value: unknown) =>
  String(value ?? '')
    .split(/[,;/|]/)
    .map((tag) => tag.trim())
    .filter(Boolean)

const rowsToObjects = (rows: unknown[][]): Record<string, unknown>[] => {
  const [headerRow, ...dataRows] = rows
  const headers = (headerRow ?? []).map((header) => String(header ?? '').trim())
  return dataRows.map((row) =>
    Object.fromEntries(headers.map((header, index) => [header || `column${index + 1}`, row[index]])),
  )
}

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

const normalizeDifficulty = (value: unknown): Question['difficulty'] => {
  const lower = String(value ?? '').trim().toLowerCase()
  if (lower === 'easy') return 'Easy'
  if (lower === 'medium') return 'Medium'
  if (lower === 'hard') return 'Hard'
  return 'Unknown'
}

const fromRows = (rows: Record<string, unknown>[]): ImportedQuestion[] =>
  rows
    .map((row) => {
      const normalized = Object.fromEntries(
        Object.entries(row).map(([key, value]) => [normalizeHeader(key), value]),
      )
      const links: Partial<Record<Platform, string>> = {}

      platforms.forEach((platform) => {
        const direct = normalized[normalizeHeader(platform)]
        if (direct) links[platform] = String(direct).trim()
      })

      Object.entries(normalized).forEach(([key, value]) => {
        const text = String(value ?? '').trim()
        if (!text || !/^https?:\/\//i.test(text)) return
        const mapped = platformLookup[key] ?? platformFromUrl(text)
        if (mapped) links[mapped] = text
      })

      const title = String(normalized.title ?? '').trim()
      if (!title) return null

      return {
        title,
        difficulty: normalizeDifficulty(normalized.difficulty),
        tags: splitTags(normalized.tags),
        links,
        aliases: splitTags(normalized.aliases),
      }
    })
    .filter(Boolean) as ImportedQuestion[]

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
    return fromRows(rowsToObjects(rows))
  }

  const { readSheet } = await import('read-excel-file/browser')
  const rows = await readSheet(file)
  return fromRows(rowsToObjects(rows as unknown[][]))
}

export const canonicalQuestionId = (question: ImportedQuestion) => {
  const leetcodeSlug = question.links?.LeetCode?.match(/problems\/([^/]+)/)?.[1]
  return slugify(leetcodeSlug ?? question.title)
}
