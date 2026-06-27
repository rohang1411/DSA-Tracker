import type {
  Confidence,
  Platform,
  Progress,
  Question,
  QuestionList,
  Settings,
  TrackerState,
} from './types'

export const platforms: Platform[] = [
  'LeetCode',
  'GeeksForGeeks',
  'InterviewBit',
  'CodeChef',
  'Codeforces',
  'HackerRank',
  'HackerEarth',
  'NeetCode',
]

export const confidenceLevels: Confidence[] = [
  'Low',
  'Medium',
  'Confident',
  'Can write with my eyes closed',
]

export const defaultSettings: Settings = {
  theme: 'beige',
  compactMode: false,
  showSolvedInLists: true,
  showDifficulty: true,
  showTopics: true,
  showNotes: true,
  googleSheets: {
    spreadsheetUrl: '',
    spreadsheetId: '',
    enabled: false,
    status: 'idle',
    message: 'Paste a Google Sheets link and connect with Google to enable sync.',
  },
  enabledPlatforms: platforms.reduce(
    (settings, platform) => ({ ...settings, [platform]: true }),
    {} as Record<Platform, boolean>,
  ),
}

const now = new Date().toISOString()

const seedQuestions: Question[] = [
  {
    id: 'two-sum',
    title: 'Two Sum',
    difficulty: 'Easy',
    tags: ['Array', 'Hash Table'],
    companies: ['Amazon', 'Google', 'Adobe'],
    links: {
      LeetCode: 'https://leetcode.com/problems/two-sum/',
      NeetCode: 'https://neetcode.io/problems/two-integer-sum',
      GeeksForGeeks: 'https://www.geeksforgeeks.org/check-if-pair-with-given-sum-exists-in-array/',
    },
    aliases: ['Pair with target sum'],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'valid-anagram',
    title: 'Valid Anagram',
    difficulty: 'Easy',
    tags: ['String', 'Hash Table', 'Sorting'],
    companies: ['Amazon', 'Microsoft'],
    links: {
      LeetCode: 'https://leetcode.com/problems/valid-anagram/',
      NeetCode: 'https://neetcode.io/problems/is-anagram',
    },
    aliases: ['Anagram check'],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'contains-duplicate',
    title: 'Contains Duplicate',
    difficulty: 'Easy',
    tags: ['Array', 'Hash Set'],
    companies: ['Apple', 'Amazon'],
    links: {
      LeetCode: 'https://leetcode.com/problems/contains-duplicate/',
      NeetCode: 'https://neetcode.io/problems/duplicate-integer',
    },
    aliases: [],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'best-time-to-buy-and-sell-stock',
    title: 'Best Time to Buy and Sell Stock',
    difficulty: 'Easy',
    tags: ['Array', 'Sliding Window'],
    companies: ['Amazon', 'Facebook', 'Bloomberg'],
    links: {
      LeetCode: 'https://leetcode.com/problems/best-time-to-buy-and-sell-stock/',
      NeetCode: 'https://neetcode.io/problems/buy-and-sell-crypto',
    },
    aliases: ['Stock buy sell'],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'valid-parentheses',
    title: 'Valid Parentheses',
    difficulty: 'Easy',
    tags: ['String', 'Stack'],
    companies: ['Google', 'Microsoft', 'Amazon'],
    links: {
      LeetCode: 'https://leetcode.com/problems/valid-parentheses/',
      GeeksForGeeks: 'https://www.geeksforgeeks.org/check-for-balanced-parentheses-in-an-expression/',
    },
    aliases: ['Balanced parentheses'],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'merge-intervals',
    title: 'Merge Intervals',
    difficulty: 'Medium',
    tags: ['Array', 'Sorting', 'Intervals'],
    companies: ['Facebook', 'Google', 'Microsoft'],
    links: {
      LeetCode: 'https://leetcode.com/problems/merge-intervals/',
      InterviewBit: 'https://www.interviewbit.com/problems/merge-intervals/',
    },
    aliases: [],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'longest-substring-without-repeating-characters',
    title: 'Longest Substring Without Repeating Characters',
    difficulty: 'Medium',
    tags: ['String', 'Sliding Window', 'Hash Set'],
    companies: ['Google', 'Amazon', 'Bloomberg'],
    links: {
      LeetCode: 'https://leetcode.com/problems/longest-substring-without-repeating-characters/',
      GeeksForGeeks: 'https://www.geeksforgeeks.org/length-of-the-longest-substring-without-repeating-characters/',
    },
    aliases: ['Longest unique substring'],
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'kth-largest-element-in-an-array',
    title: 'Kth Largest Element in an Array',
    difficulty: 'Medium',
    tags: ['Heap', 'Quickselect', 'Array'],
    companies: ['Amazon', 'Meta', 'Apple'],
    links: {
      LeetCode: 'https://leetcode.com/problems/kth-largest-element-in-an-array/',
      GeeksForGeeks: 'https://www.geeksforgeeks.org/kth-smallest-largest-element-in-unsorted-array/',
    },
    aliases: ['Kth largest element'],
    createdAt: now,
    updatedAt: now,
  },
]

const seedLists: QuestionList[] = [
  {
    id: 'dashboard',
    name: 'All Questions',
    description: 'A unified view across every imported and custom list.',
    questionIds: seedQuestions.map((question) => question.id),
    color: '#276ef1',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'neetcode-150',
    name: 'NeetCode 150',
    description: 'Focused interview preparation list with overlapping core patterns.',
    questionIds: [
      'two-sum',
      'valid-anagram',
      'contains-duplicate',
      'best-time-to-buy-and-sell-stock',
      'valid-parentheses',
      'merge-intervals',
      'longest-substring-without-repeating-characters',
      'kth-largest-element-in-an-array',
    ],
    color: '#19a974',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'striver-a2z',
    name: 'Striver A2Z',
    description: 'Broad DSA progression from fundamentals to advanced topics.',
    questionIds: [
      'two-sum',
      'contains-duplicate',
      'valid-parentheses',
      'merge-intervals',
      'kth-largest-element-in-an-array',
    ],
    color: '#f59e0b',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'favorites',
    name: 'Favorites',
    description: 'Auto-filled from questions marked as favorites.',
    questionIds: [],
    color: '#e11d48',
    createdAt: now,
    updatedAt: now,
  },
]

const defaultProgress = (): Progress => ({
  done: false,
  doneCount: 0,
  confidence: 'Low',
  favorite: false,
  notes: '',
})

export const createInitialState = (): TrackerState => {
  const questions = Object.fromEntries(seedQuestions.map((question) => [question.id, question]))
  const lists = Object.fromEntries(seedLists.map((list) => [list.id, list]))
  const progress = Object.fromEntries(
    seedQuestions.map((question) => [question.id, defaultProgress()]),
  )

  return {
    questions,
    lists,
    progress,
    settings: defaultSettings,
    activity: [],
    activeListId: 'dashboard',
  }
}

export const createProgress = defaultProgress
