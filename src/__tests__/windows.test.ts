// @vitest-environment jsdom
import { zipSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createInitialState } from '../data'
import { groupFetched } from '../github'
import type { FetchedList } from '../github'
import { parseListText, parseXlsx } from '../importers'
import { detectStructure } from '../structure'
import { buildBundle, mergeBundle } from '../sync'
import { groupUploads, importGroup, importList, unifyLegacyLists, windowCounts } from '../tracker'
import type { GroupInput } from '../tracker'
import type { TrackerState } from '../types'

const csv = (rows: string[]) => `Difficulty,Title,Frequency,Link\n${rows.join('\n')}\n`
const row = (slug: string, title: string, frequency: number, difficulty = 'MEDIUM') =>
  `${difficulty},${title},${frequency},https://leetcode.com/problems/${slug}/`

const TWO = row('two-sum', 'Two Sum', 90, 'EASY')
const LRU = row('lru-cache', 'LRU Cache', 80)
const MERGE = row('merge-intervals', 'Merge Intervals', 70)
const TRAP = row('trapping-rain-water', 'Trapping Rain Water', 60, 'HARD')

/** Runs a repo's paths through the same scan -> fetch -> group pipeline the import panel uses. */
const importRepo = (files: Record<string, string>, repo = 'o/r', state: TrackerState = createInitialState()) => {
  const scan = detectStructure(Object.keys(files).map((path) => ({ path })), { repoName: repo.split('/')[1] })
  const fetched = scan.assignments
    .filter((item) => item.recommended)
    .map((item) => ({
      parsed: parseListText(files[item.path], item.path, { company: item.company }),
      company: item.company,
      window: item.periodKey ? { key: item.periodKey, label: item.period as string, rank: item.periodRank ?? 0 } : undefined,
      label: item.label,
      source: { kind: 'github' as const, repo, ref: 'main', path: item.path, url: `https://github.com/${repo}/blob/main/${item.path}` },
      sourceUpdatedAt: '2026-10-20T00:00:00Z',
      repo,
      path: item.path,
    })) satisfies (FetchedList & { repo: string; path: string })[]
  const groups = groupFetched(fetched)
  const next = groups.reduce((current, group) => importGroup(current, group).state, state)
  return { state: next, groups, scan }
}

const companyLists = (state: TrackerState, company: string) => Object.values(state.lists).filter((list) => list.company === company)
const labels = (list: { windows?: { label: string }[] }) => (list.windows ?? []).map((item) => item.label)

const sample = {
  all: csv([TWO, LRU, MERGE, TRAP]),
  six: csv([TWO, LRU, MERGE]),
  three: csv([LRU, MERGE]),
  thirty: csv([LRU]),
}

