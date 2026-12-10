// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { createInitialState, createProgress, normalizeProgress, normalizeProgressMap } from '../data'
import { loadState } from '../storage'
import { buildBundle, mergeBundle } from '../sync'
import { importGroup, removeQuestionFromListState, stepDoneCount, toggleDoneProgress, windowCounts } from '../tracker'
import { parseListText } from '../importers'

const solved = { ...createProgress(), done: true, doneCount: 3, lastDoneAt: '2026-11-01T00:00:00Z' }

describe('done and solve count always agree', () => {
  it('unticking resets the count and the last-solved date; ticking again starts at 1', () => {
    const off = toggleDoneProgress(solved, '2026-12-01T00:00:00Z')
    expect(off).toMatchObject({ done: false, doneCount: 0, lastDoneAt: undefined })
    expect(toggleDoneProgress(off, '2026-12-02T00:00:00Z')).toMatchObject({ done: true, doneCount: 1, lastDoneAt: '2026-12-02T00:00:00Z' })
  })

  it('ticking keeps a higher count that was already there', () => {
    expect(toggleDoneProgress({ ...solved, done: false }, 'now').doneCount).toBe(3)
  })

  it('stepping to zero un-does it, stepping up marks it done', () => {
    const one = { ...solved, doneCount: 1 }
    expect(stepDoneCount(one, -1)).toMatchObject({ done: false, doneCount: 0, lastDoneAt: undefined })
    expect(stepDoneCount(stepDoneCount(one, -1), -1).doneCount).toBe(0)
    expect(stepDoneCount(createProgress(), 1, 'now')).toMatchObject({ done: true, doneCount: 1, lastDoneAt: 'now' })
    expect(stepDoneCount(solved, -1)).toMatchObject({ done: true, doneCount: 2, lastDoneAt: solved.lastDoneAt })
  })

  it('repairs records written by older versions and leaves good ones untouched', () => {
    expect(normalizeProgress({ ...createProgress(), done: false, doneCount: 2, lastDoneAt: 'x' })).toMatchObject({ done: false, doneCount: 0, lastDoneAt: undefined })
    expect(normalizeProgress({ ...createProgress(), done: true, doneCount: 0 })).toMatchObject({ done: true, doneCount: 1 })
    expect(normalizeProgress({ ...createProgress(), confidence: 'Whatever' as never }).confidence).toBe('Low')
    expect(normalizeProgress({ ...createProgress(), doneCount: Number.NaN }).doneCount).toBe(0)
    expect(normalizeProgress(solved)).toBe(solved)
    const map = { a: solved }
    expect(normalizeProgressMap(map)).toBe(map)
  })

  describe('wherever progress comes from', () => {
    beforeEach(() => window.localStorage.clear())

    it('is repaired when loading from this browser', () => {
      window.localStorage.setItem('dsa-tracker:v2:progress', JSON.stringify({ a: { ...createProgress(), done: false, doneCount: 4, lastDoneAt: '2026-01-01' } }))
      window.localStorage.setItem('dsa-tracker:v2:catalog', JSON.stringify({ questions: {}, lists: {}, deletedLists: {} }))
      expect(loadState().progress.a).toMatchObject({ done: false, doneCount: 0 })
    })

    it('is repaired when merging from another device', () => {
      const remote = buildBundle(createInitialState())
      remote.progress.a = { ...createProgress(), done: true, doneCount: 0, updatedAt: '2026-12-01T00:00:00Z' }
      expect(mergeBundle(createInitialState(), remote).state.progress.a).toMatchObject({ done: true, doneCount: 1 })
    })
  })
})

describe('removing a question from a list', () => {
  it('drops its per-list data too, and leaves other lists and progress alone', () => {
    const csv = (rows: string[]) => `Title,Link\n${rows.join('\n')}\n`
    const row = (slug: string, title: string) => `${title},https://leetcode.com/problems/${slug}/`
    const parts = [
      { parsed: parseListText(csv([row('two-sum', 'Two Sum'), row('lru-cache', 'LRU Cache')]), 'a.csv'), window: { key: 'all', label: 'All time', rank: 1e9 }, part: { path: 'A/all.csv' } },
      { parsed: parseListText(csv([row('two-sum', 'Two Sum')]), 'b.csv'), window: { key: '30d', label: 'Last 30 days', rank: 30 }, part: { path: 'A/30d.csv' } },
    ]
    const { state } = importGroup(createInitialState(), { id: 'l', name: 'L', company: 'Amazon', source: { kind: 'github', repo: 'o/r' }, parts })
    const after = removeQuestionFromListState(state, 'l', 'two-sum')
    expect(after.lists.l.questionIds).toEqual(['lru-cache'])
    expect(after.lists.l.entries?.['two-sum']).toBeUndefined()
    expect(windowCounts(after.lists.l)).toEqual({ all: 1 })
    expect(after.progress['two-sum']).toBeDefined()
    expect(after.questions['two-sum']).toBeDefined()
  })
})
