// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { detectStructure, describePath, parsePeriod } from '../structure'
import { loadLearned, rememberPatterns } from '../patternCache'
import { parseGithubUrl, scanRepo } from '../github'

const files = (...paths: string[]) => paths.map((path) => ({ path, size: 100 }))
const byPath = (result: ReturnType<typeof detectStructure>) => Object.fromEntries(result.assignments.map((a) => [a.path, a]))

describe('parsePeriod', () => {
  it.each([
    ['thirty days', '30d', 'Last 30 days'],
    ['thirtydays', '30d', 'Last 30 days'],
    ['30days', '30d', 'Last 30 days'],
    ['30-days', '30d', 'Last 30 days'],
    ['last_30_days', '30d', 'Last 30 days'],
    ['1 month', '30d', 'Last 30 days'],
    ['onemonth', '30d', 'Last 30 days'],
    ['3months', '3m', 'Last 3 months'],
    ['3-months', '3m', 'Last 3 months'],
    ['three months', '3m', 'Last 3 months'],
    ['threemonths', '3m', 'Last 3 months'],
    ['90 days', '3m', 'Last 3 months'],
    ['6months', '6m', 'Last 6 months'],
    ['sixmonths', '6m', 'Last 6 months'],
    ['6mo', '6m', 'Last 6 months'],
    ['more than six months', 'gt-6m', 'More than 6 months ago'],
    ['morethan6months', 'gt-6m', 'More than 6 months ago'],
    ['6+ months', 'gt-6m', 'More than 6 months ago'],
    ['oneyear', '1y', 'Last year'],
    ['1 year', '1y', 'Last year'],
    ['12 months', '1y', 'Last year'],
    ['twoyears', '2y', 'Last 2 years'],
    ['alltime', 'all', 'All time'],
    ['All time', 'all', 'All time'],
    ['all', 'all', 'All time'],
    ['Overall', 'all', 'All time'],
    ['older', 'older', 'Older'],
  ])('%s -> %s', (input, key, label) => {
    expect(parsePeriod(input)).toMatchObject({ key, label })
  })

  it('ignores ordering prefixes and file extensions', () => {
    expect(parsePeriod('1. Thirty Days.csv')?.key).toBe('30d')
    expect(parsePeriod('5. All.csv')?.key).toBe('all')
    expect(parsePeriod('01_6months.csv')?.key).toBe('6m')
    expect(parsePeriod('2-alltime')?.key).toBe('all')
  })

  it('does not mistake company or list names for windows', () => {
    ;['Amazon', 'Meta', 'Mastercard', 'NeetCode 150', 'Blind 75', 'Marshall', 'Top 100', 'questions', '2023', 'Walmart Labs'].forEach((name) =>
      expect(parsePeriod(name), name).toBeNull(),
    )
  })

  it('orders windows from short to long', () => {
    const rank = (text: string) => parsePeriod(text)?.rank ?? 0
    expect(rank('30 days')).toBeLessThan(rank('3 months'))
    expect(rank('3 months')).toBeLessThan(rank('6 months'))
    expect(rank('6 months')).toBeLessThan(rank('1 year'))
    expect(rank('1 year')).toBeLessThan(rank('all time'))
  })
})

