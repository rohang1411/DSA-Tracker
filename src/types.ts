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

export type ThemePreference = 'system' | 'beige' | 'claude-dark' | 'black' | 'hacker' | 'minimal' | 'light' | 'dark'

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
  /**
   * Lists built from several files of one source (a company's `30 days`, `3 months`... files) keep every
   * file here, so Refresh can re-download them all and they sync as references.
   */
  parts?: SourcePart[]
}

/** One file (or sheet) that feeds a unified list, and the time window it stands for. */
export type SourcePart = {
  path?: string
  fileName?: string
  /** Key of the time window this file covers; absent when the file is not a window. */
  window?: string
}

/** A time window (or other variant) that questions in a list can be filtered by. */
export type WindowInfo = {
  /** Stable key, e.g. "30d", "3m", "1y", "all". */
  key: string
  /** Display label, e.g. "Last 30 days". */
  label: string
  /** Sort position: shorter windows first, "all time" last. */
  rank: number
}

/** Per-list facts about a question (frequency etc.). Progress is NOT stored here; it is global per question. */
export type ListEntry = {
  /** 0-based position of the row in the source list. */
  rank: number
  frequency?: number
  acceptance?: number
  /** Any other source columns, preserved verbatim by their original header. */
  extra?: Record<string, string>
  /**
   * Set on lists that have time windows: what the question looks like in each window it appears in.
   * The top-level rank/frequency/acceptance are those of the broadest window.
   */
  byWindow?: Record<string, WindowEntry>
}

export type WindowEntry = {
  rank: number
  frequency?: number
  acceptance?: number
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
  /** Legacy: one list per file used this for its single time window. Unified lists use `windows`. */
  period?: string
  /** Time windows questions can be filtered by (narrowest first). One list holds all of a source's windows. */
  windows?: WindowInfo[]
  /** Ids this list had before per-file lists were merged into it, so old links still open it. */
  legacyIds?: string[]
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
  /** Reported interview follow-ups the user has practised, by feed variation id. Merged key by key across devices. */
  followUps?: Record<string, FollowUpMark>
  /** Last local edit; used to merge progress between devices (newest wins per question). */
  updatedAt?: string
}

export type FollowUpMark = { done: boolean; updatedAt: string }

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
    status: 'idle' | 'needs-config' | 'needs-auth' | 'ready' | 'syncing' | 'synced' | 'error'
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
  /** Keys of the time windows the row belongs to when the source itself says so (a column or a tab). */
  windows?: string[]
  /** Unrecognised source columns, keyed by original header. */
  extra?: Record<string, string>
}
