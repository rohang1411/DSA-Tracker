/**
 * Synthetic feed data for trying the follow-ups UI before the pipeline exists, and for tests.
 * Never imported by production code: `useFeed` loads it only in dev when the fixture flag is set.
 */
export const feedFixtureShard = [
  {
    appId: 'lru-cache',
    title: 'LRU Cache',
    counts: { w30: 3, w90: 5, y1: 7, all: 7 },
    independentSources: 3,
    lastAskedAt: '2026-11-20',
    confidence: 'high',
    variations: [
      {
        id: 'v_lru_o1',
        statement: 'Implement it so get and put are both O(1), without using a built-in ordered map.',
        relation: 'variation',
        deltaTags: ['follow-up', 'space-O(1)'],
        deltaText: 'Build the doubly linked list and hash map yourself.',
        reports: [
          { url: 'https://example.com/post/1', domain: 'example.com', company: 'amazon', round: 'onsite', askedAt: '2026-11-14' },
          { url: 'https://example.com/post/2', domain: 'example.org', company: 'amazon', round: 'screen', askedAt: '2026-10-30' },
        ],
      },
      {
        id: 'v_lru_threads',
        statement: 'Now make it thread-safe. How would you avoid one global lock?',
        relation: 'variation',
        deltaTags: ['concurrency', 'follow-up'],
        deltaText: 'Add locking; discuss sharding the cache.',
        reports: [{ url: 'https://example.com/post/3', domain: 'example.com', company: 'meta', round: 'virtual-onsite', askedAt: '2026-09' }],
      },
      {
        id: 'v_lru_ttl',
        statement: 'Entries should expire after a TTL.',
        relation: 'variation',
        deltaTags: ['TTL'],
        reports: [
          { url: 'https://example.com/post/4', domain: 'example.net', company: 'google', round: 'onsite', askedAt: '2026-08-12' },
          { url: 'https://example.com/post/5', domain: 'example.net', company: 'amazon', askedAt: '2026-11-02' },
        ],
      },
      {
        id: 'v_lru_same',
        statement: 'Design a cache that evicts the least recently used item.',
        relation: 'same',
        deltaTags: [],
        reports: [{ url: 'https://example.com/post/6', domain: 'example.com', company: 'apple', askedAt: '2026-07' }],
      },
    ],
  },
  {
    appId: 'two-sum',
    title: 'Two Sum',
    counts: { w30: 1, w90: 1, y1: 2, all: 2 },
    independentSources: 1,
    confidence: 'medium',
    variations: [
      {
        id: 'v_ts_same',
        statement: 'Find two numbers in an array that add up to a target and return their indices.',
        relation: 'same',
        deltaTags: [],
        reports: [{ url: 'https://example.com/post/7', domain: 'example.com', company: 'amazon', askedAt: '2026-11' }],
      },
    ],
  },
  {
    appId: 'merge-intervals',
    title: 'Merge Intervals',
    counts: { w30: 0, w90: 1, y1: 1, all: 1 },
    independentSources: 1,
    confidence: 'low',
    variations: [
      {
        id: 'v_mi_stream',
        statement: 'Intervals arrive as a stream. Keep the merged set up to date.',
        relation: 'variation',
        deltaTags: ['streaming'],
        reports: [{ url: 'https://example.com/post/8', domain: 'example.com', company: 'google', askedAt: '2026-10' }],
      },
    ],
  },
  { appId: 'trapping-rain-water', title: 'Trapping Rain Water', counts: { w30: 0, w90: 0, y1: 0, all: 0 }, independentSources: 0, confidence: 'high', variations: [] },
]
