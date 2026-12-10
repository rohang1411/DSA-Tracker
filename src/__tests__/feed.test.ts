// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createInitialState, createProgress, normalizeProgress } from '../data'
import { askedLabel, buildFeedIndex, companyLabel, followUpCount, followUpsFor, parseFeedShard, reportContext } from '../feed'
import { feedFixtureShard } from '../feedFixture'
import { buildBundle, bundleDiffers, mergeBundle, unionBundles } from '../sync'
import { toggleFollowUpProgress } from '../tracker'

const feed = buildFeedIndex(parseFeedShard(feedFixtureShard))

describe('parsing the feed', () => {
  it('keeps well-formed questions and drops junk without throwing', () => {
    expect(parseFeedShard(null)).toEqual([])
    expect(parseFeedShard('nope')).toEqual([])
    expect(parseFeedShard({ questions: 'x' })).toEqual([])
    const parsed = parseFeedShard([null, 3, { title: 'no id' }, { appId: 'a', variations: 'bad' }, { appId: 'b', variations: [{ id: 'v', statement: 's', relation: 'sideways', reports: [] }] }])
    expect(parsed.map((q) => q.appId)).toEqual(['a', 'b'])
    expect(parsed.every((q) => q.variations.length === 0)).toBe(true)
  })

  it('accepts a wrapped shard, drops non-web links, lowercases companies and rounds', () => {
    const [q] = parseFeedShard({
      questions: [{ appId: 'x', variations: [{ id: 'v1', statement: 'S', relation: 'variation', reports: [
        { url: 'javascript:alert(1)', domain: 'evil' },
        { url: 'https://www.example.com/p', company: 'Amazon', round: 'OnSite' },
      ] }] }],
    })
    expect(q.variations[0].reports).toEqual([{ url: 'https://www.example.com/p', domain: 'example.com', company: 'amazon', round: 'onsite' }])
  })

  it('leaves questions without variations out of the lookup, so they can never render anything', () => {
    expect(feed.has('trapping-rain-water')).toBe(false)
    expect(feed.has('lru-cache')).toBe(true)
  })

  it('keeps the richer copy when the same question comes from two shards', () => {
    const thin = parseFeedShard([{ appId: 'q', variations: [{ id: 'a', statement: 'one', relation: 'variation', reports: [{ url: 'https://e.com/1' }] }] }])
    const rich = parseFeedShard([{ appId: 'q', variations: [{ id: 'a', statement: 'one', relation: 'variation', reports: [{ url: 'https://e.com/1' }, { url: 'https://e.com/2' }] }] }])
    expect(buildFeedIndex([...thin, ...rich]).get('q')?.variations[0].reports).toHaveLength(2)
    expect(buildFeedIndex([...rich, ...thin]).get('q')?.variations[0].reports).toHaveLength(2)
  })
})

describe('when there is nothing to show, the view is null', () => {
  it('no feed at all', () => expect(followUpsFor(undefined, 'lru-cache')).toBeNull())
  it('question not in the feed', () => expect(followUpsFor(feed, 'unknown')).toBeNull())
  it('question in the feed with no variations', () => expect(followUpsFor(feed, 'trapping-rain-water')).toBeNull())
  it('empty feed', () => expect(followUpsFor(buildFeedIndex([]), 'lru-cache')).toBeNull())
  it('a company filter that matches nothing', () => expect(followUpsFor(feed, 'lru-cache', { company: 'netflix' })).toBeNull())
})

describe('what the drawer shows', () => {
  it('lists follow-ups most reported first (ties by wording), rewordings apart, with company counts', () => {
    const view = followUpsFor(feed, 'lru-cache')!
    expect(view.followUps.map((v) => v.id)).toEqual(['v_lru_ttl', 'v_lru_o1', 'v_lru_threads'])
    expect(view.rewordings.map((v) => v.id)).toEqual(['v_lru_same'])
    expect(view.reports).toBe(7)
    expect(view.sources).toBe(3)
    expect(view.companies[0]).toEqual({ company: 'amazon', reports: 3 })
    expect(view.unconfirmed).toBe(0)
  })

  it('narrows by company and counts only that company\'s reports', () => {
    const view = followUpsFor(feed, 'lru-cache', { company: 'amazon' })!
    expect(view.followUps.map((v) => v.id)).toEqual(['v_lru_o1', 'v_lru_ttl'])
    expect(view.followUps[0].reports).toHaveLength(2)
    expect(view.followUps[1].reports).toHaveLength(1)
    expect(view.rewordings).toEqual([])
    expect(view.companies.length).toBeGreaterThan(1)
  })

  it('only rewordings: a view without follow-ups, and no row badge', () => {
    const view = followUpsFor(feed, 'two-sum')!
    expect(view.followUps).toEqual([])
    expect(view.rewordings).toHaveLength(1)
    expect(followUpCount(feed, 'two-sum')).toBe(0)
  })

  it('low confidence follow-ups are held back until asked for, and get no badge', () => {
    const held = followUpsFor(feed, 'merge-intervals')!
    expect(held.followUps).toEqual([])
    expect(held.unconfirmed).toBe(1)
    expect(followUpsFor(feed, 'merge-intervals', { showUnconfirmed: true })!.followUps).toHaveLength(1)
    expect(followUpCount(feed, 'merge-intervals')).toBe(0)
  })

  it('row badge counts follow-ups only', () => {
    expect(followUpCount(feed, 'lru-cache')).toBe(3)
    expect(followUpCount(feed, 'nope')).toBe(0)
    expect(followUpCount(undefined, 'lru-cache')).toBe(0)
  })

  it('formats report context', () => {
    expect(reportContext({ url: 'https://e.com', domain: 'e.com', company: 'amazon', round: 'virtual-onsite', askedAt: '2026-11-14' })).toBe('Amazon · Virtual onsite · Nov 14, 2026')
    expect(reportContext({ url: 'https://e.com', domain: 'e.com', round: 'unknown' })).toBe('')
    expect(askedLabel('2026-09')).toBe('Sep 2026')
    expect(askedLabel('2026')).toBe('2026')
    expect(askedLabel('soon')).toBe('')
    expect(companyLabel('goldman-sachs')).toBe('Goldman Sachs')
  })
})

