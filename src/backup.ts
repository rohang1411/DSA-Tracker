/**
 * Automatic file backup using the File System Access API (Chrome, Edge and other Chromium browsers).
 *
 * The user picks a file once. From then on every change is written to it in the background, and on
 * start-up the app reads it back and merges anything newer. Put the file in a synced folder (OneDrive,
 * Dropbox, iCloud Drive, Google Drive) and it doubles as cross-device sync with no account or token.
 *
 * The file handle cannot live in localStorage, so it is kept in IndexedDB. Browsers may ask the user to
 * re-grant write permission after a restart; that needs a click, so the UI shows a "Reconnect" button
 * instead of failing silently.
 *
 * What is written is the same sync bundle used everywhere else (progress, list definitions, deletion
 * markers; GitHub lists as references), so the file stays small and restoring it reuses the merge logic.
 */

type Permission = 'granted' | 'denied' | 'prompt'

export type BackupHandle = {
  name: string
  queryPermission: (options: { mode: 'readwrite' }) => Promise<Permission>
  requestPermission: (options: { mode: 'readwrite' }) => Promise<Permission>
  getFile: () => Promise<File>
  createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>
}

type PickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName?: string
    types?: { description: string; accept: Record<string, string[]> }[]
  }) => Promise<BackupHandle>
}

export const backupSupported = () => typeof window !== 'undefined' && typeof (window as PickerWindow).showSaveFilePicker === 'function'

const DB = 'dsa-tracker'
const STORE = 'handles'
const KEY = 'backup-file'

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const withStore = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

export const loadBackupHandle = async (): Promise<BackupHandle | undefined> => {
  if (!backupSupported() || typeof indexedDB === 'undefined') return undefined
  try {
    return (await withStore('readonly', (store) => store.get(KEY))) as BackupHandle | undefined
  } catch {
    return undefined
  }
}

export const forgetBackupHandle = async () => {
  try {
    await withStore('readwrite', (store) => store.delete(KEY))
  } catch {
    // Nothing stored; fine.
  }
}

/** Opens the browser's save dialog. Choosing an existing file keeps it; the app merges before it overwrites. */
export const chooseBackupFile = async (): Promise<BackupHandle> => {
  const picker = (window as PickerWindow).showSaveFilePicker
  if (!picker) throw new Error('This browser cannot write to files. Use Chrome or Edge, or GitHub sync.')
  const handle = await picker.call(window, {
    suggestedName: 'dsa-tracker-progress.json',
    types: [{ description: 'DSA Tracker progress', accept: { 'application/json': ['.json'] } }],
  })
  await withStore('readwrite', (store) => store.put(handle, KEY))
  return handle
}

/** `ask` must be called from a click: browsers only show the permission prompt for a user gesture. */
export const backupPermission = async (handle: BackupHandle, ask: boolean): Promise<Permission> => {
  try {
    const current = await handle.queryPermission({ mode: 'readwrite' })
    if (current === 'granted' || !ask) return current
    return await handle.requestPermission({ mode: 'readwrite' })
  } catch {
    return 'denied'
  }
}

export const readBackupText = async (handle: BackupHandle) => {
  const text = await (await handle.getFile()).text()
  return text.trim() ? text : undefined
}

/** `createWritable` writes to a temporary copy and swaps it in on close, so a crash never leaves half a file. */
export const writeBackupText = async (handle: BackupHandle, text: string) => {
  const writable = await handle.createWritable()
  await writable.write(text)
  await writable.close()
}

/** Asks the browser not to evict this site's storage under disk pressure. Best effort, no prompt in most browsers. */
export const requestPersistentStorage = async () => {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist()
    return Boolean(await navigator.storage?.persisted?.())
  } catch {
    return false
  }
}