describe('one list per source, windows as filters', () => {
  const layouts: Record<string, Record<string, string>> = {
    'sub-folders (Amazon/thirty days/questions.csv)': {
      'Amazon/thirty days/questions.csv': sample.thirty,
      'Amazon/three months/questions.csv': sample.three,
      'Amazon/six months/questions.csv': sample.six,
      'Amazon/all time/questions.csv': sample.all,
    },
    'numbered files (Amazon/1. Thirty Days.csv)': {
      'Amazon/1. Thirty Days.csv': sample.thirty,
      'Amazon/2. Three Months.csv': sample.three,
      'Amazon/3. Six Months.csv': sample.six,
      'Amazon/5. All.csv': sample.all,
    },
    'compact names (3months, 6m, 1yr, alltime)': {
      'Amazon/30days.csv': sample.thirty,
      'Amazon/3months.csv': sample.three,
      'Amazon/6m.csv': sample.six,
      'Amazon/alltime.csv': sample.all,
    },
    'spelled-out and dashed (three-months, thirty_days)': {
      'Amazon/thirty_days.csv': sample.thirty,
      'Amazon/three-months.csv': sample.three,
      'Amazon/6-months.csv': sample.six,
      'Amazon/all-time.csv': sample.all,
    },
    'window folders with one file per company (30-days/amazon.csv)': {
      '30-days/amazon.csv': sample.thirty,
      '3-months/amazon.csv': sample.three,
      '6-months/amazon.csv': sample.six,
      'all-time/amazon.csv': sample.all,
    },
    'flat company + window file names': {
      'amazon_30days.csv': sample.thirty,
      'amazon_3months.csv': sample.three,
      'amazon_6months.csv': sample.six,
      'amazon_alltime.csv': sample.all,
    },
    'wrapped in a data folder': {
      'data/Amazon/30 days.csv': sample.thirty,
      'data/Amazon/3 months.csv': sample.three,
      'data/Amazon/6 months.csv': sample.six,
      'data/Amazon/all.csv': sample.all,
    },
  }

  Object.entries(layouts).forEach(([name, files]) => {
    it(`makes ONE Amazon list with four windows: ${name}`, () => {
      const { state } = importRepo(files)
      const lists = companyLists(state, 'Amazon')
      expect(lists).toHaveLength(1)
      const [list] = lists
      expect(labels(list)).toEqual(['Last 30 days', 'Last 3 months', 'Last 6 months', 'All time'])
      // Every question once, whatever the number of files.
      expect(list.questionIds).toHaveLength(4)
      expect(Object.keys(state.questions)).toHaveLength(4)
      expect(windowCounts(list)).toEqual({ '30d': 1, '3m': 2, '6m': 3, all: 4 })
      expect(list.source?.parts).toHaveLength(4)
    })
  })

  it('tags a question that is in several windows with all of them, and keeps per-window frequency', () => {
    const { state } = importRepo({
      'Amazon/30days.csv': csv([row('lru-cache', 'LRU Cache', 12)]),
      'Amazon/alltime.csv': csv([row('lru-cache', 'LRU Cache', 80), TWO]),
    })
    const [list] = companyLists(state, 'Amazon')
    const entry = list.entries?.['lru-cache']
    expect(Object.keys(entry?.byWindow ?? {}).sort()).toEqual(['30d', 'all'])
    expect(entry?.byWindow?.['30d']?.frequency).toBe(12)
    expect(entry?.byWindow?.all?.frequency).toBe(80)
    // The list as a whole shows the broadest window's number.
    expect(entry?.frequency).toBe(80)
    expect(Object.keys(list.entries?.['two-sum']?.byWindow ?? {})).toEqual(['all'])
  })

  it('keeps different sources and different companies as different lists', () => {
    const one = importRepo({ 'Amazon/30days.csv': sample.thirty, 'Amazon/alltime.csv': sample.all, 'Google/alltime.csv': sample.six }, 'a/first')
    const two = importRepo({ 'Amazon/alltime.csv': sample.three }, 'b/second', one.state)
    expect(companyLists(two.state, 'Amazon')).toHaveLength(2)
    expect(companyLists(two.state, 'Google')).toHaveLength(1)
    // Same question, same progress record, across all of them.
    expect(Object.keys(two.state.questions)).toHaveLength(4)
  })

  it('imports a lone file as a list with a single window', () => {
    const { state } = importRepo({ 'Amazon/6months.csv': sample.six })
    const [list] = companyLists(state, 'Amazon')
    expect(labels(list)).toEqual(['Last 6 months'])
  })

  it('keeps a company list with no windows as a plain list', () => {
    const { state } = importRepo({ 'Amazon/Amazon.csv': sample.all })
    const [list] = companyLists(state, 'Amazon')
    expect(list.windows).toBeUndefined()
    expect(list.entries?.['two-sum']?.byWindow).toBeUndefined()
  })

  it('imports a later window into the existing list without dropping the others, and never touches progress', () => {
    const first = importRepo({ 'Amazon/30days.csv': sample.thirty, 'Amazon/alltime.csv': sample.all })
    first.state.progress['lru-cache'] = { ...first.state.progress['lru-cache']!, done: true, doneCount: 3 }
    const second = importRepo({ 'Amazon/6months.csv': sample.six }, 'o/r', first.state)
    const lists = companyLists(second.state, 'Amazon')
    expect(lists).toHaveLength(1)
    expect(labels(lists[0])).toEqual(['Last 30 days', 'Last 6 months', 'All time'])
    expect(lists[0].source?.parts).toHaveLength(3)
    expect(second.state.progress['lru-cache']).toMatchObject({ done: true, doneCount: 3 })
  })

  it('replaces a window when its file is imported again, dropping rows removed upstream', () => {
    const first = importRepo({ 'Amazon/3months.csv': sample.three, 'Amazon/alltime.csv': sample.all })
    const again = importRepo({ 'Amazon/3months.csv': csv([MERGE]) }, 'o/r', first.state)
    const [list] = companyLists(again.state, 'Amazon')
    expect(windowCounts(list)).toEqual({ '3m': 1, all: 4 })
    // LRU Cache left the 3-month window but is still in the list through "all time".
    expect(Object.keys(list.entries?.['lru-cache']?.byWindow ?? {})).toEqual(['all'])
  })

  it('refresh (replace mode) rebuilds from exactly the files given and drops windows that vanished', () => {
    const first = importRepo({ 'Amazon/30days.csv': sample.thirty, 'Amazon/alltime.csv': sample.all })
    const [list] = companyLists(first.state, 'Amazon')
    const input: GroupInput = {
      id: list.id,
      name: list.name,
      company: 'Amazon',
      source: { kind: 'github', repo: 'o/r', ref: 'main' },
      mode: 'replace',
      parts: [{ parsed: parseListText(sample.all, 'x.csv', { company: 'Amazon' }), window: { key: 'all', label: 'All time', rank: 1e9 }, part: { path: 'Amazon/alltime.csv' } }],
    }
    const refreshed = importGroup(first.state, input).state.lists[list.id]
    expect(labels(refreshed)).toEqual(['All time'])
    expect(refreshed.source?.parts).toEqual([{ path: 'Amazon/alltime.csv', window: 'all' }])
  })

  it('orders the list broadest window first, then by rank', () => {
    const { state } = importRepo({ 'Amazon/30days.csv': csv([LRU]), 'Amazon/alltime.csv': csv([TWO, MERGE]) })
    const [list] = companyLists(state, 'Amazon')
    expect(list.questionIds).toEqual(['two-sum', 'merge-intervals', 'lru-cache'])
    expect(list.entries?.['lru-cache']?.rank).toBe(2)
    expect(list.entries?.['lru-cache']?.byWindow?.['30d']?.rank).toBe(0)
  })

  it('is stable under re-import (idempotent)', () => {
    const files = { 'Amazon/30days.csv': sample.thirty, 'Amazon/alltime.csv': sample.all }
    const first = importRepo(files)
    const again = importRepo(files, 'o/r', first.state)
    const strip = (state: TrackerState) => companyLists(state, 'Amazon').map(({ importedAt: _i, updatedAt: _u, ...rest }) => rest)
    expect(strip(again.state)).toEqual(strip(first.state))
  })
})

