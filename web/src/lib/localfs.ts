import { getKV, setKV, delKV } from './db'

// Folders on this computer (Chrome and Edge): the browser remembers the folder you pick, and asks
// once per visit before Ember can read it again.

export const canPickFolders = () => typeof (window as any).showDirectoryPicker === 'function'

export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (window as any).showDirectoryPicker({ id: 'ember-books', mode: 'read' })
  } catch {
    return null
  }
}

export const saveHandle = (folderId: string, h: FileSystemDirectoryHandle) => setKV(`handle:${folderId}`, h)
export const forgetHandle = (folderId: string) => delKV(`handle:${folderId}`)
export const handleOf = (folderId: string) => getKV<FileSystemDirectoryHandle>(`handle:${folderId}`)

/** Can Ember read the folder right now? With `ask`, asks (needs a click). */
export async function allowed(h: FileSystemDirectoryHandle, ask = false): Promise<boolean> {
  const anyH = h as any
  try {
    if ((await anyH.queryPermission({ mode: 'read' })) === 'granted') return true
    if (ask) return (await anyH.requestPermission({ mode: 'read' })) === 'granted'
  } catch { /* old browser */ }
  return false
}

export interface LocalEntry { name: string; isDir: boolean; handle: FileSystemHandle; path: string }

export async function listDir(h: FileSystemDirectoryHandle, path: string): Promise<LocalEntry[]> {
  const out: LocalEntry[] = []
  for await (const [name, child] of (h as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (name.startsWith('.')) continue
    out.push({ name, isDir: child.kind === 'directory', handle: child, path: path ? `${path}/${name}` : name })
  }
  return out
}

/** A file by its path in a picked folder. */
export async function fileAt(folderId: string, path: string): Promise<File | null> {
  const root = await handleOf(folderId)
  if (!root || !(await allowed(root))) return null
  let dir: FileSystemDirectoryHandle = root
  const parts = path.split('/')
  try {
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p)
    return await (await dir.getFileHandle(parts[parts.length - 1])).getFile()
  } catch {
    return null
  }
}