describe('layout detection', () => {
  it('A: company folders with period sub-folders', () => {
    const result = detectStructure(
      files(
        'Amazon/thirty days/questions.csv',
        'Amazon/3 months/questions.csv',
        'Amazon/6 months/questions.csv',
        'Google/thirty-days/questions.csv',
        'Google/threemonths/questions.csv',
        'Meta/30days/data.csv',
        'README.md',
      ),
    )
    const out = byPath(result)
    expect(result.layout.kind).toBe('company-period-folders')
    expect(out['Amazon/thirty days/questions.csv']).toMatchObject({ company: 'Amazon', period: 'Last 30 days', periodKey: '30d' })
    expect(out['Google/threemonths/questions.csv']).toMatchObject({ company: 'Google', period: 'Last 3 months' })
    expect(out['Meta/30days/data.csv']).toMatchObject({ company: 'Meta', period: 'Last 30 days' })
    expect(result.companies).toEqual(['Amazon', 'Google', 'Meta'])
    expect(result.periods.map((p) => p.key)).toEqual(['30d', '3m', '6m'])
    // The README is prose, not a list, when real lists exist.
    expect(out['README.md'].recommended).toBe(false)
  })

  it('B: company folders with period files, any naming style', () => {
    const result = detectStructure(
      files(
        'Amazon/thirtydays.csv',
        'Amazon/threemonths.csv',
        'Amazon/sixmonths.csv',
        'Amazon/oneyear.csv',
        'Amazon/alltime.csv',
        'Uber/3months.csv',
        'Uber/6months.csv',
        'Uber/1 year.csv',
        'Stripe/1. Thirty Days.csv',
        'Stripe/5. All.csv',
      ),
    )
    const out = byPath(result)
    expect(result.layout.kind).toBe('company-period-files')
    expect(out['Amazon/thirtydays.csv']).toMatchObject({ company: 'Amazon', periodKey: '30d' })
    expect(out['Amazon/threemonths.csv']).toMatchObject({ periodKey: '3m' })
    expect(out['Amazon/oneyear.csv']).toMatchObject({ periodKey: '1y' })
    expect(out['Amazon/alltime.csv']).toMatchObject({ periodKey: 'all' })
    expect(out['Uber/3months.csv']).toMatchObject({ company: 'Uber', periodKey: '3m' })
    expect(out['Uber/1 year.csv']).toMatchObject({ periodKey: '1y' })
    expect(out['Stripe/1. Thirty Days.csv']).toMatchObject({ company: 'Stripe', periodKey: '30d' })
    expect(out['Stripe/5. All.csv']).toMatchObject({ company: 'Stripe', periodKey: 'all' })
  })

  it('C: period folders holding one file per company', () => {
    const result = detectStructure(
      files('thirty-days/amazon.csv', 'thirty-days/google.csv', 'three-months/amazon.csv', 'three-months/google.csv', 'all-time/Zoho.csv'),
    )
    const out = byPath(result)
    expect(result.layout.kind).toBe('period-folders')
    expect(out['thirty-days/amazon.csv']).toMatchObject({ company: 'Amazon', periodKey: '30d' })
    expect(out['all-time/Zoho.csv']).toMatchObject({ company: 'Zoho', periodKey: 'all' })
  })

  it('D: flat files with company and period in the name', () => {
    const result = detectStructure(
      files('amazon_alltime.csv', 'amazon_6months.csv', 'google-3-months.csv', 'google-alltime.csv', 'Goldman Sachs 6 months.csv', 'doordash30days.csv', 'zoho_all.csv'),
    )
    const out = byPath(result)
    expect(result.layout.kind).toBe('flat-company-period')
    expect(out['amazon_alltime.csv']).toMatchObject({ company: 'Amazon', periodKey: 'all' })
    expect(out['google-3-months.csv']).toMatchObject({ company: 'Google', periodKey: '3m' })
    expect(out['Goldman Sachs 6 months.csv']).toMatchObject({ company: 'Goldman Sachs', periodKey: '6m' })
    expect(out['doordash30days.csv']).toMatchObject({ company: 'DoorDash', periodKey: '30d' })
    // Unknown company, but the repo clearly names files this way.
    expect(out['zoho_all.csv']).toMatchObject({ company: 'Zoho', periodKey: 'all' })
  })

  it('E/F: one folder or one file per company', () => {
    const folders = detectStructure(files('Amazon/Amazon.csv', 'Google/questions.csv', 'Meta/list.csv'))
    expect(folders.layout.kind).toBe('company-folders')
    expect(folders.companies).toEqual(['Amazon', 'Google', 'Meta'])
    expect(folders.assignments.every((a) => !a.period)).toBe(true)

    const flat = detectStructure(files('data/amazon.csv', 'data/google.csv', 'data/meta.csv', 'data/uber.csv'))
    expect(flat.layout.kind).toBe('company-files')
    expect(flat.companies).toEqual(['Amazon', 'Google', 'Meta', 'Uber'])
  })

  it('does not turn study lists into companies', () => {
    const result = detectStructure(files('NeetCode 150.csv', 'Blind 75.csv', 'Grind 75.csv', 'Striver SDE Sheet.csv'))
    expect(result.companies).toEqual([])
    expect(result.layout.kind).toBe('unstructured')
  })

  it('treats names repeated under many companies as filters', () => {
    const result = detectStructure(
      files('Amazon/Easy.csv', 'Amazon/Hard.csv', 'Google/Easy.csv', 'Google/Hard.csv', 'Meta/Easy.csv', 'Meta/Hard.csv'),
    )
    const out = byPath(result)
    expect(out['Amazon/Hard.csv']).toMatchObject({ company: 'Amazon', period: 'Hard' })
    expect(result.periods.map((p) => p.label).sort()).toEqual(['Easy', 'Hard'])
    expect(result.learned.filters.sort()).toEqual(['easy', 'hard'])
  })

  it('unwraps bucket and wrapper folders', () => {
    const result = detectStructure(
      files('companies/A-C/Amazon/30 days.csv', 'companies/A-C/Amazon/3 months.csv', 'companies/D-F/Dropbox/30 days.csv', 'data/Google/6 months.csv'),
    )
    expect(result.companies).toEqual(['Amazon', 'Dropbox', 'Google'])
    expect(byPath(result)['companies/D-F/Dropbox/30 days.csv']).toMatchObject({ company: 'Dropbox', periodKey: '30d' })
  })

  it('handles mixed layouts file by file', () => {
    const result = detectStructure(
      files(
        'Amazon/thirty days/q.csv',
        'Amazon/3 months/q.csv',
        'Google/alltime.csv',
        'Google/6months.csv',
        'meta_30days.csv',
        'meta_alltime.csv',
        'uber_6months.csv',
      ),
    )
    const out = byPath(result)
    expect(result.layout.mixed).toBe(true)
    expect(out['Amazon/3 months/q.csv']).toMatchObject({ company: 'Amazon', periodKey: '3m' })
    expect(out['Google/6months.csv']).toMatchObject({ company: 'Google', periodKey: '6m' })
    expect(out['meta_30days.csv']).toMatchObject({ company: 'Meta', periodKey: '30d' })
  })

  it('ignores non-list files and tooling folders', () => {
    const result = detectStructure(files('.github/workflows/x.md', 'LICENSE', 'package.json', 'docs/guide.md', 'Amazon/30 days.csv', 'image.png'))
    expect(result.assignments.map((a) => a.path)).toEqual(['Amazon/30 days.csv'])
  })

  it('takes a single README company from the repo name', () => {
    expect(describePath('README.md', 'Amazon-Leetcode-Questions').company).toBe('Amazon')
  })

  it('stays fast on a large repo', () => {
    const paths: string[] = []
    for (let company = 0; company < 700; company += 1) {
      ;['thirty-days', 'three-months', 'six-months', 'more-than-six-months', 'all'].forEach((period) => paths.push(`Company${company}/${period}.csv`))
    }
    const started = performance.now()
    const result = detectStructure(files(...paths))
    expect(performance.now() - started).toBeLessThan(1500)
    expect(result.companies).toHaveLength(700)
    expect(result.periods).toHaveLength(5)
  })
})

