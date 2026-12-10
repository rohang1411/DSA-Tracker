import type { Activity, Progress, Question, QuestionList, TrackerState } from './types'

type TokenResponse = { access_token?: string; expires_in?: number | string; error?: string; error_description?: string }
type TokenClient = { requestAccessToken: (overrides?: { prompt?: string }) => void }

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string
            scope: string
            prompt?: string
            callback: (response: TokenResponse) => void
            error_callback?: (error: { type?: string; message?: string }) => void
          }) => TokenClient
        }
      }
    }
  }
}

const sheets = ['questions', 'lists', 'list_questions', 'progress', 'settings', 'activity']
const sheetsScope = 'https://www.googleapis.com/auth/spreadsheets'
const clientId = () => import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined

export const extractSpreadsheetId = (url: string) =>
  url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1] ?? url.match(/^[a-zA-Z0-9-_]{20,}$/)?.[0] ?? ''

// ---------------------------------------------------------------------------------------------
// Authorization
//
// Google's browser sign-in hands out an access token that lasts one hour and cannot be refreshed
// without a popup. Two rules keep that from turning into "asked to sign in again and again":
//   1. The token is kept (memory + sessionStorage, never in tracker state or exports) and reused until it is
//      about to expire. It is NOT requested again for every sync.
//   2. Only a click may open a Google window. Background (auto) syncs never do: when the token has
//      expired they stop and wait for the user to press "Connect and sync".
// ---------------------------------------------------------------------------------------------

export type GoogleAuthCode = 'not-configured' | 'needs-auth' | 'popup-blocked' | 'popup-closed' | 'denied' | 'failed'

export class GoogleAuthError extends Error {
  code: GoogleAuthCode
  constructor(code: GoogleAuthCode, message: string) {
    super(message)
    this.code = code
  }
}

const tokenKey = 'dsa-tracker:google-token'
/** Refresh a little early so a request never starts with a token that dies mid-way. */
const EXPIRY_MARGIN_MS = 60_000
const AUTH_TIMEOUT_MS = 120_000

type StoredToken = { token: string; expiresAt: number }
let memoryToken: StoredToken | null = null
let tokenClient: TokenClient | null = null
let pending: { resolve: (token: string) => void; reject: (error: Error) => void } | null = null
let inflight: Promise<string> | null = null

const readStored = (): StoredToken | null => {
  if (memoryToken) return memoryToken
  try {
    const raw = window.sessionStorage.getItem(tokenKey)
    const parsed = raw ? (JSON.parse(raw) as StoredToken) : null
    if (parsed?.token && typeof parsed.expiresAt === 'number') memoryToken = parsed
  } catch {
    // Unreadable storage just means "sign in again".
  }
  return memoryToken
}

const storeToken = (value: StoredToken | null) => {
  memoryToken = value
  try {
    if (value) window.sessionStorage.setItem(tokenKey, JSON.stringify(value))
    else window.sessionStorage.removeItem(tokenKey)
  } catch {
    // Memory copy is enough for this tab.
  }
}

/** A token that is still good for a while, or null. Never opens anything. */
export const getCachedGoogleToken = () => {
  const stored = readStored()
  return stored && stored.expiresAt - EXPIRY_MARGIN_MS > Date.now() ? stored.token : null
}

export const clearGoogleToken = () => storeToken(null)

const loadGoogleIdentity = () =>
  new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve()
      return
    }

    const fail = () => reject(new GoogleAuthError('failed', 'Google sign-in could not load. Check your connection or ad blocker.'))
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', fail, { once: true })
      return
    }

    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.dataset.googleIdentity = 'true'
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      fail()
    }
    document.head.appendChild(script)
  })

const settle = (outcome: { token: string } | { error: Error }) => {
  const current = pending
  pending = null
  if (!current) return
  if ('token' in outcome) current.resolve(outcome.token)
  else current.reject(outcome.error)
}

