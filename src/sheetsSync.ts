import type { Activity, Progress, Question, QuestionList, TrackerState } from './types'

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string
            scope: string
            prompt?: string
            callback: (response: { access_token?: string; error?: string }) => void
          }) => { requestAccessToken: () => void }
        }
      }
    }
  }
}

const sheets = ['questions', 'lists', 'list_questions', 'progress', 'settings', 'activity']
const sheetsScope = 'https://www.googleapis.com/auth/spreadsheets'
const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined

export const extractSpreadsheetId = (url: string) =>
  url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1] ?? url.match(/^[a-zA-Z0-9-_]{20,}$/)?.[0] ?? ''

const loadGoogleIdentity = () =>
  new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve()
      return
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('Google Identity failed to load.')), {
        once: true,
      })
      return
    }

    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.dataset.googleIdentity = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Google Identity failed to load.'))
    document.head.appendChild(script)
  })

const requestAccessToken = async () => {
  if (!clientId) {
    throw new Error('Set VITE_GOOGLE_CLIENT_ID in .env.local to enable Google Sheets sync.')
  }

  await loadGoogleIdentity()

  return new Promise<string>((resolve, reject) => {
    const tokenClient = window.google?.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: sheetsScope,
      prompt: 'select_account consent',
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error ?? 'Google authorization failed.'))
          return
        }
        resolve(response.access_token)
      },
    })

    tokenClient?.requestAccessToken()
  })
}

const csvSafe = (value: unknown) => String(value ?? '')

const questionsRows = (questions: Record<string, Question>) => [
  ['id', 'title', 'difficulty', 'topics', 'companies', 'aliases', 'links', 'updatedAt'],
  ...Object.values(questions).map((question) => [
    question.id,
    question.title,
    question.difficulty,
    question.tags.join(', '),
    (question.companies ?? []).join(', '),
    question.aliases.join(', '),
    JSON.stringify(question.links),
    question.updatedAt,
  ]),
]

const listsRows = (lists: Record<string, QuestionList>) => [
  ['id', 'name', 'description', 'color', 'updatedAt', 'company', 'period', 'source', 'sourceUpdatedAt'],
  ...Object.values(lists).map((list) => [
    list.id,
    list.name,
    list.description,
    list.color,
    list.updatedAt,
    list.company ?? '',
    list.period ?? '',
    list.source?.url ?? list.source?.fileName ?? '',
    list.sourceUpdatedAt ?? '',
  ]),
]

const listQuestionsRows = (lists: Record<string, QuestionList>) => [
  ['listId', 'questionId'],
  ...Object.values(lists).flatMap((list) => list.questionIds.map((questionId) => [list.id, questionId])),
]

const progressRows = (progress: Record<string, Progress>) => [
  ['questionId', 'done', 'doneCount', 'confidence', 'favorite', 'lastDoneAt', 'notes', 'redo', 'updatedAt'],
  ...Object.entries(progress).map(([questionId, item]) => [
    questionId,
    item.done,
    item.doneCount,
    item.confidence,
    item.favorite,
    item.lastDoneAt ?? '',
    item.notes,
    item.redo ?? false,
    item.updatedAt ?? '',
  ]),
]

const settingsRows = (state: TrackerState) => [
  ['key', 'value'],
  ['settings', JSON.stringify(state.settings)],
]

const activityRows = (activity: Activity[]) => [
  ['id', 'questionId', 'action', 'at', 'detail'],
  ...activity.map((item) => [item.id, item.questionId, item.action, item.at, item.detail]),
]

const stateToValueRanges = (state: TrackerState) => [
  { range: 'questions!A1', values: questionsRows(state.questions) },
  { range: 'lists!A1', values: listsRows(state.lists) },
  { range: 'list_questions!A1', values: listQuestionsRows(state.lists) },
  { range: 'progress!A1', values: progressRows(state.progress) },
  { range: 'settings!A1', values: settingsRows(state) },
  { range: 'activity!A1', values: activityRows(state.activity) },
].map((range) => ({
  ...range,
  values: range.values.map((row) => row.map(csvSafe)),
}))

const sheetsFetch = async (url: string, token: string, init?: RequestInit) => {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `Google Sheets request failed with ${response.status}.`)
  }

  return response
}

const ensureSheets = async (spreadsheetId: string, token: string) => {
  const metadata = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
    token,
  ).then((response) => response.json() as Promise<{ sheets?: { properties: { title: string } }[] }>)

  const existing = new Set(metadata.sheets?.map((sheet) => sheet.properties.title) ?? [])
  const missing = sheets.filter((sheet) => !existing.has(sheet))
  if (!missing.length) return

  await sheetsFetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, token, {
    method: 'POST',
    body: JSON.stringify({
      requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
    }),
  })
}

export const syncTrackerToGoogleSheets = async (state: TrackerState, spreadsheetId: string) => {
  if (!spreadsheetId) {
    throw new Error('Paste a valid Google Sheets link first.')
  }

  const token = await requestAccessToken()
  await ensureSheets(spreadsheetId, token)

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: sheets.map((sheet) => `${sheet}!A:Z`),
      }),
    },
  )

  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: stateToValueRanges(state),
      }),
    },
  )
}
