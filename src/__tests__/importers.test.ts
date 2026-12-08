import { describe, expect, it } from 'vitest'
import { canonicalQuestionId, parseListText } from '../importers'

// Real header shapes seen in popular company-wise repos.
const liquidslr = `Difficulty,Title,Frequency,Acceptance Rate,Link,Topics
EASY,Two Sum,100.0,0.005803619600258055,https://leetcode.com/problems/two-sum,"Array, Hash Table"
HARD,Trapping Rain Water,87.9,0.006842248872879,https://leetcode.com/problems/trapping-rain-water,"Array, Two Pointers, Dynamic Programming, Stack"
`

const krishnadey = `ID,Title,Acceptance,Difficulty,Frequency,Leetcode Question Link
937,Reorder Data in Log Files,54.3%,Easy,5.669086974531991, https://leetcode.com/problems/reorder-data-in-log-files
200,Number of Islands,46.8%,Medium,5.5619953379074385, https://leetcode.com/problems/number-of-islands
`

describe('CSV company lists', () => {
  it('keeps frequency, acceptance, link, topics and difficulty (liquidslr layout)', () => {
    const { questions, columns } = parseListText(liquidslr, '5. All.csv', { company: 'Amazon' })
    expect(questions).toHaveLength(2)
    expect(questions[0]).toMatchObject({
      title: 'Two Sum',
      difficulty: 'Easy',
      frequency: 100,
      links: { LeetCode: 'https://leetcode.com/problems/two-sum/' },
      companies: ['Amazon'],
    })
    expect(questions[0]?.acceptance).toBeCloseTo(0.0058, 4)
    expect(questions[1]?.tags).toEqual(['Array', 'Two Pointers', 'DP', 'Stack'])
    expect(columns).toContain('Frequency')
  })

  it('handles the krishnadey30 layout: ID column, % acceptance, space before URL', () => {
    const { questions } = parseListText(krishnadey, 'amazon_alltime.csv')
    expect(questions.map((q) => q.title)).toEqual(['Reorder Data in Log Files', 'Number of Islands'])
    expect(questions[1]).toMatchObject({ difficulty: 'Medium', acceptance: 46.8 })
    expect(questions[1]?.frequency).toBeCloseTo(5.56, 1)
    expect(questions[1]?.extra).toEqual({ ID: '200' })
    expect(questions[1]?.links?.LeetCode).toBe('https://leetcode.com/problems/number-of-islands/')
  })

  it('strips a BOM and sniffs semicolons and tabs', () => {
    const tsv = '﻿Title\tDifficulty\tLink\nTwo Sum\tEasy\thttps://leetcode.com/problems/two-sum/?envType=study-plan\n'
    expect(parseListText(tsv, 'x.tsv').questions[0]?.links?.LeetCode).toBe('https://leetcode.com/problems/two-sum/')
    const semi = 'Problem;Level\nTwo Sum;Easy\n'
    expect(parseListText(semi, 'x.csv').questions[0]).toMatchObject({ title: 'Two Sum', difficulty: 'Easy' })
  })

  it('derives the same id for a problem however its URL is written', () => {
    const a = parseListText('Title,Link\nTwo Sum,https://leetcode.com/problems/two-sum\n', 'a.csv').questions[0]!
    const b = parseListText('Title,Link\nTwo Sum,https://leetcode.com/problems/two-sum/description/?x=1\n', 'b.csv').questions[0]!
    expect(canonicalQuestionId(a)).toBe('two-sum')
    expect(canonicalQuestionId(b)).toBe('two-sum')
  })
})

describe('Markdown lists', () => {
  it('reads a header-driven table with linked titles and frequency, ignoring the separator row', () => {
    const md = `# Amazon

| # | Problem | Difficulty | Frequency | Topics |
|:-:|---------|:----------:|----------:|--------|
| 1 | [Two Sum](https://leetcode.com/problems/two-sum/) | Easy | 12 | Array, Hash Table |
| 146 | [LRU Cache](https://leetcode.com/problems/lru-cache/) | Medium | 9 | Design |
`
    const { questions } = parseListText(md, 'README.md')
    expect(questions).toHaveLength(2)
    expect(questions[0]).toMatchObject({ title: 'Two Sum', difficulty: 'Easy', frequency: 12 })
    expect(questions[0]?.tags).toEqual(expect.arrayContaining(['Array', 'Hash Table']))
    expect(questions[1]?.links?.LeetCode).toBe('https://leetcode.com/problems/lru-cache/')
  })

  it('uses headings as topics for bullet lists and strips trailing difficulty', () => {
    const md = `## Arrays
- [Two Sum](https://leetcode.com/problems/two-sum/) - Easy
- [3Sum](https://leetcode.com/problems/3sum/) (Medium)

## Graphs
1. [Number of Islands](https://leetcode.com/problems/number-of-islands/) 🟡
`
    const { questions } = parseListText(md, 'list.md')
    expect(questions.map((q) => [q.title, q.difficulty, q.tags?.[0]])).toEqual([
      ['Two Sum', 'Easy', 'Array'],
      ['3Sum', 'Medium', 'Array'],
      ['Number of Islands', 'Medium', 'Graph'],
    ])
  })
})

describe('JSON and plain text', () => {
  it('finds question arrays inside wrapper objects and keys the rest by section', () => {
    const json = JSON.stringify({ questions: [{ name: 'Two Sum', url: 'https://leetcode.com/problems/two-sum/', difficulty: 'easy', freq: 4 }] })
    expect(parseListText(json, 'q.json').questions[0]).toMatchObject({ title: 'Two Sum', frequency: 4, difficulty: 'Easy' })
  })

  it('creates titles from bare LeetCode URLs', () => {
    const { questions } = parseListText('https://leetcode.com/problems/merge-intervals/\nhttps://leetcode.com/problems/lru-cache/\n', 'urls.txt')
    expect(questions.map((q) => q.title)).toEqual(['Merge Intervals', 'Lru Cache'])
  })
})
