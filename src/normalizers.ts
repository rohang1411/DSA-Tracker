import type { Question } from './types'

const acronyms = new Set([
  'api',
  'bfs',
  'dfs',
  'dp',
  'gcd',
  'lcm',
  'lru',
  'sql',
  'tc',
  'sc',
])

const companyMap: Record<string, string> = {
  adobe: 'Adobe',
  airbnb: 'Airbnb',
  amazon: 'Amazon',
  apple: 'Apple',
  atlassian: 'Atlassian',
  bloomberg: 'Bloomberg',
  citadel: 'Citadel',
  coinbase: 'Coinbase',
  databricks: 'Databricks',
  dropbox: 'Dropbox',
  ebay: 'eBay',
  expedia: 'Expedia',
  flipkart: 'Flipkart',
  infosys: 'Infosys',
  lyft: 'Lyft',
  'morgan stanley': 'Morgan Stanley',
  pinterest: 'Pinterest',
  qualcomm: 'Qualcomm',
  robinhood: 'Robinhood',
  samsung: 'Samsung',
  shopify: 'Shopify',
  snap: 'Snap',
  spotify: 'Spotify',
  swiggy: 'Swiggy',
  tesla: 'Tesla',
  twitter: 'Twitter',
  vmware: 'VMware',
  yahoo: 'Yahoo',
  zoom: 'Zoom',
  zomato: 'Zomato',
  bytedance: 'ByteDance',
  cisco: 'Cisco',
  goldmansachs: 'Goldman Sachs',
  'goldman sachs': 'Goldman Sachs',
  ibm: 'IBM',
  intuit: 'Intuit',
  jpmorgan: 'JPMorgan',
  nvidia: 'NVIDIA',
  paypal: 'PayPal',
  stripe: 'Stripe',
  walmart: 'Walmart',
  'walmart labs': 'Walmart Labs',
  doordash: 'DoorDash',
  facebook: 'Meta',
  google: 'Google',
  linkedin: 'LinkedIn',
  meta: 'Meta',
  microsoft: 'Microsoft',
  netflix: 'Netflix',
  oracle: 'Oracle',
  salesforce: 'Salesforce',
  snowflake: 'Snowflake',
  tiktok: 'TikTok',
  'tik tok': 'TikTok',
  uber: 'Uber',
}

export const knownCompanies = new Set(Object.values(companyMap).map((company) => company.toLowerCase()))

const normalizeSpaces = (value: string) => value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()

const topicAliases: Record<string, string> = {
  array: 'Array',
  arrays: 'Array',
  string: 'String',
  strings: 'String',
  linkedlist: 'Linked List',
  linkedlists: 'Linked List',
  linkedlistlinkedlist: 'Linked List',
  binarytree: 'Binary Tree',
  binarytrees: 'Binary Tree',
  binarysearch: 'Binary Search',
  bitmanipulation: 'Bit Manipulation',
  hashtable: 'Hash Table',
  hashmaps: 'Hash Table',
  hashmap: 'Hash Table',
  hashset: 'Hash Set',
  hashsets: 'Hash Set',
  slidingwindow: 'Sliding Window',
  twopointers: 'Two Pointers',
  stack: 'Stack',
  stacks: 'Stack',
  queue: 'Queue',
  queues: 'Queue',
  heap: 'Heap',
  heaps: 'Heap',
  priorityqueue: 'Heap',
  graph: 'Graph',
  graphs: 'Graph',
  recursion: 'Recursion',
  recursive: 'Recursion',
  sorting: 'Sorting',
  sort: 'Sorting',
  quickselect: 'Quickselect',
  interval: 'Intervals',
  intervals: 'Intervals',
  trie: 'Trie',
  tries: 'Trie',
  dp: 'DP',
  dynamicprogramming: 'DP',
}

const noisyTopicPatterns = [
  /\blinks?\b/i,
  /\bcompany\b/i,
  /\bcompanies\b/i,
  /\bleetcode\b/i,
  /\bneetcode\b/i,
  /\bstriver\b/i,
  /\bsheet\b/i,
  /\ba2z\b/i,
  /\blove\s*babbar\b/i,
]

export const normalizeTopic = (value: string) => {
  const normalized = normalizeSpaces(value)
  if (!normalized) return ''
  if (noisyTopicPatterns.some((pattern) => pattern.test(normalized))) return ''

  const compact = normalized.toLowerCase().replace(/[^a-z0-9]/g, '')
  const alias = topicAliases[compact]
  if (alias) return alias

  return normalized
    .toLowerCase()
    .split(' ')
    .map((word) => (acronyms.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}

export const normalizeCompany = (value: string) => {
  const normalized = normalizeSpaces(value)
  if (!normalized) return ''
  const mapped = companyMap[normalized.toLowerCase()]
  if (mapped) return mapped
  // Keep deliberate casing ("AQR Capital", "McKinsey"); otherwise title-case.
  if (/[A-Z]/.test(normalized) && normalized !== normalized.toUpperCase()) return normalized
  if (normalized === normalized.toUpperCase() && normalized.length <= 5) return normalized
  return normalized
    .toLowerCase()
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

export const normalizeQuestionMetadata = (question: Question): Question => {
  const companies = new Set((question.companies ?? []).map(normalizeCompany).filter(Boolean))
  const tags = new Set<string>()

  ;(question.tags ?? []).forEach((tag) => {
    const normalizedTag = normalizeTopic(tag)
    if (!normalizedTag) return

    if (knownCompanies.has(normalizedTag.toLowerCase())) {
      companies.add(normalizeCompany(normalizedTag))
      return
    }

    tags.add(normalizedTag)
  })

  return {
    ...question,
    tags: Array.from(tags).sort((a, b) => a.localeCompare(b)),
    companies: Array.from(companies).sort((a, b) => a.localeCompare(b)),
  }
}