describe('windows spelled out inside one file', () => {
  it('reads a Period column, including several windows in one cell, and hides it as a column', () => {
    const text = [
      'Title,Difficulty,Period,Link',
      'Two Sum,Easy,"30 days, 3 months",https://leetcode.com/problems/two-sum/',
      'LRU Cache,Medium,6 months,https://leetcode.com/problems/lru-cache/',
      'Merge Intervals,Medium,all time,https://leetcode.com/problems/merge-intervals/',
    ].join('\n')
    const parsed = parseListText(text, 'amazon.csv', { company: 'Amazon' })
    expect(parsed.windows?.map((item) => item.key)).toEqual(['30d', '3m', '6m', 'all'])
    expect(parsed.questions[0].windows).toEqual(['30d', '3m'])
    expect(parsed.columns).not.toContain('Period')
    expect(parsed.questions[0].extra?.Period).toBeUndefined()

    const result = importGroup(createInitialState(), groupUploads([{ name: 'amazon.csv', parsed, company: 'Amazon' }])[0])
    const list = result.state.lists['file-amazon']
    expect(list).toBeDefined()
    expect(labels(list)).toEqual(['Last 30 days', 'Last 3 months', 'Last 6 months', 'All time'])
    expect(Object.keys(list.entries?.['two-sum']?.byWindow ?? {}).sort()).toEqual(['30d', '3m'])
  })

  it('ignores a column that is not about time', () => {
    const text = 'Title,Time,Link\nTwo Sum,O(n),https://leetcode.com/problems/two-sum/\nLRU Cache,O(1),https://leetcode.com/problems/lru-cache/'
    const parsed = parseListText(text, 'x.csv')
    expect(parsed.windows).toBeUndefined()
    expect(parsed.columns).toContain('Time')
  })

  it('reads Markdown headings that are windows and keeps real topic headings as topics', () => {
    const md = [
      '## Last 30 days',
      '| Title | Link |',
      '| --- | --- |',
      '| [LRU Cache](https://leetcode.com/problems/lru-cache/) | x |',
      '## Last 6 months',
      '| Title | Link |',
      '| --- | --- |',
      '| [LRU Cache](https://leetcode.com/problems/lru-cache/) | x |',
      '| [Two Sum](https://leetcode.com/problems/two-sum/) | x |',
    ].join('\n')
    const parsed = parseListText(md, 'amazon.md', { company: 'Amazon' })
    expect(parsed.windows?.map((item) => item.key)).toEqual(['30d', '6m'])
    expect(parsed.questions.every((question) => (question.tags ?? []).every((tag) => !/day|month/i.test(tag)))).toBe(true)
  })

  it('reads a JSON object keyed by window', () => {
    const json = JSON.stringify({
      '30 days': [{ title: 'LRU Cache', link: 'https://leetcode.com/problems/lru-cache/' }],
      '1 year': [
        { title: 'LRU Cache', link: 'https://leetcode.com/problems/lru-cache/' },
        { title: 'Two Sum', link: 'https://leetcode.com/problems/two-sum/' },
      ],
    })
    const parsed = parseListText(json, 'amazon.json', { company: 'Amazon' })
    expect(parsed.windows?.map((item) => item.key)).toEqual(['30d', '1y'])
  })

  it('does not mistake topic headings for windows', () => {
    const md = '## Arrays\n| Title |\n| --- |\n| [Two Sum](https://leetcode.com/problems/two-sum/) |\n## Graphs\n| Title |\n| --- |\n| [Course Schedule](https://leetcode.com/problems/course-schedule/) |'
    expect(parseListText(md, 'topics.md').windows).toBeUndefined()
  })

  const sheet = (cells: string[][]) =>
    `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells
      .map((cellRow, r) => `<row r="${r + 1}">${cellRow.map((value, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join('')}</row>`)
      .join('')}</sheetData></worksheet>`

  const workbook = (tabs: Record<string, string[][]>) => {
    const names = Object.keys(tabs)
    return zipSync({
      'xl/workbook.xml': strToU8(
        `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
          .map((name, index) => `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
          .join('')}</sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
          .map((_, index) => `<Relationship Id="rId${index + 1}" Target="worksheets/sheet${index + 1}.xml"/>`)
          .join('')}</Relationships>`,
      ),
      ...Object.fromEntries(names.map((name, index) => [`xl/worksheets/sheet${index + 1}.xml`, strToU8(sheet(tabs[name]))])),
    })
  }
  const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer

  it('turns an Excel workbook with one tab per window into one list with those windows', () => {
    const header = ['Title', 'Difficulty', 'Frequency', 'Link']
    const book = workbook({
      '30 Days': [header, ['LRU Cache', 'Medium', '10', 'https://leetcode.com/problems/lru-cache/']],
      '3 Months': [header, ['LRU Cache', 'Medium', '40', 'https://leetcode.com/problems/lru-cache/'], ['Two Sum', 'Easy', '20', 'https://leetcode.com/problems/two-sum/']],
      'All Time': [header, ['LRU Cache', 'Medium', '99', 'https://leetcode.com/problems/lru-cache/'], ['Two Sum', 'Easy', '50', 'https://leetcode.com/problems/two-sum/'], ['Merge Intervals', 'Medium', '5', 'https://leetcode.com/problems/merge-intervals/']],
    })
    const parsed = parseXlsx(buffer(book), { company: 'Amazon' })
    expect(parsed.windows?.map((item) => item.key)).toEqual(['30d', '3m', 'all'])

    const [group] = groupUploads([{ name: 'Amazon.xlsx', parsed, company: 'Amazon' }])
    const list = importGroup(createInitialState(), group).state.lists[group.id]
    expect(list.questionIds).toHaveLength(3)
    expect(windowCounts(list)).toEqual({ '30d': 1, '3m': 2, all: 3 })
    expect(list.entries?.['lru-cache']?.byWindow?.['30d']?.frequency).toBe(10)
  })

  it('keeps an ordinary multi-tab workbook (tabs are topics) as plain topics', () => {
    const header = ['Title', 'Link']
    const book = workbook({
      Arrays: [header, ['Two Sum', 'https://leetcode.com/problems/two-sum/']],
      Graphs: [header, ['Course Schedule', 'https://leetcode.com/problems/course-schedule/']],
    })
    const parsed = parseXlsx(buffer(book))
    expect(parsed.windows).toBeUndefined()
    expect(parsed.questions.flatMap((question) => question.tags).sort()).toEqual(['Array', 'Graph'])
  })
})

describe('uploaded files', () => {
  const upload = (name: string, text: string) => ({ name, parsed: parseListText(text, name, { company: undefined }), company: undefined as string | undefined })

  it('merges amazon_30days.csv, amazon_3months.csv ... into one list', () => {
    const files = [
      upload('amazon_30days.csv', sample.thirty),
      upload('Amazon_3months.csv', sample.three),
      upload('amazon-alltime.csv', sample.all),
    ].map((file) => ({ ...file, company: 'Amazon' }))
    const groups = groupUploads(files)
    expect(groups).toHaveLength(1)
    const state = importGroup(createInitialState(), groups[0]).state
    const list = state.lists[groups[0].id]
    expect(labels(list)).toEqual(['Last 30 days', 'Last 3 months', 'All time'])
    // A later upload of another window joins the same list.
    const later = groupUploads([{ ...upload('amazon_6months.csv', sample.six), company: 'Amazon' }])
    expect(later[0].id).toBe(groups[0].id)
    expect(labels(importGroup(state, later[0]).state.lists[groups[0].id])).toEqual(['Last 30 days', 'Last 3 months', 'Last 6 months', 'All time'])
  })

  it('keeps unrelated files as separate lists', () => {
    const groups = groupUploads([upload('NeetCode 150.csv', sample.all), upload('Blind 75.csv', sample.six)])
    expect(groups).toHaveLength(2)
  })
})

describe('migrating lists from older versions', () => {
  const legacy = (id: string, period: string, path: string, text: string) =>
    importList(
      createInitialState(),
      {
        id,
        name: `Amazon · ${period}`,
        company: 'Amazon',
        period,
        source: { kind: 'github', repo: 'o/r', ref: 'main', path, url: `https://github.com/o/r/blob/main/${path}` },
        sourceUpdatedAt: '2026-10-20T00:00:00Z',
        parsed: parseListText(text, path, { company: 'Amazon' }),
      },
      '2026-10-21T00:00:00Z',
    ).state

  const buildLegacy = () => {
    let state = legacy('o-r-amazon-30-days', 'Last 30 days', 'Amazon/30 Days.csv', sample.thirty)
    const extra = [
      ['o-r-amazon-3-months', 'Last 3 months', 'Amazon/3 Months.csv', sample.three],
      ['o-r-amazon-all', 'All time', 'Amazon/All.csv', sample.all],
    ] as const
    extra.forEach(([id, period, path, text]) => {
      const next = legacy(id, period, path, text)
      state = {
        ...state,
        questions: { ...state.questions, ...next.questions },
        progress: { ...next.progress, ...state.progress },
        lists: { ...state.lists, ...next.lists },
      }
    })
    state.progress['lru-cache'] = { ...state.progress['lru-cache']!, done: true, doneCount: 2, notes: 'use a dll', updatedAt: '2026-11-01T00:00:00Z' }
    state.activeListId = 'o-r-amazon-3-months'
    return state
  }

  it('folds per-file lists into one, losing no question and no progress', () => {
    const before = buildLegacy()
    const after = unifyLegacyLists(before)
    const lists = companyLists(after, 'Amazon')
    expect(lists).toHaveLength(1)
    const [list] = lists
    expect(list.id).toBe('o-r-amazon')
    expect(labels(list)).toEqual(['Last 30 days', 'Last 3 months', 'All time'])
    expect(list.questionIds.sort()).toEqual(Object.keys(before.questions).sort())
    expect(windowCounts(list)).toEqual({ '30d': 1, '3m': 2, all: 4 })
    expect(after.progress).toEqual(before.progress)
    expect(after.progress['lru-cache']).toMatchObject({ done: true, doneCount: 2, notes: 'use a dll' })
    expect(after.questions).toEqual(before.questions)
    expect(list.entries?.['lru-cache']?.byWindow?.all?.frequency).toBe(80)
    expect(list.source?.parts?.map((part) => part.path).sort()).toEqual(['Amazon/3 Months.csv', 'Amazon/30 Days.csv', 'Amazon/All.csv'])
    expect(list.source?.url).toBe('https://github.com/o/r/tree/main/Amazon')
    expect([...(list.legacyIds ?? [])].sort()).toEqual(['o-r-amazon-3-months', 'o-r-amazon-30-days', 'o-r-amazon-all'])
    // Old ids are tombstoned so sync cannot bring them back; the open list follows the merge.
    expect(Object.keys(after.deletedLists ?? {}).sort()).toEqual(['o-r-amazon-3-months', 'o-r-amazon-30-days', 'o-r-amazon-all'])
    expect(after.activeListId).toBe('o-r-amazon')
  })

  it('is idempotent and leaves other lists alone', () => {
    const once = unifyLegacyLists(buildLegacy())
    expect(unifyLegacyLists(once)).toBe(once)
    const withCustom = { ...once, lists: { ...once.lists, mine: { id: 'mine', name: 'Mine', description: '', questionIds: ['two-sum'], color: '#000', createdAt: '', updatedAt: '' } } }
    expect(unifyLegacyLists(withCustom).lists.mine).toBe(withCustom.lists.mine)
  })

  it('maps a legacy single-file list (no window) onto the id a new import would use', () => {
    const state = legacy('o-r-amazon', 'All time', 'Amazon/Amazon.csv', sample.all)
    delete state.lists['o-r-amazon'].period
    const after = unifyLegacyLists(state)
    expect(companyLists(after, 'Amazon')).toHaveLength(1)
    const reimported = importRepo({ 'Amazon/Amazon.csv': sample.all }, 'o/r', after)
    expect(companyLists(reimported.state, 'Amazon')).toHaveLength(1)
  })

  it('lets a re-import after migration land in the same list', () => {
    const migrated = unifyLegacyLists(buildLegacy())
    const again = importRepo({ 'Amazon/30 Days.csv': sample.thirty, 'Amazon/3 Months.csv': sample.three, 'Amazon/All.csv': sample.all }, 'o/r', migrated)
    expect(companyLists(again.state, 'Amazon')).toHaveLength(1)
    expect(companyLists(again.state, 'Amazon')[0].id).toBe('o-r-amazon')
  })

  it('folds uploaded per-file lists the same way', () => {
    const upload = (name: string, text: string, period: string) =>
      importList(createInitialState(), {
        id: `file-${name}`,
        name,
        company: 'Amazon',
        period,
        source: { kind: 'file', fileName: `${name}.csv` },
        parsed: parseListText(text, `${name}.csv`, { company: 'Amazon' }),
      }).state
    const a = upload('amazon_30days', sample.thirty, 'Last 30 days')
    const b = upload('amazon_alltime', sample.all, 'All time')
    const state = { ...a, questions: { ...a.questions, ...b.questions }, progress: { ...b.progress, ...a.progress }, lists: { ...a.lists, ...b.lists } }
    const after = unifyLegacyLists(state)
    expect(companyLists(after, 'Amazon')).toHaveLength(1)
    expect(after.lists['file-amazon']).toBeDefined()
    expect(labels(after.lists['file-amazon'])).toEqual(['Last 30 days', 'All time'])
  })
})

describe('syncing unified lists', () => {
  it('sends a unified list as a reference with its files and windows, and restores it on another device', () => {
    const { state } = importRepo({ 'Amazon/30days.csv': sample.thirty, 'Amazon/alltime.csv': sample.all })
    const bundle = buildBundle(state)
    const sent = bundle.lists['o-r-amazon']
    expect(sent.questionIds).toEqual([])
    expect(sent.entries).toBeUndefined()
    expect(sent.windows?.map((item) => item.key)).toEqual(['30d', 'all'])
    expect(sent.source?.parts).toHaveLength(2)
    const fresh = mergeBundle(createInitialState(), bundle)
    expect(fresh.restore.map((list) => list.id)).toEqual(['o-r-amazon'])
  })

  it('folds a bundle written by an older version (one list per file) into one list to restore', () => {
    const old = (id: string, period: string, path: string) => ({
      id,
      name: `Amazon · ${period}`,
      description: '',
      questionIds: [],
      color: '#000',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
      company: 'Amazon',
      period,
      source: { kind: 'github' as const, repo: 'o/r', ref: 'main', path },
      importedAt: '2026-10-01T00:00:00Z',
    })
    const bundle = {
      ...buildBundle(createInitialState()),
      lists: {
        a: old('a', 'Last 30 days', 'Amazon/30days.csv'),
        b: old('b', 'Last 3 months', 'Amazon/3months.csv'),
      },
    }
    const merged = mergeBundle(createInitialState(), bundle)
    expect(merged.restore).toHaveLength(1)
    expect(merged.restore[0].id).toBe('o-r-amazon')
    expect(merged.restore[0].windows?.map((item) => item.key)).toEqual(['30d', '3m'])
    expect(merged.restore[0].source?.parts).toHaveLength(2)
  })
})
