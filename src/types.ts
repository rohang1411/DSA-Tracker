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

/** Where an imported list came from, so it can be refreshed and re-created on another device. */
export type ListSource = {
  kind: 'github' | 'file' | 'manual'
  /** Original URL the user pasted (GitHub imports). */
  url?: string
  /** `owner/repo` (GitHub imports). */
  repo?: string
  /** Branch, tag, or commit the file was read from. */
  ref?: string
  /** Path of the file inside the repo. */
  path?: string
  /** File name for uploaded files. */
  fileName?: string
}

/** Per-list facts about a question (frequency etc.). Progress is NOT stored here; it is global per question. */
export type ListEntry = {
  /** 0-based position of the row in the source list. */
  rank: number
  frequency?: number
  acceptance?: number
  /** Any other source columns, preserved verbatim by their original header. */
  extra?: Record<string, string>
}

export type QuestionList = {
  id: string
  name: string
  description: string
  questionIds: string[]
  color: string
  createdAt: string
  updatedAt: string
  /** Set for company-wise lists; the list appears under that company. */
  company?: string
  /** Time window or variant of the list, e.g. "Last 30 days" or "All time". */
  period?: string
  source?: ListSource
  /** When the source list was last changed upstream (git commit date, file modified time). */
  sourceUpdatedAt?: string
  importedAt?: string
  entries?: Record<string, ListEntry>
  /** Original column headers, in order, for display of preserved fields. */
  columns?: string[]
}

export type Progress = {
  done: boolean
  doneCount: number
  confidence: Confidence
  favorite: boolean
  /** Marked to be solved again. */
  redo?: boolean
  lastDoneAt?: string
  notes: string
  /** Last local edit; used to merge progress between devices (newest wins per question). */
  updatedAt?: string
}

export type Activity = {
  id: string
  questionId: string
  action: 'done' | 'reopened' | 'confidence' | 'favorite' | 'redo' | 'import' | 'notes'
  at: string
  detail: string
}

export type SyncSettings = {
  /** `owner/repo` of a private repo that stores progress JSON. */
  repo: string
  /** Path of the progress file in that repo. */
  path: string
  branch: string
  /** Pull on load/focus and push shortly after edits. */
  auto: boolean
  lastSyncedAt?: string
  status: 'idle' | 'syncing' | 'synced' | 'error'
  message: string
}

export type BackupSettings = {
  /** The user chose a backup file on this device (the file handle itself lives in IndexedDB). */
  enabled: boolean
  fileName?: string
  lastSavedAt?: string
  /** Runtime only; reset to `idle` on load. */
  status: 'idle' | 'saving' | 'saved' | 'needs-permission' | 'error'
  message: string
}

export type Settings = {
  theme: ThemePreference
  enabledPlatforms: Record<Platform, boolean>
  compactMode: boolean
  showSolvedInLists: boolean
  showDifficulty: boolean
  showTopics: boolean
  showNotes: boolean
  showFrequency: boolean
  /** Persisted only on this device; used for the GitHub sync target. */
  sync: SyncSettings
  /** Automatic backup to a file on this device (File System Access API). */
  backup: BackupSettings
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
  /** list id -> ISO time it was deleted; stops sync from resurrecting deleted lists. */
  deletedLists?: Record<string, string>
}

export type ImportedQuestion = {
  title: string
  difficulty?: Question['difficulty']
  tags?: string[]
  companies?: string[]
  links?: Partial<Record<Platform, string>>
  aliases?: string[]
  /** Occurrence score from the source list (scale differs per source). */
  frequency?: number
  acceptance?: number
  /** Section heading or sheet name the row appeared under. */
  section?: string
  /** Unrecognised source columns, keyed by original header. */
  extra?: Record<string, string>
}
