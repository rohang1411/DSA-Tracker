export type Confidence =
  | 'Low'
  | 'Medium'
  | 'Confident'
  | 'Can write with my eyes closed'

export type Platform =
  | 'LeetCode'
  | 'GeeksForGeeks'
  | 'InterviewBit'
  | 'CodeChef'
  | 'Codeforces'
  | 'HackerRank'
  | 'HackerEarth'
  | 'NeetCode'

export type ThemePreference = 'system' | 'beige' | 'black' | 'hacker' | 'minimal' | 'light' | 'dark'

export type Question = {
  id: string
  title: string
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Unknown'
  tags: string[]
  companies: string[]
  links: Partial<Record<Platform, string>>
  aliases: string[]
  createdAt: string
  updatedAt: string
}

export type QuestionList = {
  id: string
  name: string
  description: string
  questionIds: string[]
  color: string
  createdAt: string
  updatedAt: string
}

export type Progress = {
  done: boolean
  doneCount: number
  confidence: Confidence
  favorite: boolean
  lastDoneAt?: string
  notes: string
}

export type Activity = {
  id: string
  questionId: string
  action: 'done' | 'reopened' | 'confidence' | 'favorite' | 'import' | 'notes'
  at: string
  detail: string
}

export type Settings = {
  theme: ThemePreference
  enabledPlatforms: Record<Platform, boolean>
  compactMode: boolean
  showSolvedInLists: boolean
  showDifficulty: boolean
  showTopics: boolean
  showNotes: boolean
  googleSheets: {
    spreadsheetUrl: string
    spreadsheetId: string
    enabled: boolean
    lastSyncedAt?: string
    status: 'idle' | 'needs-config' | 'ready' | 'syncing' | 'synced' | 'error'
    message: string
  }
}

export type TrackerState = {
  questions: Record<string, Question>
  lists: Record<string, QuestionList>
  progress: Record<string, Progress>
  activity: Activity[]
  settings: Settings
  activeListId: string
}

export type ImportedQuestion = {
  title: string
  difficulty?: Question['difficulty']
  tags?: string[]
  companies?: string[]
  links?: Partial<Record<Platform, string>>
  aliases?: string[]
}
