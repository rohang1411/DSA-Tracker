import { describe, expect, it } from 'vitest'
import { createInitialState } from '../data'
import { describePath, parseGithubUrl } from '../github'
import { parseListText } from '../importers'
import { buildBundle, bundleFromText, exportBundleText, mergeBundle, repoSlug } from '../sync'
import { importList, summarizeCompanies, unifyLegacyLists } from '../tracker'

const csv = (rows: string[]) => `Difficulty,Title,Frequency,Link\n${rows.join('\n')}\n`
const amazonAll = csv([
  'EASY,Two Sum,100,https://leetcode.com/problems/two-sum',
  'MEDIUM,LRU Cache,80,https://leetcode.com/problems/lru-cache',
])
const amazon30 = csv(['MEDIUM,LRU Cache,50,https://leetcode.com/problems/lru-cache/'])

const githubInput = (id: string, text: string, period: string) => ({
  id,
  name: `Amazon ${period}`,
  company: 'Amazon',
  period,
  source: { kind: 'github' as const, repo: 'o/r', ref: 'main', path: `Amazon/${period}.csv` },
  sourceUpdatedAt: '2026-10-20T00:00:00Z',
  parsed: parseListText(text, 'x.csv', { company: 'Amazon' }),
})

describe('importList', () => {
  it('shares one question and one progress record across lists', () => {
    const first = importList(createInitialState(), githubInput('a-all', amazonAll, 'All time'))
    const second = importList(first.state, githubInput('a-30', amazon30, 'Last 30 days'))
    expect(Object.keys(second.state.questions).sort()).toEqual(['lru-cache', 'two-sum'])
    expect(second.added).toBe(0)
    expect(second.state.lists['a-30']?.entries?.['lru-cache']).toMatchObject({ frequency: 50, rank: 0 })
    expect(second.state.lists['a-all']?.entries?.['lru-cache']).toMatchObject({ frequency: 80, rank: 1 })
  })

  it('keeps progress when a list is re-imported and drops rows removed upstream', () => {
    const first = importList(createInitialState(), githubInput('a-all', amazonAll, 'All time'))
    first.state.progress['two-sum'] = { ...first.state.progress['two-sum']!, done: true, doneCount: 2 }
    const again = importList(first.state, githubInput('a-all', csv(['MEDIUM,LRU Cache,80,https://leetcode.com/problems/lru-cache']), 'All time'))
    expect(again.state.progress['two-sum']?.done).toBe(true)
    expect(again.state.lists['a-all']?.questionIds).toEqual(['lru-cache'])
  })

  it('summarizes companies with list counts and done totals', () => {
    const { state } = importList(createInitialState(), githubInput('a-all', amazonAll, 'All time'))
    state.progress['two-sum'] = { ...state.progress['two-sum']!, done: true }
    const [amazon] = summarizeCompanies(state)
    expect(amazon).toMatchObject({ name: 'Amazon', listIds: ['a-all'], done: 1 })
    expect(amazon?.questionIds).toHaveLength(2)
  })
})

describe('GitHub paths', () => {
  it('parses repo, tree, blob and raw URLs', () => {
    expect(parseGithubUrl('https://github.com/liquidslr/leetcode-company-wise-problems')).toMatchObject({ owner: 'liquidslr', repo: 'leetcode-company-wise-problems', kind: 'repo' })
    expect(parseGithubUrl('https://github.com/o/r/tree/main/Amazon')).toMatchObject({ ref: 'main', path: 'Amazon', kind: 'tree' })
    expect(parseGithubUrl('https://github.com/o/r/blob/dev/Amazon/5.%20All.csv')).toMatchObject({ ref: 'dev', path: 'Amazon/5. All.csv', kind: 'blob' })
    expect(parseGithubUrl('https://raw.githubusercontent.com/o/r/main/a.csv')).toMatchObject({ path: 'a.csv' })
    expect(parseGithubUrl('o/r.git')).toMatchObject({ owner: 'o', repo: 'r' })
    expect(parseGithubUrl('not a url')).toBeNull()
  })

  it('infers company and period from common layouts', () => {
    expect(describePath('Amazon/1. Thirty Days.csv', 'x')).toMatchObject({ company: 'Amazon', period: 'Last 30 days' })
    expect(describePath('Amazon/5. All.csv', 'x')).toMatchObject({ company: 'Amazon', period: 'All time' })
    expect(describePath('amazon_alltime.csv', 'x')).toMatchObject({ company: 'Amazon', period: 'All time' })
    expect(describePath('data/amazon.csv', 'x')).toMatchObject({ company: 'Amazon' })
    expect(describePath('README.md', 'Amazon-Leetcode-Questions').company).toBe('Amazon')
    expect(describePath('NeetCode 150.csv', 'x').company).toBeUndefined()
    expect(describePath('Goldman Sachs 6 months.csv', 'x')).toMatchObject({ company: 'Goldman Sachs', period: 'Last 6 months' })
  })
})

