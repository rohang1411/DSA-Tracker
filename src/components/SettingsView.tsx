import { useRef, useState } from 'react'
import clsx from 'clsx'
import { Cloud, Download, FileCheck2, Moon, MoonStar, Palette, RotateCcw, Save, Sparkles, Sun, Terminal, Upload, X } from 'lucide-react'
import { platforms } from '../data'
import { extractSpreadsheetId } from '../sheetsSync'
import { getGithubToken } from '../storage'
import { syncConfigured } from '../sync'
import { formatDate, platformMeta } from '../ui'
import type { Platform, ThemePreference, TrackerState } from '../types'

type ThemeOption = { id: ThemePreference; name: string; description: string; icon: typeof Sparkles; preview: string }

const themeOptions: ThemeOption[] = [
  { id: 'beige', name: 'Claude', description: 'Warm paper, serif titles, soft rounded surfaces', icon: Sparkles, preview: 'beige' },
  { id: 'claude-dark', name: 'Claude Dark', description: 'Claude in dark mode: warm charcoal, cream text, terracotta accent', icon: MoonStar, preview: 'claude-dark' },
  { id: 'black', name: 'Midnight', description: 'OLED black, compact rows, crisp glowing focus', icon: Moon, preview: 'black' },
  { id: 'hacker', name: 'Terminal', description: 'Monospace, bracketed buttons, block progress bars', icon: Terminal, preview: 'hacker' },
  { id: 'minimal', name: 'Minimal', description: 'Ink on paper, hairline rules, underlined fields', icon: Palette, preview: 'minimal' },
  { id: 'system', name: 'System', description: 'Claude by day, Midnight by night', icon: Sun, preview: 'beige' },
]

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />
}

function ToggleRow({ title, text, checked, onChange }: { title: string; text?: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className="set-row">
      <div>
        <strong>{title}</strong>
        {text && <span>{text}</span>}
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  )
}

export type BackupControls = {
  supported: boolean
  storagePersisted: boolean | null
  choose: () => void
  reconnect: () => void
  stop: () => void
  saveNow: () => void
}

type Props = {
  state: TrackerState
  updateSettings: (settings: Partial<TrackerState['settings']>) => void
  setPlatformEnabled: (platform: Platform, enabled: boolean) => void
  exportData: () => void
  exportProgress: () => void
  importProgressFile: (file: File) => Promise<void>
  restoreDefaults: () => void
  updateGoogleSheetsSettings: (settings: Partial<TrackerState['settings']['googleSheets']>) => void
  runSheetsSync: () => void
  updateSyncSettings: (settings: Partial<TrackerState['settings']['sync']>) => void
  connectSync: (repo: string, token: string) => Promise<void>
  disconnectSync: () => void
  syncNow: () => void
  backup: BackupControls
  notify: (title: string, message: string) => void
}

const tone = (status: string) =>
  status === 'synced' || status === 'saved' ? 'ok' : status === 'error' ? 'bad' : status === 'needs-permission' ? 'warn' : ''

