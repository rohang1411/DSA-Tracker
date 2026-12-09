// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialState } from '../data'

type Config = {
  client_id: string
  scope: string
  prompt?: string
  callback: (response: { access_token?: string; expires_in?: number; error?: string }) => void
  error_callback?: (error: { type?: string }) => void
}

/** A stand-in for Google Identity Services that records every window it would have opened. */
const installGoogle = (behave: (config: Config) => void = (config) => config.callback({ access_token: 'token-1', expires_in: 3600 })) => {
  const opened = vi.fn()
  const configs: Config[] = []
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient: (config: Config) => {
          configs.push(config)
          return {
            requestAccessToken: (overrides?: { prompt?: string }) => {
              opened(overrides)
              behave(config)
            },
          }
        },
      },
    },
  } as unknown as typeof window.google
  return { opened, configs }
}

const load = async () => {
  vi.resetModules()
  return import('../sheetsSync')
}

beforeEach(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-id')
  window.sessionStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  delete window.google
})

describe('Google sign-in', () => {
  it('signs in once and reuses the token instead of asking again for every sync', async () => {
    const { opened } = installGoogle()
    const { getGoogleAccessToken } = await load()
    expect(await getGoogleAccessToken({ interactive: true })).toBe('token-1')
    expect(await getGoogleAccessToken({ interactive: true })).toBe('token-1')
    expect(await getGoogleAccessToken({ interactive: false })).toBe('token-1')
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('does not force the account chooser and consent screen on every request', async () => {
    const { opened, configs } = installGoogle()
    const { getGoogleAccessToken } = await load()
    await getGoogleAccessToken({ interactive: true })
    expect(configs[0].prompt).toBeUndefined()
    expect(opened).toHaveBeenCalledWith({ prompt: '' })
    expect(JSON.stringify(configs[0])).not.toContain('select_account')
  })

  it('never opens a window for a background sync', async () => {
    const { opened } = installGoogle()
    const { getGoogleAccessToken, GoogleAuthError } = await load()
    await expect(getGoogleAccessToken({ interactive: false })).rejects.toMatchObject({ code: 'needs-auth' })
    await expect(getGoogleAccessToken({ interactive: false })).rejects.toBeInstanceOf(GoogleAuthError)
    expect(opened).not.toHaveBeenCalled()
  })

  it('treats an expired token as expired: background stops, a click signs in once more', async () => {
    vi.useFakeTimers()
    const { opened } = installGoogle()
    const { getGoogleAccessToken } = await load()
    await getGoogleAccessToken({ interactive: true })
    vi.advanceTimersByTime(58 * 60_000)
    expect(await getGoogleAccessToken({ interactive: false })).toBe('token-1')
    vi.advanceTimersByTime(3 * 60_000)
    await expect(getGoogleAccessToken({ interactive: false })).rejects.toMatchObject({ code: 'needs-auth' })
    await getGoogleAccessToken({ interactive: true })
    expect(opened).toHaveBeenCalledTimes(2)
  })

  it('survives a page reload within the hour (token kept for the tab only)', async () => {
    const first = installGoogle()
    const a = await load()
    await a.getGoogleAccessToken({ interactive: true })
    expect(first.opened).toHaveBeenCalledTimes(1)
    const b = await load()
    expect(await b.getGoogleAccessToken({ interactive: false })).toBe('token-1')
    expect(window.localStorage.getItem('dsa-tracker:google-token')).toBeNull()
  })

  it('opens one window however many callers ask at once', async () => {
    let finish: (() => void) | undefined
    const { opened } = installGoogle((config) => {
      finish = () => config.callback({ access_token: 'late', expires_in: 3600 })
    })
    const { getGoogleAccessToken } = await load()
    const calls = [getGoogleAccessToken({ interactive: true }), getGoogleAccessToken({ interactive: true }), getGoogleAccessToken({ interactive: true })]
    await vi.waitFor(() => expect(finish).toBeDefined())
    finish?.()
    expect(await Promise.all(calls)).toEqual(['late', 'late', 'late'])
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('reports a blocked pop-up or a closed window clearly, and recovers on the next try', async () => {
    let mode: 'blocked' | 'closed' | 'ok' = 'blocked'
    installGoogle((config) => {
      if (mode === 'blocked') config.error_callback?.({ type: 'popup_failed_to_open' })
      else if (mode === 'closed') config.error_callback?.({ type: 'popup_closed' })
      else config.callback({ access_token: 'fine', expires_in: 3600 })
    })
    const { getGoogleAccessToken } = await load()
    await expect(getGoogleAccessToken({ interactive: true })).rejects.toMatchObject({ code: 'popup-blocked' })
    mode = 'closed'
    await expect(getGoogleAccessToken({ interactive: true })).rejects.toMatchObject({ code: 'popup-closed' })
    mode = 'ok'
    expect(await getGoogleAccessToken({ interactive: true })).toBe('fine')
  })

  it('maps a refusal to "denied" and gives up instead of hanging when Google never answers', async () => {
    vi.useFakeTimers()
    installGoogle((config) => config.callback({ error: 'access_denied' }))
    const { getGoogleAccessToken } = await load()
    await expect(getGoogleAccessToken({ interactive: true })).rejects.toMatchObject({ code: 'denied' })

    installGoogle(() => undefined)
    const again = await load()
    const waiting = again.getGoogleAccessToken({ interactive: true })
    const check = expect(waiting).rejects.toMatchObject({ code: 'popup-closed' })
    await vi.advanceTimersByTimeAsync(121_000)
    await check
  })

  it('needs a client id', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '')
    installGoogle()
    const { getGoogleAccessToken } = await load()
    await expect(getGoogleAccessToken({ interactive: true })).rejects.toMatchObject({ code: 'not-configured' })
  })
})

describe('Google Sheets writes', () => {
  const okFetch = () =>
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ sheets: ['questions', 'lists', 'list_questions', 'progress', 'settings', 'activity'].map((title) => ({ properties: { title } })) }),
      text: async () => '',
      url,
    }))

  it('syncs twice with a single sign-in', async () => {
    const { opened } = installGoogle()
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { syncTrackerToGoogleSheets } = await load()
    const state = createInitialState()
    await syncTrackerToGoogleSheets(state, 'sheet-id', { interactive: true })
    await syncTrackerToGoogleSheets(state, 'sheet-id', { interactive: false })
    expect(opened).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(6)
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ Authorization: 'Bearer token-1' })
  })

  it('forgets a token Google rejects, so the next click signs in again instead of retrying a dead token', async () => {
    const { opened } = installGoogle()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, text: async () => '{}' })))
    const { syncTrackerToGoogleSheets, getCachedGoogleToken } = await load()
    await expect(syncTrackerToGoogleSheets(createInitialState(), 'sheet-id', { interactive: true })).rejects.toMatchObject({ code: 'needs-auth' })
    expect(getCachedGoogleToken()).toBeNull()
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('an automatic sync with no sign-in fails fast without touching the network', async () => {
    const { opened } = installGoogle()
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { syncTrackerToGoogleSheets } = await load()
    await expect(syncTrackerToGoogleSheets(createInitialState(), 'sheet-id', { interactive: false })).rejects.toMatchObject({ code: 'needs-auth' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
  })
})