describe('practised follow-ups', () => {
  const t1 = '2026-12-01T00:00:00Z'
  const t2 = '2026-12-02T00:00:00Z'
  const t3 = '2026-12-03T00:00:00Z'

  it('toggle on, off, on; each change keeps a timestamp', () => {
    const on = toggleFollowUpProgress(createProgress(), 'v1', t1)
    expect(on.followUps).toEqual({ v1: { done: true, updatedAt: t1 } })
    const off = toggleFollowUpProgress(on, 'v1', t2)
    expect(off.followUps?.v1).toEqual({ done: false, updatedAt: t2 })
    expect(toggleFollowUpProgress(off, 'v1', t3).followUps?.v1.done).toBe(true)
  })

  it('normalisation drops malformed marks and leaves good ones as the same object', () => {
    const good = toggleFollowUpProgress(createProgress(), 'v1', t1)
    expect(normalizeProgress(good)).toBe(good)
    const bad = { ...createProgress(), followUps: { a: { done: 'yes', updatedAt: 3 }, b: { done: true, updatedAt: t1 } } } as never
    expect(normalizeProgress(bad).followUps).toEqual({ b: { done: true, updatedAt: t1 } })
    expect('followUps' in normalizeProgress({ ...createProgress(), followUps: {} })).toBe(false)
    expect('followUps' in normalizeProgress({ ...createProgress(), followUps: 'x' as never })).toBe(false)
  })

  it('a question with only a practised follow-up still travels in the bundle', () => {
    const state = createInitialState()
    state.progress.q = toggleFollowUpProgress(createProgress(), 'v1', t1)
    expect(Object.keys(buildBundle(state).progress)).toEqual(['q'])
  })

  it('merging keeps follow-ups ticked on two devices, whichever side has the newer question edit', () => {
    const phone = { ...toggleFollowUpProgress(createProgress(), 'v1', t1), updatedAt: t3, notes: 'phone note' }
    const laptop = { ...toggleFollowUpProgress(createProgress(), 'v2', t2), updatedAt: t2, notes: 'laptop note' }

    const local = createInitialState()
    local.progress.q = laptop
    const remote = buildBundle(createInitialState())
    remote.progress.q = phone
    const merged = mergeBundle(local, remote).state.progress.q
    expect(merged.notes).toBe('phone note')
    expect(Object.keys(merged.followUps ?? {}).sort()).toEqual(['v1', 'v2'])

    const local2 = createInitialState()
    local2.progress.q = phone
    const remote2 = buildBundle(createInitialState())
    remote2.progress.q = laptop
    const merged2 = mergeBundle(local2, remote2).state.progress.q
    expect(merged2.notes).toBe('phone note')
    expect(Object.keys(merged2.followUps ?? {}).sort()).toEqual(['v1', 'v2'])
  })

  it('the newest mark for one follow-up wins, so an untick on one device sticks', () => {
    const ticked = toggleFollowUpProgress(createProgress(), 'v1', t1)
    const cleared = toggleFollowUpProgress(ticked, 'v1', t2)
    const local = createInitialState()
    local.progress.q = { ...ticked, updatedAt: t1 }
    const remote = buildBundle(createInitialState())
    remote.progress.q = { ...cleared, updatedAt: t2 }
    expect(mergeBundle(local, remote).state.progress.q.followUps?.v1).toEqual({ done: false, updatedAt: t2 })
  })

  it('merging in nothing new keeps the very same progress object', () => {
    const state = createInitialState()
    state.progress.q = { ...toggleFollowUpProgress(createProgress(), 'v1', t1), updatedAt: t2 }
    const remote = buildBundle(state)
    const result = mergeBundle(state, remote)
    expect(result.state.progress.q).toBe(state.progress.q)
    expect(result.needsPush).toBe(false)
  })

  it('a follow-up only the local device has marks the bundle as needing a push, and the union carries it', () => {
    const local = createInitialState()
    local.progress.q = { ...toggleFollowUpProgress(createProgress(), 'v1', t1), updatedAt: t3 }
    const remoteState = createInitialState()
    remoteState.progress.q = { ...toggleFollowUpProgress(createProgress(), 'v2', t1), updatedAt: t3 }
    const out = buildBundle(local)
    const remote = buildBundle(remoteState)
    expect(bundleDiffers(out, remote)).toBe(true)
    expect(Object.keys(unionBundles(out, remote).progress.q.followUps ?? {}).sort()).toEqual(['v1', 'v2'])
  })
})