const getTokenClient = (id: string) => {
  if (tokenClient) return tokenClient
  tokenClient =
    window.google?.accounts.oauth2.initTokenClient({
      client_id: id,
      scope: sheetsScope,
      // No `prompt` value: Google shows the account chooser and consent only when it has to. Forcing
      // "select_account consent" made every request look like a first-time sign-in.
      callback: (response) => {
        if (response.error || !response.access_token) {
          settle({
            error: new GoogleAuthError(response.error === 'access_denied' ? 'denied' : 'failed', response.error_description ?? response.error ?? 'Google authorization failed.'),
          })
          return
        }
        const seconds = Number(response.expires_in) || 3600
        storeToken({ token: response.access_token, expiresAt: Date.now() + seconds * 1000 })
        settle({ token: response.access_token })
      },
      error_callback: (error) =>
        settle({
          error:
            error.type === 'popup_failed_to_open'
              ? new GoogleAuthError('popup-blocked', 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.')
              : error.type === 'popup_closed'
                ? new GoogleAuthError('popup-closed', 'The Google sign-in window was closed before it finished.')
                : new GoogleAuthError('failed', error.message ?? 'Google sign-in failed.'),
        }),
    }) ?? null
  if (!tokenClient) throw new GoogleAuthError('failed', 'Google sign-in is not available.')
  return tokenClient
}

/**
 * Returns a usable access token. With `interactive: false` it only ever reuses the stored one (and says
 * "needs-auth" when there is none); with `interactive: true` it may open Google's window, so call it from a click.
 */
export const getGoogleAccessToken = async ({ interactive }: { interactive: boolean }): Promise<string> => {
  const id = clientId()
  if (!id) throw new GoogleAuthError('not-configured', 'Set VITE_GOOGLE_CLIENT_ID in .env.local to enable Google Sheets sync.')

  const cached = getCachedGoogleToken()
  if (cached) return cached
  if (!interactive) throw new GoogleAuthError('needs-auth', 'Your Google sign-in has expired. Press "Connect and sync" to continue; no account choice is needed.')

  // One sign-in window at a time, however many callers ask.
  if (inflight) return inflight
  inflight = (async () => {
    await loadGoogleIdentity()
    const client = getTokenClient(id)
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        settle({ error: new GoogleAuthError('popup-closed', 'Google sign-in timed out. Try again.') })
      }, AUTH_TIMEOUT_MS)
      pending = {
        resolve: (token) => {
          clearTimeout(timer)
          resolve(token)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      }
      client.requestAccessToken({ prompt: '' })
    })
  })().finally(() => {
    inflight = null
  })
  return inflight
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
  ['id', 'name', 'description', 'color', 'updatedAt', 'company', 'windows', 'source', 'sourceUpdatedAt'],
  ...Object.values(lists).map((list) => [
    list.id,
    list.name,
    list.description,
    list.color,
    list.updatedAt,
    list.company ?? '',
    list.windows?.map((item) => item.label).join(', ') ?? list.period ?? '',
    list.source?.url ?? list.source?.fileName ?? '',
    list.sourceUpdatedAt ?? '',
  ]),
]

const listQuestionsRows = (lists: Record<string, QuestionList>) => [
  ['listId', 'questionId', 'windows'],
  ...Object.values(lists).flatMap((list) =>
    list.questionIds.map((questionId) => [
      list.id,
      questionId,
      Object.keys(list.entries?.[questionId]?.byWindow ?? {})
        .map((key) => list.windows?.find((item) => item.key === key)?.label ?? key)
        .join(', '),
    ]),
  ),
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

  if (response.status === 401) {
    // The token was revoked or expired early: forget it so the next click signs in once, instead of retrying a dead token.
    clearGoogleToken()
    throw new GoogleAuthError('needs-auth', 'Google rejected the saved sign-in. Press "Connect and sync" to sign in again.')
  }
  if (!response.ok) {
    const text = await response.text()
    let message = text
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text
    } catch {
      // Not JSON; use the raw text.
    }
    throw new Error(message || `Google Sheets request failed with ${response.status}.`)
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

/**
 * Writes the tracker to the spreadsheet. `interactive` must be true only when a person just clicked: it is
 * the one case where Google's sign-in window may open. Automatic syncs pass false and reuse the saved token.
 */
export const syncTrackerToGoogleSheets = async (state: TrackerState, spreadsheetId: string, options: { interactive: boolean }) => {
  if (!spreadsheetId) {
    throw new Error('Paste a valid Google Sheets link first.')
  }

  const token = await getGoogleAccessToken(options)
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
