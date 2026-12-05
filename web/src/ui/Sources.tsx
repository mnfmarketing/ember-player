import { useEffect, useRef, useState } from 'react'
import { Cloud, Folder, FolderPlus, RefreshCw, Trash2, Upload, ChevronRight, HardDrive, Loader2, Users, Sparkles, KeyRound } from 'lucide-react'
import { library } from '../lib/library'
import { scans } from '../lib/scan'
import { google, SCOPE_READ } from '../lib/google'
import * as Drive from '../lib/drive'
import * as Local from '../lib/localfs'
import { useWatch } from '../lib/signal'
import { Fmt } from '../lib/names'
import { PageHead, Sheet, Item, toast } from './kit'
import { go } from './router'

// Where your books come from: Google Drive folders, folders on this computer, and files you add.

export function Sources() {
  useWatch(library)
  useWatch(scans)
  useWatch(google)
  const [browse, setBrowse] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const folders = library.folders().filter(f => f.id !== 'demo')
  const count = (id: string) => library.books().filter(b => b.folderId === id).length

  const connectDrive = async () => {
    if (await google.connect([SCOPE_READ])) setBrowse(true)
    else if (google.lastError) toast(google.lastError)
  }
  const addLocal = async () => {
    const h = await Local.pickFolder()
    if (!h) return
    const id = 'l-' + crypto.randomUUID().slice(0, 8)
    await Local.saveHandle(id, h)
    const f = { id, name: h.name, kind: 'local' as const }
    await library.putFolder(f)
    const n = await scans.scan(f)
    toast(n ? `Found ${n} ${n === 1 ? 'book' : 'books'}` : scans.status)
  }
  const rescan = async (id: string) => {
    const f = library.folder(id)
    if (!f) return
    if (f.kind === 'local') {
      const h = await Local.handleOf(id)
      if (!h || !(await Local.allowed(h, true))) { toast('Ember needs your OK to read that folder.'); return }
    }
    if (f.kind === 'drive' && !google.valid && !(await google.renewFromClick())) { toast(google.lastError || 'Reconnect Google Drive first.'); return }
    await scans.scan(f)
  }

  return (
    <div className="page" style={{ maxWidth: 860 }}>
      <PageHead title="Add books" backTo="books" />
      {scans.running && <div className="banner"><Loader2 size={20} className="spin" color="var(--accent)" /><span className="grow">{scans.status}</span></div>}
      {!scans.running && scans.status && <div className="banner"><span className="grow">{scans.status}</span>{scans.errors.length > 0 && <span className="small muted">{scans.errors.length} couldn’t be read</span>}</div>}

      <div className="cards3">
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}><Cloud size={22} color="var(--accent)" /><b>Google Drive</b></div>
          <p className="small muted" style={{ marginTop: 0 }}>The same folders as on your Fold and iPhone. Books stream, and the one you’re on is kept in your browser as it plays.</p>
          {!google.clientId ? <button className="btn" onClick={() => go('settings/drive')}><KeyRound size={16} /> Set up Google sign-in</button>
            : google.has(SCOPE_READ) && google.valid ? <button className="btn primary" onClick={() => setBrowse(true)}><FolderPlus size={16} /> Choose a Drive folder</button>
            : <button className="btn primary" onClick={connectDrive}><Cloud size={16} /> Connect Google Drive</button>}
          {google.email && <div className="tiny muted" style={{ marginTop: 8 }}>Signed in as {google.email}</div>}
        </div>
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}><HardDrive size={22} color="var(--accent)" /><b>A folder on this computer</b></div>
          <p className="small muted" style={{ marginTop: 0 }}>{Local.canPickFolders() ? 'Ember remembers the folder and asks once per visit before reading it again.' : 'This browser can’t keep folder access (Chrome and Edge can). Add the files instead: they’re copied into the browser.'}</p>
          {Local.canPickFolders() ? <button className="btn primary" onClick={addLocal}><Folder size={16} /> Choose a folder</button>
            : <button className="btn primary" onClick={() => folderInput.current?.click()}><Folder size={16} /> Add a folder’s files</button>}
        </div>
        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}><Upload size={22} color="var(--accent)" /><b>Files and ebooks</b></div>
          <p className="small muted" style={{ marginTop: 0 }}>Drop audiobooks or ebooks anywhere on Ember, or pick them. They’re copied into this browser, so they work offline.</p>
          <button className="btn" onClick={() => fileInput.current?.click()}><Upload size={16} /> Pick files</button>
        </div>
      </div>
      <input ref={fileInput} type="file" multiple accept="audio/*,.m4b,.m4a,.mp3,.jpg,.png,.epub,.kepub,.mobi,.azw,.azw3,.prc,.fb2,.fbz,.cbz,.pdf,.docx,.md,.markdown,.html,.htm,.txt" hidden onChange={async e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; const n = await scans.addFiles(f); if (n) toast(`Added ${n} ${n === 1 ? 'book' : 'books'}`) }} />
      <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' } as any} onChange={async e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; const n = await scans.addFiles(f); if (n) toast(`Added ${n} ${n === 1 ? 'book' : 'books'}`) }} />

      <div className="listhead">Your library folders</div>
      <div className="list">
        {!folders.length && <div className="item muted">No folders yet.</div>}
        {folders.map(f => (
          <div key={f.id} className="item">
            <span className="lead">{f.kind === 'drive' ? <Cloud size={18} /> : f.kind === 'local' ? <HardDrive size={18} /> : <Upload size={18} />}</span>
            <span className="grow">
              <div style={{ fontWeight: 600 }}>{f.name}</div>
              <div className="small muted">{f.kind === 'drive' ? 'Google Drive' : f.kind === 'local' ? 'This computer' : 'Saved in this browser'} · {count(f.id)} {count(f.id) === 1 ? 'book' : 'books'}{f.lastScanAt ? ` · checked ${Fmt.ago(f.lastScanAt)}` : ''}</div>
            </span>
            {f.kind !== 'added' && <button className="iconbtn" aria-label={`Look for new books in ${f.name}`} disabled={!!scans.running} onClick={() => rescan(f.id)}><RefreshCw size={17} /></button>}
            <button className="iconbtn" aria-label={`Remove ${f.name}`} onClick={async () => {
              if (!confirm(`Remove ${f.name} and its books from Ember in this browser? Your files aren’t touched.`)) return
              await library.deleteFolder(f.id)
              if (f.kind === 'local') await Local.forgetHandle(f.id)
            }}><Trash2 size={17} /></button>
          </div>
        ))}
      </div>
      <p className="listfoot">Ember only reads your folders. It never changes or deletes your files.</p>

      <div className="listhead">Just looking?</div>
      <div className="list"><Item icon={<Sparkles size={18} />} title="Open the demo library" sub="A made-up library with a few short books, kept apart from yours" onClick={() => { location.href = '?demo#/home' }} chevron /></div>

      {browse && <DrivePicker onClose={() => setBrowse(false)} />}
    </div>
  )
}