describe('sync bundles', () => {
  // A list imported by an older version is folded into one unified list when loaded, as the app does.
  const base = () => unifyLegacyLists(importList(createInitialState(), githubInput('o-r-amazon', amazonAll, 'All time')).state)

  it('newest edit wins per question, in both directions', () => {
    const local = base()
    local.progress['two-sum'] = { ...local.progress['two-sum']!, done: true, updatedAt: '2026-12-01T00:00:00Z' }
    local.progress['lru-cache'] = { ...local.progress['lru-cache']!, redo: true, updatedAt: '2026-12-03T00:00:00Z' }
    const remote = buildBundle({
      ...base(),
      progress: {
        'two-sum': { ...local.progress['two-sum']!, done: false, doneCount: 3, updatedAt: '2026-12-02T00:00:00Z' },
        'lru-cache': { ...local.progress['lru-cache']!, redo: false, doneCount: 1, updatedAt: '2026-12-02T00:00:00Z' },
      },
    })
    const merged = mergeBundle(local, remote)
    expect(merged.state.progress['two-sum']).toMatchObject({ doneCount: 3, done: false })
    expect(merged.state.progress['lru-cache']).toMatchObject({ redo: true })
    expect(merged.needsPush).toBe(true)
  })

  it('does not ask for a push when nothing is newer locally', () => {
    const local = base()
    local.progress['two-sum'] = { ...local.progress['two-sum']!, done: true, updatedAt: '2026-12-01T00:00:00Z' }
    const remote = buildBundle(local)
    expect(mergeBundle(local, remote).needsPush).toBe(false)
  })

  it('syncs GitHub lists as references and asks the other device to download them', () => {
    const remote = buildBundle(base())
    expect(remote.lists['o-r-amazon']?.questionIds).toEqual([])
    const fresh = mergeBundle(createInitialState(), remote)
    expect(fresh.restore.map((list) => list.id)).toEqual(['o-r-amazon'])
  })

  it('does not resurrect a list deleted on another device', () => {
    const local = base()
    const remote = { ...buildBundle(local), lists: {}, deletedLists: { 'o-r-amazon': '2999-01-01T00:00:00Z' } }
    expect(mergeBundle(local, remote).state.lists['o-r-amazon']).toBeUndefined()
  })

  it('round-trips through an exported file and accepts full backups', () => {
    const state = base()
    const bundle = bundleFromText(exportBundleText(state))
    expect(Object.keys(bundle.lists)).toEqual(['o-r-amazon'])
    expect(bundleFromText(JSON.stringify(state)).lists['o-r-amazon']).toBeDefined()
    expect(() => bundleFromText('{"hello":1}')).toThrow()
  })
})

describe('addQuestion', () => {
  it('adds to a custom list, reuses an existing question, and leaves no scratch list behind', async () => {
    const { addQuestion } = await import('../tracker')
    const base = importList(createInitialState(), githubInput('a-all', amazonAll, 'All time')).state
    base.lists.mine = { id: 'mine', name: 'Mine', description: '', questionIds: [], color: '#000', createdAt: '', updatedAt: '' }
    const first = addQuestion(base, { title: 'Two Sum', links: {} }, 'mine')
    expect(first.questionId).toBe('two-sum')
    expect(first.state.lists.mine?.questionIds).toEqual(['two-sum'])
    expect(Object.keys(first.state.lists).sort()).toEqual(['a-all', 'dashboard', 'favorites', 'mine'])
    expect(Object.keys(first.state.questions)).toHaveLength(2)

    const pooled = addQuestion(first.state, { title: 'Brand New Problem', links: {} }, 'dashboard')
    expect(pooled.state.questions['brand-new-problem']).toBeDefined()
    expect(pooled.state.progress['brand-new-problem']).toBeDefined()
  })
})

describe('repoSlug', () => {
  it('accepts owner/name or a pasted GitHub URL', () => {
    expect(repoSlug('rohang1411/dsa-tracker-data')).toBe('rohang1411/dsa-tracker-data')
    expect(repoSlug(' https://github.com/rohang1411/dsa-tracker-data ')).toBe('rohang1411/dsa-tracker-data')
    expect(repoSlug('https://github.com/rohang1411/dsa-tracker-data.git')).toBe('rohang1411/dsa-tracker-data')
  })
})