export function SettingsView({
  state,
  updateSettings,
  setPlatformEnabled,
  exportData,
  exportProgress,
  importProgressFile,
  restoreDefaults,
  updateGoogleSheetsSettings,
  runSheetsSync,
  updateSyncSettings,
  connectSync,
  disconnectSync,
  syncNow,
  backup,
  notify,
}: Props) {
  const s = state.settings
  const sync = s.sync
  const file = s.backup
  const googleSheets = s.googleSheets
  const [repoDraft, setRepoDraft] = useState(sync.repo)
  const [tokenDraft, setTokenDraft] = useState(getGithubToken)
  const [showSync, setShowSync] = useState(false)
  const progressInput = useRef<HTMLInputElement>(null)
  const connected = syncConfigured(sync)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="sub">Your progress saves itself. Nothing here needs to be exported by hand.</p>
        </div>
      </header>

      <div className="settings">
        <section className="set-section" aria-labelledby="set-appearance">
          <h2 id="set-appearance">Appearance</h2>
          <p>Each theme changes layout density, shapes, typography and how controls respond, not just colour.</p>
          <div className="theme-grid stagger" role="radiogroup" aria-label="Theme">
            {themeOptions.map((theme) => {
              const active = s.theme === theme.id || (theme.id === 'beige' && s.theme === 'light') || (theme.id === 'black' && s.theme === 'dark')
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-theme={theme.preview}
                  className={clsx('theme-card', active && 'active')}
                  key={theme.id}
                  onClick={() => updateSettings({ theme: theme.id })}
                >
                  <span className="theme-preview" aria-hidden>
                    <span className="side">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="main">
                      <b />
                      <i />
                      <em />
                    </span>
                  </span>
                  <strong>{theme.name}</strong>
                  <span>{theme.description}</span>
                </button>
              )
            })}
          </div>
        </section>

        <section className="set-section" aria-labelledby="set-data">
          <h2 id="set-data">Saving and backup</h2>
          <p>Three layers protect your progress, and all of them run on their own.</p>

          <div className="set-row">
            <div>
              <strong>This browser</strong>
              <span>
                Every change is saved immediately.{' '}
                {backup.storagePersisted === true
                  ? 'The browser has agreed not to clear this data under storage pressure.'
                  : backup.storagePersisted === false
                    ? 'The browser may clear this data if the disk fills up, so keep a file backup or GitHub sync on too.'
                    : ''}
              </span>
            </div>
            <span className="status-pill ok">
              <i />
              Always on
            </span>
          </div>

          <div className="set-row">
            <div>
              <strong>Backup file on this computer</strong>
              <span>
                {backup.supported
                  ? file.enabled
                    ? `${file.fileName ?? 'Backup file'}: ${file.message}${file.lastSavedAt ? ` Last saved ${formatDate(file.lastSavedAt)}.` : ''}`
                    : 'Pick a file once and every change is written to it in the background. Put it in OneDrive, Dropbox or iCloud Drive and it also syncs between your computers.'
                  : 'Needs Chrome, Edge or another Chromium browser. Use GitHub sync below in this browser.'}
              </span>
            </div>
            <div className="set-actions">
              {file.enabled && <span className={clsx('status-pill', tone(file.status))}><i />{file.status === 'needs-permission' ? 'Needs permission' : file.status === 'saving' ? 'Saving' : file.status === 'error' ? 'Error' : 'Saved'}</span>}
              {backup.supported && !file.enabled && (
                <button type="button" className="btn btn-primary" onClick={backup.choose}>
                  <FileCheck2 size={16} />
                  Choose file
                </button>
              )}
              {file.enabled && file.status === 'needs-permission' && (
                <button type="button" className="btn btn-primary" onClick={backup.reconnect}>
                  Allow access
                </button>
              )}
              {file.enabled && (
                <>
                  <button type="button" className="btn" onClick={backup.saveNow}>
                    Save now
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={backup.stop}>
                    Stop
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="set-row">
            <div>
              <strong>GitHub sync</strong>
              <span>
                {connected
                  ? `${sync.repo}: ${sync.message}${sync.lastSyncedAt ? ` Last synced ${formatDate(sync.lastSyncedAt)}.` : ''}`
                  : 'Keeps progress in a private repo of yours so localhost and your GitHub Pages site stay in step.'}
              </span>
            </div>
            <div className="set-actions">
              {connected && <span className={clsx('status-pill', tone(sync.status))}><i />{sync.status === 'synced' ? 'Synced' : sync.status === 'syncing' ? 'Syncing' : sync.status === 'error' ? 'Error' : 'Idle'}</span>}
              {connected && (
                <button type="button" className="btn" onClick={syncNow}>
                  <Cloud size={16} />
                  Sync now
                </button>
              )}
              <button type="button" className={clsx('btn', showSync && 'is-on')} onClick={() => setShowSync(!showSync)}>
                {connected ? 'Edit' : 'Set up'}
              </button>
            </div>
          </div>

          {showSync && (
            <>
              <div className="set-form">
                <label className="field-block">
                  Private repo (owner/name)
                  <input className="field" value={repoDraft} placeholder="rohang1411/dsa-tracker-data" onChange={(event) => setRepoDraft(event.target.value)} />
                </label>
                <label className="field-block">
                  Fine-grained token (Contents: read and write)
                  <input className="field" type="password" value={tokenDraft} placeholder="github_pat_..." autoComplete="off" onChange={(event) => setTokenDraft(event.target.value)} />
                </label>
                <label className="field-block">
                  File path
                  <input className="field" value={sync.path} onChange={(event) => updateSyncSettings({ path: event.target.value })} />
                </label>
                <label className="field-block">
                  Branch (blank = default)
                  <input className="field" value={sync.branch} onChange={(event) => updateSyncSettings({ branch: event.target.value })} />
                </label>
                <div className="set-actions wide">
                  <button type="button" className="btn btn-primary" disabled={!repoDraft.trim() || !tokenDraft.trim()} onClick={() => void connectSync(repoDraft, tokenDraft)}>
                    <Save size={16} />
                    {connected ? 'Update and sync' : 'Connect and sync'}
                  </button>
                  {connected && (
                    <button type="button" className="btn btn-danger" onClick={disconnectSync}>
                      <X size={16} />
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
              <ToggleRow
                title="Sync automatically"
                text="Pulls on load and when you return to the tab, and pushes shortly after you stop editing. Unchanged files cost no API quota."
                checked={sync.auto}
                onChange={(auto) => updateSyncSettings({ auto })}
              />
              <p className="muted" style={{ paddingBottom: 8 }}>
                For each question the most recent edit wins. The token stays in this browser only; use a dedicated private repo and a token limited to it.
              </p>
            </>
          )}

          <div className="set-row">
            <div>
              <strong>Manual copies</strong>
              <span>Optional. Export a progress file to move it by hand, or a full backup that includes list contents.</span>
            </div>
            <div className="set-actions">
              <button type="button" className="btn" onClick={exportProgress}>
                <Download size={16} />
                Progress
              </button>
              <button type="button" className="btn" onClick={() => progressInput.current?.click()}>
                <Upload size={16} />
                Import and merge
              </button>
              <button type="button" className="btn" onClick={exportData}>
                <Download size={16} />
                Full backup
              </button>
              <input
                ref={progressInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(event) => {
                  const picked = event.target.files?.[0]
                  event.target.value = ''
                  if (picked) void importProgressFile(picked).catch(() => notify('Import failed', 'Could not read that file.'))
                }}
              />
            </div>
          </div>
        </section>

        <section className="set-section" aria-labelledby="set-table">
          <h2 id="set-table">Question table</h2>
          <ToggleRow title="Show solved questions" text="Turn off to hide questions you have finished." checked={s.showSolvedInLists} onChange={(showSolvedInLists) => updateSettings({ showSolvedInLists })} />
          <ToggleRow title="Compact rows" checked={s.compactMode} onChange={(compactMode) => updateSettings({ compactMode })} />
          <ToggleRow title="Difficulty column" checked={s.showDifficulty} onChange={(showDifficulty) => updateSettings({ showDifficulty })} />
          <ToggleRow title="Topics column" checked={s.showTopics} onChange={(showTopics) => updateSettings({ showTopics })} />
          <ToggleRow title="Frequency column" text="Company lists only." checked={s.showFrequency} onChange={(showFrequency) => updateSettings({ showFrequency })} />
          <ToggleRow title="Notes column" checked={s.showNotes} onChange={(showNotes) => updateSettings({ showNotes })} />
        </section>

        <section className="set-section" aria-labelledby="set-platforms">
          <h2 id="set-platforms">Platform links</h2>
          <div className="platform-grid">
            {platforms.map((platform) => (
              <label key={platform}>
                <input type="checkbox" className="check" checked={s.enabledPlatforms[platform]} onChange={(event) => setPlatformEnabled(platform, event.target.checked)} />
                <img src={`https://www.google.com/s2/favicons?domain=${platformMeta[platform].domain}&sz=32`} alt="" width="16" height="16" />
                <span>{platform}</span>
              </label>
            ))}
          </div>
        </section>

        <section className="set-section" aria-labelledby="set-sheets">
          <h2 id="set-sheets">Google Sheets copy</h2>
          <p>Optional, write-only: dumps your tracker tables into a spreadsheet for viewing. Google signs a browser app in for one hour at a time; the sign-in is kept and reused, and when it runs out syncing pauses until you press Connect and sync (no account choice needed).</p>
          <div className="set-form">
            <label className="field-block wide">
              Spreadsheet link
              <input
                className="field"
                value={googleSheets.spreadsheetUrl}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                onChange={(event) => {
                  const spreadsheetUrl = event.target.value
                  updateGoogleSheetsSettings({
                    spreadsheetUrl,
                    spreadsheetId: extractSpreadsheetId(spreadsheetUrl),
                    status: spreadsheetUrl ? 'ready' : 'idle',
                    message: spreadsheetUrl ? 'Ready to connect with Google and sync.' : 'Paste a Google Sheets link and connect with Google to enable sync.',
                  })
                }}
              />
            </label>
            <div className="set-actions wide">
              <button type="button" className="btn" onClick={runSheetsSync}>
                <Save size={16} />
                Connect and sync
              </button>
              <span className={clsx('status-pill', googleSheets.status === 'synced' ? 'ok' : googleSheets.status === 'error' || googleSheets.status === 'needs-auth' ? 'bad' : '')}>
                <i />
                {googleSheets.message}
                {googleSheets.lastSyncedAt ? ` Last synced ${formatDate(googleSheets.lastSyncedAt)}.` : ''}
              </span>
            </div>
          </div>
          <ToggleRow
            title="Auto-sync changes"
            checked={googleSheets.enabled}
            onChange={(enabled) => {
              updateGoogleSheetsSettings({
                enabled,
                status: enabled ? 'ready' : 'idle',
                message: enabled ? 'Auto-sync is enabled. Changes will sync after authorization.' : 'Auto-sync is paused.',
              })
              // Turning it on is a click, so this is the moment Google may ask once.
              if (enabled && googleSheets.spreadsheetId) runSheetsSync()
            }}
          />
          {!import.meta.env.VITE_GOOGLE_CLIENT_ID && (
            <p className="muted">
              Add <code>VITE_GOOGLE_CLIENT_ID</code> to <code>.env.local</code> to enable Google OAuth writes.
            </p>
          )}
        </section>

        <section className="set-section" aria-labelledby="set-danger">
          <h2 id="set-danger">Reset</h2>
          <div className="set-row">
            <div>
              <strong>Clear everything on this device</strong>
              <span>Removes lists, progress and settings from this browser. Your backup file and GitHub copy are not touched.</span>
            </div>
            <button type="button" className="btn btn-danger" onClick={restoreDefaults}>
              <RotateCcw size={16} />
              Reset
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
