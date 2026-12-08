import { slugify } from './importers'
import type { Confidence, Platform, Question } from './types'

export const platformMeta: Record<Platform, { domain: string; short: string }> = {
  LeetCode: { domain: 'leetcode.com', short: 'LC' },
  GeeksForGeeks: { domain: 'geeksforgeeks.org', short: 'GFG' },
  InterviewBit: { domain: 'interviewbit.com', short: 'IB' },
  CodeChef: { domain: 'codechef.com', short: 'CC' },
  Codeforces: { domain: 'codeforces.com', short: 'CF' },
  HackerRank: { domain: 'hackerrank.com', short: 'HR' },
  HackerEarth: { domain: 'hackerearth.com', short: 'HE' },
  NeetCode: { domain: 'neetcode.io', short: 'NC' },
}

export const formatDate = (date?: string) =>
  date
    ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(date))
    : 'Not yet'

export const formatDay = (date?: string) =>
  date
    ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(date))
    : 'Unknown'

/** "3 days ago" style label for freshness at a glance. */
export const timeAgo = (date?: string) => {
  if (!date) return 'unknown'
  const days = Math.floor((Date.now() - Date.parse(date)) / 86_400_000)
  if (days < 1) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  if (days < 365) return `${Math.floor(days / 30)} mo ago`
  return `${Math.floor(days / 365)} yr ago`
}

export const confidenceClass = (confidence: Confidence) => `confidence-${slugify(confidence)}`

export const difficultyRank: Record<Question['difficulty'], number> = {
  Easy: 1,
  Medium: 2,
  Hard: 3,
  Unknown: 4,
}

export const formatNumber = (value?: number) =>
  value === undefined ? '' : Number.isInteger(value) ? String(value) : value.toFixed(value < 1 ? 3 : 1)