function DrivePicker({ onClose }: { onClose: () => void }) {
  const [path, setPath] = useState<{ id: string; name: string }[]>([{ id: 'root', name: 'My Drive' }])
  const [items, setItems] = useState<Drive.DriveFile[] | null>(null)
  const [err, setErr] = useState('')
  const cur = path[path.length - 1]
  useEffect(() => {
    setItems(null)
    setErr('')
    Drive.list(cur.id).then(setItems, e => setErr(e?.message ?? String(e)))
  }, [cur.id])
  const folders = (items ?? []).filter(Drive.isFolder)
  const audio = (items ?? []).filter(Drive.isAudio).length
  const add = async () => {
    const existing = library.folders().find(f => f.driveId === cur.id)
    const f = existing ?? { id: 'd-' + cur.id.slice(0, 12), name: cur.name, kind: 'drive' as const, driveId: cur.id }
    if (!existing) await library.putFolder(f)
    onClose()
    const n = await scans.scan(f)
    toast(n ? `Found ${n} ${n === 1 ? 'book' : 'books'} in ${f.name}` : scans.status)
  }
  return (
    <Sheet title="Choose a Drive folder" onClose={onClose} actions={cur.id !== 'shared' || path.length > 1 ? <button className="btn small primary" onClick={add}>Add “{cur.name}”</button> : undefined}>
      <div className="row small" style={{ flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
        {path.map((p, i) => (
          <span key={p.id} className="row" style={{ gap: 4 }}>
            {i > 0 && <ChevronRight size={14} className="faint" />}
            <button className="btn ghost small" style={{ padding: '4px 6px' }} onClick={() => setPath(path.slice(0, i + 1))}>{p.name}</button>
          </span>
        ))}
      </div>
      {path.length === 1 && cur.id === 'root' && (
        <div className="list" style={{ marginBottom: 10 }}>
          <Item icon={<Users size={18} />} title="Shared with me" chevron onClick={() => setPath([{ id: 'shared', name: 'Shared with me' }])} />
        </div>
      )}
      {err && <p className="muted">{err}</p>}
      {!items && !err && <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>}
      {items && (
        <div className="list">
          {!folders.length && <div className="item muted">{audio ? `${audio} audio ${audio === 1 ? 'file' : 'files'} here. Add this folder to use them.` : 'No folders here.'}</div>}
          {folders.map(f => <Item key={f.id} icon={<Folder size={18} />} title={f.name} chevron onClick={() => setPath([...path, { id: f.id, name: f.name }])} />)}
        </div>
      )}
      {items && audio > 0 && folders.length > 0 && <p className="small muted">Also {audio} audio {audio === 1 ? 'file' : 'files'} in this folder.</p>}
      <p className="small muted">Pick the folder that holds your audiobooks (each book in its own folder, or M4B files). Ember looks through the folders inside it too.</p>
    </Sheet>
  )
}