describe('learned patterns', () => {
  it('recognises companies learned from an earlier repo', () => {
    const first = detectStructure(files('Foobar Inc/30 days.csv', 'Bazco/30 days.csv', 'Quxlabs/30 days.csv'))
    expect(first.learned.companies).toEqual(expect.arrayContaining(['foobar inc', 'bazco']))
    // Alone, an unknown flat name is not trusted; once learned it is.
    expect(detectStructure(files('bazco.csv')).companies).toEqual([])
    const learned = { companies: new Set(first.learned.companies), filters: new Set(first.learned.filters) }
    expect(detectStructure(files('bazco.csv'), { learned }).companies).toEqual(['Bazco'])
  })

  it('learned filters apply even with a single company', () => {
    const first = detectStructure(files('Amazon/Easy.csv', 'Google/Easy.csv', 'Meta/Easy.csv'))
    const learned = { companies: new Set<string>(), filters: new Set(first.learned.filters) }
    const out = detectStructure(files('Tesla/Easy.csv'), { learned })
    expect(out.assignments[0]).toMatchObject({ company: 'Tesla', period: 'Easy' })
  })
})

// ---------------------------------------------------------------------------------------------
// scanRepo: one tree request, conditional re-scan, cache
// ---------------------------------------------------------------------------------------------

