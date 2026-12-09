import type { Confidence, Platform, Progress, QuestionList, Settings, TrackerState } from './types'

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
  showFrequency: true,
  sync: {
    repo: '',
    path: 'dsa-tracker/progress.json',
    branch: '',
    auto: true,
    status: 'idle',
    message: 'Not connected. Add a private repo and a token to sync between devices.',
  },
  backup: {
    enabled: false,
    status: 'idle',
    message: 'Not set up. Pick a file once and every change is saved to it automatically.',
  },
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

const now = () => new Date().toISOString()

const baseLists = (): QuestionList[] => [
  {
    id: 'dashboard',
    name: 'All Questions',
    description: 'A unified view across every imported and custom list.',
    questionIds: [],
    color: '#276ef1',
    createdAt: now(),
    updatedAt: now(),
  },
  {
    id: 'favorites',
    name: 'Favorites',
    description: 'Auto-filled from questions marked as favorites.',
    questionIds: [],
    color: '#e11d48',
    createdAt: now(),
    updatedAt: now(),
  },
]

const defaultProgress = (): Progress => ({
  done: false,
  doneCount: 0,
  confidence: 'Low',
  favorite: false,
  redo: false,
  notes: '',
})

export const createInitialState = (): TrackerState => ({
  questions: {},
  lists: Object.fromEntries(baseLists().map((list) => [list.id, list])),
  progress: {},
  settings: structuredClone(defaultSettings),
  activity: [],
  activeListId: 'dashboard',
  deletedLists: {},
})

export const createProgress = defaultProgress

/**
 * One rule keeps a question's numbers consistent: it is done exactly when it has been solved at least once.
 * Older versions let "untick" keep the solve count, leaving records that were "not done" with N solves.
 * Returns the same object when nothing needed fixing, so identity-based change detection stays cheap.
 */
export const normalizeProgress = (progress: Progress): Progress => {
  const count = Number.isFinite(progress.doneCount) ? Math.max(0, Math.floor(progress.doneCount)) : 0
  const confidence = confidenceLevels.includes(progress.confidence) ? progress.confidence : 'Low'
  const done = Boolean(progress.done)
  const doneCount = done ? Math.max(1, count) : 0
  const lastDoneAt = done ? progress.lastDoneAt : undefined
  if (done === progress.done && doneCount === progress.doneCount && confidence === progress.confidence && lastDoneAt === progress.lastDoneAt) return progress
  return { ...progress, done, doneCount, confidence, lastDoneAt }
}

export const normalizeProgressMap = (map: Record<string, Progress>) => {
  let changed = false
  const next: Record<string, Progress> = {}
  Object.entries(map).forEach(([id, value]) => {
    const fixed = normalizeProgress(value)
    if (fixed !== value) changed = true
    next[id] = fixed
  })
  return changed ? next : map
}
