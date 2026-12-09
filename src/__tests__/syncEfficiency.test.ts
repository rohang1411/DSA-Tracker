// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialState, createProgress } from '../data'
import { setGithubToken } from '../storage'
import { buildBundle, clearSyncCache, syncWithGithub } from '../sync'
import type { SyncBundle } from '../sync'
import type { SyncSettings, TrackerState } from '../types'
import { gitBlobSha } from '../github'

const settings: SyncSettings = { repo: 'me/data', path: 'p.json', branch: '', auto: true, status: 'idle', message: '' }

const encode = (bundle: SyncBundle) => btoa(unescape(encodeURIComponent(JSON.stringify(bundle))))

const stateWith = (id: string, at: string): TrackerState => {
  const state = createInitialState()
  return { ...state, progress: { [id]: { ...createProgress(), done: true, doneCount: 1, updatedAt: at } } }
}

/** A fake contents API with a single file, ETags, and optimistic locking on `sha`. */
const fakeRepo = (initial?: SyncBundle) => {
  let file = initial ? { bundle: initial, sha: 'sha-1', version: 1 } : undefined
  const log: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const headers = (init?.headers ?? {}) as Record<string, string>
      if (method === 'GET' && url.includes('/contents/')) {
        log.push(`GET ${headers['If-None-Match'] ? 'conditional' : 'plain'}`)
        if (!file) return new Response('{}', { status: 404 })
        const etag = `"v${file.version}"`
        if (headers['If-None-Match'] === etag) return new Response(null, { status: 304 })
        return new Response(JSON.stringify({ sha: file.sha, content: encode(file.bundle) }), { status: 200, headers: { etag } })
      }
      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { sha?: string; content: string }
        log.push('PUT')
        if (file && body.sha !== file.sha) return new Response('{}', { status: 409 })
        const version = (file?.version ?? 0) + 1
        file = { bundle: JSON.parse(decodeURIComponent(escape(atob(body.content)))) as SyncBundle, sha: `sha-${version}`, version }
        return new Response(JSON.stringify({ content: { sha: file.sha } }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    }),
  )
  return {
    log,
    get file() {
      return file
    },
    /** Simulates another device pushing. */
    external: (bundle: SyncBundle) => {
      const version = (file?.version ?? 0) + 1
      file = { bundle, sha: `sha-${version}`, version }
    },
  }
}

describe('GitHub sync request cost', () => {
  beforeEach(() => {
    window.localStorage.clear()
    clearSyncCache()
    setGithubToken('token')
    vi.unstubAllGlobals()
  })

  it('pushes an edit with one request once the remote version is known', async () => {
    const repo = fakeRepo()
    let state = stateWith('a', '2026-01-01T00:00:00Z')
    const run = (intent: 'edit' | 'pull') => syncWithGithub(settings, () => state, (next) => (state = next), intent)

    const first = await run('pull') // no file yet: 1 read (404 + repo check) and the creating push
    expect(first.pushed).toBe(true)

    state = { ...state, progress: { ...state.progress, b: { ...createProgress(), done: true, updatedAt: '2026-01-02T00:00:00Z' } } }
    repo.log.length = 0
    const second = await run('edit')
    expect(second).toMatchObject({ pushed: true, requests: 1 })
    expect(repo.log).toEqual(['PUT'])
    expect(Object.keys(repo.file!.bundle.progress).sort()).toEqual(['a', 'b'])
  })

  it('asks nothing when an edit changed nothing that matters', async () => {
    const repo = fakeRepo()
    let state = stateWith('a', '2026-01-01T00:00:00Z')
    await syncWithGithub(settings, () => state, (next) => (state = next), 'pull')
    repo.log.length = 0
    const outcome = await syncWithGithub(settings, () => state, (next) => (state = next), 'edit')
    expect(outcome).toMatchObject({ pushed: false, requests: 0 })
    expect(repo.log).toEqual([])
  })

  it('uses a conditional read that GitHub answers with 304 when nothing changed', async () => {
    const repo = fakeRepo(buildBundle(stateWith('a', '2026-01-01T00:00:00Z')))
    let state = stateWith('a', '2026-01-01T00:00:00Z')
    const run = () => syncWithGithub(settings, () => state, (next) => (state = next), 'pull')
    await run()
    expect(repo.log).toEqual(['GET plain'])
    repo.log.length = 0
    const again = await run()
    expect(repo.log).toEqual(['GET conditional'])
    expect(again).toMatchObject({ pulled: false, pushed: false, requests: 1 })
  })

  it('keeps its remote cache across page loads', async () => {
    const repo = fakeRepo(buildBundle(stateWith('a', '2026-01-01T00:00:00Z')))
    let state = stateWith('a', '2026-01-01T00:00:00Z')
    await syncWithGithub(settings, () => state, (next) => (state = next), 'pull')
    // A reload forgets memory but not localStorage.
    vi.resetModules()
    const fresh = await import('../sync')
    repo.log.length = 0
    await fresh.syncWithGithub(settings, () => state, (next) => (state = next), 'pull')
    expect(repo.log).toEqual(['GET conditional'])
  })

  it('falls back to pull, merge and push when another device got there first', async () => {
    const repo = fakeRepo()
    let state = stateWith('a', '2026-01-01T00:00:00Z')
    const run = (intent: 'edit' | 'pull') => syncWithGithub(settings, () => state, (next) => (state = next), intent)
    await run('pull')
    repo.external(buildBundle(stateWith('other', '2026-01-03T00:00:00Z')))
    state = { ...state, progress: { ...state.progress, b: { ...createProgress(), done: true, updatedAt: '2026-01-04T00:00:00Z' } } }
    repo.log.length = 0
    const outcome = await run('edit')
    expect(outcome.pushed).toBe(true)
    expect(repo.log).toEqual(['PUT', 'GET plain', 'PUT'])
    expect(Object.keys(repo.file!.bundle.progress).sort()).toEqual(['a', 'b', 'other'])
    expect(state.progress.other).toBeDefined()
  })
})

describe('gitBlobSha', () => {
  it('matches `git hash-object`', async () => {
    const bytes = new TextEncoder().encode('hello\n')
    // echo 'hello' | git hash-object --stdin
    expect(await gitBlobSha(bytes.buffer as ArrayBuffer)).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })
})