type Call = { url: string; headers: Record<string, string> }

const mockGithub = (tree: { path: string; type?: string; size?: number; sha?: string }[]) => {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, headers })
      if (/\/repos\/o\/r$/.test(url)) {
        return new Response(JSON.stringify({ default_branch: 'main', pushed_at: '2026-01-02T00:00:00Z' }), { status: 200 })
      }
      if (url.includes('/git/trees/')) {
        if (headers['If-None-Match'] === '"abc"') return new Response(null, { status: 304 })
        return new Response(JSON.stringify({ tree: tree.map((t) => ({ type: 'blob', sha: `sha-${t.path}`, ...t })), truncated: false }), {
          status: 200,
          headers: { etag: '"abc"' },
        })
      }
      return new Response('not found', { status: 404 })
    }),
  )
  return calls
}

describe('scanRepo', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.unstubAllGlobals()
  })

  const layout = ['Amazon/thirty days.csv', 'Amazon/alltime.csv', 'Google/3months.csv', 'Google/alltime.csv', 'Uber/6months.csv'].map((path) => ({ path }))

  it('uses two requests the first time and one free conditional request afterwards', async () => {
    const calls = mockGithub(layout)
    const target = parseGithubUrl('https://github.com/o/r')!
    const first = await scanRepo(target)
    expect(calls).toHaveLength(2)
    expect(first.layout.kind).toBe('company-period-files')
    expect(first.companies).toEqual(['Amazon', 'Google', 'Uber'])
    expect(first.fromCache).toBe(false)

    const second = await scanRepo(target)
    expect(calls).toHaveLength(3)
    expect(calls[2].headers['If-None-Match']).toBe('"abc"')
    expect(second.fromCache).toBe(true)
    expect(second.candidates).toEqual(first.candidates)
    expect(second.repoPushedAt).toBe('2026-01-02T00:00:00Z')
  })

  it('remembers what it learned for the next repo', async () => {
    mockGithub(layout)
    await scanRepo(parseGithubUrl('o/r')!)
    expect(loadLearned().companies.has('uber')).toBe(true)
    rememberPatterns('x/y', { companies: ['acme'], filters: [], layout: 'single' })
    expect(loadLearned().companies.has('acme')).toBe(true)
  })

  it('reads only a sub-folder when given a folder URL', async () => {
    const calls = mockGithub([{ path: '30 days.csv' }, { path: '3 months.csv' }])
    const scan = await scanRepo(parseGithubUrl('https://github.com/o/r/tree/main/Amazon')!)
    expect(calls.at(-1)?.url).toContain('/git/trees/main:Amazon?recursive=1')
    expect(scan.candidates.map((c) => c.path)).toEqual(['Amazon/30 days.csv', 'Amazon/3 months.csv'])
    expect(scan.candidates[0]).toMatchObject({ company: 'Amazon', periodKey: '30d' })
  })
})
