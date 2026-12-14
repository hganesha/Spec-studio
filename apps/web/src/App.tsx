import { Activity, Archive, ArrowUp, ArrowUpRight, BookOpen, Braces, Check, ChevronDown, ChevronRight, ChevronsUpDown, CircleAlert, CircleCheck, CircleDot, Command, Copy, FileCode2, FileText, Folder, FolderOpen, GitBranch, GitCommitHorizontal, GitPullRequest, History, LayoutGrid, Link2, ListTree, Moon, Network, PanelLeft, PanelRight, Plus, Redo2, Search, Sun, Undo2, Workflow, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { EditorMode, FileMeta, FileSnapshot, NativeResult, SearchResult, WorkspaceChoice, WorkspaceData } from './contracts.ts'
import Editor from './Editor.tsx'
import { ActivityList, ChangeList, Empty, HistoryView, Overview, TraceabilityView, ViewHeading, WorkflowList } from './WorkspaceViews.tsx'
import { capabilityOf, changeOf, changesIn, draftId, fileName, labelPath, persistDrafts, readSetting, rememberedWorkspaces, rememberWorkspaces, request, RequestError, titleOf, workspaceId, workspaceKey, workspaceUrl, writeSetting } from './workspace-ui.ts'
import type { Drafts } from './workspace-ui.ts'
import { archiveRevisions } from '../../../packages/spec/archive-plan.ts'
import type { ArchiveRevision } from '../../../packages/spec/archive-plan.ts'

const CapabilityCanvas = lazy(() => import('./Graph.tsx').then(module => ({ default: module.CapabilityCanvas })))
const WorkflowView = lazy(() => import('./Graph.tsx').then(module => ({ default: module.WorkflowView })))

type View = 'document' | 'overview' | 'capabilities' | 'changes' | 'workflow' | 'traceability' | 'history' | 'activity'
type Palette = 'search' | 'commands'
type Mode = EditorMode
type Conflict = { key: string; base: FileSnapshot; current: FileSnapshot; proposed: string; result: string; conflicts: unknown[] }
type Nav = { view: Exclude<View, 'document'>; label: string; icon: typeof BookOpen }

const navigation: Nav[] = [
  { view: 'overview', label: 'Overview', icon: LayoutGrid },
  { view: 'capabilities', label: 'Capability map', icon: Network },
  { view: 'changes', label: 'Change studio', icon: GitPullRequest },
  { view: 'workflow', label: 'Workflow schemas', icon: Workflow },
  { view: 'traceability', label: 'Traceability', icon: Link2 },
  { view: 'history', label: 'Git history', icon: History },
  { view: 'activity', label: 'Agent activity', icon: Activity },
]

const preferredPath = 'openspec/specs/identity/session-management/spec.md'
const emptyWorkspaceFiles: FileMeta[] = []

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none"><path d="M12 3.8 20 8l-8 4.2L4 8l8-4.2Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="m4 12 8 4.2 8-4.2M4 16l8 4.2 8-4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
  </span><span>OpenSpec <b>Studio</b></span></div>
}

function IconButton({ label, children, ...props }: React.ComponentProps<'button'> & { label: string }) {
  return <button {...props} className={'icon-button ' + (props.className ?? '')} aria-label={label} title={label}>{children}</button>
}

function Splitter({ side, size, onSize }: { side: 'left' | 'right'; size: number; onSize: (size: number) => void }) {
  function resize(event: ReactPointerEvent<HTMLDivElement>) {
    const handle = event.currentTarget
    const direction = side === 'left' ? 1 : -1
    const start = event.clientX
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => onSize(size + direction * (next.clientX - start))
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      document.body.classList.remove('resizing')
    }
    document.body.classList.add('resizing')
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', stop, { once: true })
  }
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = side === 'left' ? 1 : -1
    onSize(size + direction * (event.key === 'ArrowRight' ? 12 : -12))
  }
  return <div role="separator" tabIndex={0} aria-label={side + ' panel width'} aria-orientation="vertical" aria-valuenow={size} aria-valuemin={204} aria-valuemax={430} className="splitter" onPointerDown={resize} onKeyDown={onKeyDown} />
}

type TreeNode = { label: string; path?: string; children: Map<string, TreeNode> }

function buildTree(files: FileMeta[]) {
  const root: TreeNode = { label: '', children: new Map() }
  for (const file of files) {
    const capability = capabilityOf(file.path)
    if (!capability) continue
    let parent = root
    for (const segment of capability.split('/')) {
      let node = parent.children.get(segment)
      if (!node) {
        node = { label: labelPath(segment), children: new Map() }
        parent.children.set(segment, node)
      }
      parent = node
    }
    parent.path = file.path
  }
  return root
}

function CapabilityTree({ node, selected, onOpen, depth = 0, prefix = 'openspec/specs/' }: { node: TreeNode; selected: string; onOpen: (path: string) => void; depth?: number; prefix?: string }) {
  return <ul className="tree-level">{[...node.children.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([slug, child]) =>
    <li key={slug}>{child.children.size ? <details open={selected.startsWith(prefix + slug + '/')}><summary style={{ '--depth': depth } as CSSProperties}><ChevronRight className="disclosure" size={13} /><Folder size={15} /><span>{child.label}</span></summary>
      {child.path && <button className={'tree-file ' + (selected === child.path ? 'selected' : '')} style={{ '--depth': depth + 1 } as CSSProperties} onClick={() => onOpen(child.path!)}><FileText size={14} />{child.label}</button>}
      <CapabilityTree node={child} selected={selected} onOpen={onOpen} depth={depth + 1} prefix={prefix + slug + '/'} /></details>
      : <button className={'tree-file ' + (selected === child.path ? 'selected' : '')} style={{ '--depth': depth } as CSSProperties} aria-current={selected === child.path ? 'page' : undefined} onClick={() => child.path && onOpen(child.path)}><FileText size={14} />{child.label}</button>}</li>)}</ul>
}

function ModeButtons({ mode, onMode, canvas = true }: { mode: Mode; onMode: (mode: Mode) => void; canvas?: boolean }) {
  const choices = [{ id: 'structured', label: 'Structured', icon: ListTree }, { id: 'source', label: 'Source', icon: Braces }, { id: 'canvas', label: 'Canvas', icon: Network }] as const
  return <div className="mode-buttons" aria-label="Editor mode" role="group">{choices.filter(choice => canvas || choice.id !== 'canvas').map(choice => <button key={choice.id} className={choice.id === mode ? 'active' : ''} aria-pressed={choice.id === mode} onClick={() => onMode(choice.id)}><choice.icon size={15} />{choice.label}</button>)}</div>
}

function Modal({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} className={'dialog ' + className} aria-label={title} onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === dialog.current) onClose() }}>
    <div className="dialog-inner">{children}</div>
  </dialog>
}

type FolderListing = { directory: string; parent: string | null; folders: { name: string; path: string }[] }

function FolderDialog({ onOpen, onClose }: { onOpen: (folder: string) => Promise<void>; onClose: () => void }) {
  const [folder, setFolder] = useState('')
  const [listing, setListing] = useState<FolderListing | null>(null)
  const [pending, setPending] = useState<'browsing' | 'opening' | null>('browsing')
  const [error, setError] = useState('')
  const parent = listing?.parent
  const close = () => { if (pending !== 'opening') onClose() }

  const browse = useCallback(async (next?: string, signal?: AbortSignal) => {
    setError('')
    setPending('browsing')
    try {
      const query = next ? '?folder=' + encodeURIComponent(next) : ''
      const data = await request<FolderListing>('/api/workspace/folders' + query, undefined, signal)
      if (signal?.aborted) return
      setListing(data)
      setFolder(data.directory)
    } catch (reason) {
      if (!signal?.aborted) setError((reason as Error).message)
    } finally { if (!signal?.aborted) setPending(null) }
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    void browse(undefined, abort.signal)
    return () => abort.abort()
  }, [browse])

  async function open() {
    if (pending) return
    setError('')
    setPending('opening')
    try {
      await onOpen(folder)
    } catch (reason) {
      setError((reason as Error).message)
    } finally { setPending(null) }
  }

  return <Modal title="Open Folder" onClose={close}>
    <form className="form-dialog" onSubmit={event => { event.preventDefault(); void open() }}>
      <div className="dialog-heading"><h2>Open Folder</h2><IconButton label="Close dialog" onClick={close} type="button" disabled={pending === 'opening'}><X size={17} /></IconButton></div>
      <p>Choose a project folder that contains <code>openspec/</code>.</p>
      <div className="folder-path-row">
        <label>Folder path<input value={folder} onChange={event => { setFolder(event.target.value); setError('') }} placeholder="/path/to/project" spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={!!pending} /></label>
        <button className="button" type="button" onClick={() => void browse(folder)} disabled={!!pending || !folder.trim() || folder === listing?.directory}>Go</button>
      </div>
      <div className="folder-browser" aria-busy={pending === 'browsing'}>
        {parent && <button type="button" disabled={!!pending} onClick={() => void browse(parent)}><ArrowUp size={15} /> Parent folder</button>}
        {listing?.folders.map(entry => <button type="button" key={entry.path} disabled={!!pending} onClick={() => void browse(entry.path)}><Folder size={15} /><span>{entry.name}</span><ChevronRight size={14} /></button>)}
        {pending === 'browsing' && <p role="status">Loading folders…</p>}
        {listing && !listing.folders.length && !pending && <p>No subfolders</p>}
      </div>
      {error && <div className="dialog-error" role="alert">{error}</div>}
      <div className="dialog-actions">
        <button className="button" type="button" onClick={close} disabled={pending === 'opening'}>Cancel</button>
        <button className="button primary" type="submit" disabled={!!pending || !folder.trim()}>{pending === 'opening' ? 'Opening…' : 'Open'}</button>
      </div>
    </form>
  </Modal>
}

function StudioPalette({ mode, files, onOpen, onNavigate, onClose, onTheme, onCreate, onFolder }: { mode: Palette; files: FileMeta[]; onOpen: (path: string) => void; onNavigate: (view: View) => void; onClose: () => void; onTheme: () => void; onCreate: () => void; onFolder: () => void }) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<SearchResult[]>([])
  const [active, setActive] = useState(0)
  const [searchError, setSearchError] = useState('')
  useEffect(() => {
    if (mode !== 'search' || !query.trim()) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => request<{ results: SearchResult[] }>('/api/search?q=' + encodeURIComponent(query), undefined, abort.signal)
      .then(value => { setMatches(value.results); setSearchError('') }).catch(reason => { if (!abort.signal.aborted) setSearchError(reason.message) }), 140)
    return () => { abort.abort(); window.clearTimeout(timer) }
  }, [query, mode])

  const commands = [
    ...navigation.map(item => ({ id: item.view, label: item.label, icon: item.icon, run: () => onNavigate(item.view) })),
    { id: 'folder', label: 'Open Folder', icon: FolderOpen, run: onFolder },
    { id: 'theme', label: 'Toggle appearance', icon: Moon, run: onTheme },
    { id: 'create', label: 'Create change', icon: Plus, run: onCreate },
  ].filter(item => item.label.toLowerCase().includes(query.toLowerCase()))
  const searchItems = [
    ...files.filter(file => file.path.toLowerCase().includes(query.toLowerCase()) || titleOf(file.path).toLowerCase().includes(query.toLowerCase())).slice(0, 14).map(file => ({ path: file.path, line: 0, text: '' })),
    ...(query.trim() ? matches.slice(0, 18) : []),
  ]
  const run = (index: number) => {
    const item = mode === 'commands' ? commands[index] : searchItems[index]
    if (!item) return
    onClose()
    if ('run' in item) item.run()
    else onOpen(item.path)
  }
  return <Modal title={mode === 'commands' ? 'Command palette' : 'Search workspace'} onClose={onClose} className="palette">
    <div className="palette-input"><Search size={20} /><input autoFocus placeholder={mode === 'commands' ? 'Run a command…' : 'Search files and specification text…'} value={query} onChange={event => { setQuery(event.target.value); setMatches([]); setSearchError(''); setActive(0) }} onKeyDown={event => {
      const length = mode === 'commands' ? commands.length : searchItems.length
      if (event.key === 'Enter') run(active)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setActive(index => Math.max(0, Math.min(length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))))
      }
    }} /><kbd>esc</kbd></div>
    <div className="palette-results">{mode === 'commands' ? commands.map((item, index) => <button key={item.id} className={active === index ? 'active' : ''} onMouseEnter={() => setActive(index)} onClick={() => run(index)}><item.icon size={16} /><span>{item.label}</span></button>)
      : searchItems.map((item, index) => <button key={item.path + ':' + item.line + ':' + index} className={active === index ? 'active' : ''} onMouseEnter={() => setActive(index)} onClick={() => run(index)}><FileText size={16} /><span><strong>{item.text || titleOf(item.path)}</strong><small>{item.path}{item.line ? ':' + item.line : ''}</small></span></button>)}
      {(mode === 'commands' ? !commands.length : !searchItems.length) && <p className="palette-empty">{searchError || 'No matching items'}</p>}
    </div>
    <footer className="palette-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> to navigate</span><span><kbd>↵</kbd> to open</span></footer>
  </Modal>
}

function Inspector({ data, file, meta, onOpen, onValidate, native, validating, tab, onTab, onCopy, onPacket, packetLoading }: {
  data: WorkspaceData | null; file: FileSnapshot | null; meta: FileMeta | undefined; onOpen: (path: string) => void
  onValidate: () => void; native: NativeResult | null; validating: boolean; tab: 'inspector' | 'activity'; onTab: (tab: 'inspector' | 'activity') => void; onCopy: (text: string) => void; onPacket: () => void; packetLoading: boolean
}) {
  const capability = file && capabilityOf(file.path)
  const related = capability ? [...changesIn(data?.files ?? [])].flatMap(([change, files]) => files.filter(candidate => candidate.path.endsWith('/specs/' + capability + '/spec.md')).map(candidate => ({ change, path: candidate.path }))) : []
  const diagnostics = meta?.diagnostics ?? file?.diagnostics ?? []
  const valid = meta?.valid ?? file?.valid
  const type = capability ? 'Capability spec' : file && changeOf(file.path) ? 'Change artifact' : 'OpenSpec file'
  return <aside className="inspector">
    <div className="inspector-tabs" aria-label="Details panel"><button className={tab === 'inspector' ? 'active' : ''} onClick={() => onTab('inspector')}><PanelRight size={15} /> Inspector</button><button className={tab === 'activity' ? 'active' : ''} onClick={() => onTab('activity')}><Activity size={15} /> Activity</button></div>
    <div className="inspector-scroll">{tab === 'activity' ? <div className="inspector-content"><ActivityList items={data?.activity ?? []} onOpen={onOpen} compact /></div> : file ? <>
      <section className="inspector-section"><h3>DOCUMENT</h3><dl><div><dt>Type</dt><dd>{type}</dd></div><div><dt>Format</dt><dd>{/\.ya?ml$/.test(file.path) ? 'YAML' : 'Markdown'}</dd></div><div><dt>Revision</dt><dd><button className="revision" title="Copy full content revision" onClick={() => onCopy(file.revision)}><span>{file.revision.slice(0, 8)}</span><Copy size={12} /></button></dd></div></dl>
        <div title={file.path} className="source-path"><FileCode2 size={14} /><span>{file.path}</span></div>
      </section>
      <section className="inspector-section"><div className="section-top"><h3>VALIDATION</h3><button className="text-button" onClick={onValidate} disabled={validating}>{validating ? 'Running…' : 'Run check'}</button></div>
        {valid === false ? <div className="inline-notice warning"><CircleAlert size={15} /> Review diagnostics</div> : <div className="inline-notice success"><CircleCheck size={15} /> Studio checks passing</div>}
        {diagnostics.length > 0 && <ul className="diagnostics">{diagnostics.map((diagnostic, index) => <li key={index}><CircleAlert size={13} /> <span>{diagnostic.line ? 'Line ' + diagnostic.line + ' · ' : ''}{diagnostic.path && <code>{diagnostic.path} · </code>}{diagnostic.message}</span></li>)}</ul>}
        {native && <details open className="native-result"><summary>{native.ok ? 'OpenSpec validation passed' : 'OpenSpec found issues'}</summary><pre>{native.output}</pre></details>}
      </section>
      <section className="inspector-section"><h3>RELATED CHANGES</h3>{related.length ? related.map(item => <button key={item.path} className="relation-row" onClick={() => onOpen(item.path)}><span className="relation-icon"><GitPullRequest size={14} /></span><span><strong>{labelPath(item.change)}</strong><small>Delta specification</small></span><ArrowUpRight size={13} /></button>) : <p className="inspector-note">No active deltas for this document.</p>}</section>
      <section className="inspector-section"><h3>AGENT HANDOFF</h3>
        <button className="relation-row" onClick={onPacket} disabled={packetLoading || valid === false}><span className="relation-icon"><Braces size={14} /></span><span><strong>{packetLoading ? 'Capturing revision…' : 'Capture work packet'}</strong><small>Source and Git revision</small></span><ArrowUpRight size={13} /></button>
      </section>
      <section className="inspector-section"><h3>REPOSITORY</h3><div className="repository-detail"><GitBranch size={14} /> <span>{data?.branch ?? 'Detached HEAD'}</span><code>{data?.head?.slice(0, 8)}</code></div></section>
    </> : <div className="inspector-content"><Empty icon={<PanelRight size={21} />} title="No document selected" detail="Open a file to inspect its metadata and validation." /></div>}</div>
  </aside>
}

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null)
  const [workspaceChoices, setWorkspaceChoices] = useState(rememberedWorkspaces)
  const [workspaceError, setWorkspaceError] = useState('')
  const [switching, setSwitching] = useState(false)
  const [historyPath, setHistoryPath] = useState<string>()
  const [path, setPath] = useState('')
  const [view, setView] = useState<View>('document')
  const [mode, setMode] = useState<Mode>('structured')
  const [loaded, setLoaded] = useState<{ identity: string; file: FileSnapshot } | null>(null)
  const [drafts, setDrafts] = useState<Drafts>(() => readSetting('drafts', {}))
  const persistedDrafts = useRef(drafts)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readSetting('theme', 'light'))
  const [sizes, setSizes] = useState(() => readSetting('panel-widths', { left: 252, right: 296 }))
  const [showInspector, setShowInspector] = useState(true)
  const [mobilePanel, setMobilePanel] = useState<'nav' | 'inspector' | null>(null)
  const [inspectTab, setInspectTab] = useState<'inspector' | 'activity'>('inspector')
  const [palette, setPalette] = useState<Palette | null>(null)
  const [folderDialog, setFolderDialog] = useState(false)
  const [changeDialog, setChangeDialog] = useState('')
  const archiveReview = useRef<{ branch: string; change: string; revisions: ArchiveRevision[] } | null>(null)
  const [packet, setPacket] = useState('')
  const [packetLoading, setPacketLoading] = useState(false)
  const [newName, setNewName] = useState('')
  const [connected, setConnected] = useState(false)
  const [fatal, setFatal] = useState('')
  const [fileError, setFileError] = useState('')
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [validating, setValidating] = useState(false)
  const [nativeResult, setNativeResult] = useState<NativeResult | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [expandedChange, setExpandedChange] = useState<Record<string, boolean>>({})
  const [refreshIndex, setRefreshIndex] = useState(0)
  const [branchMenu, setBranchMenu] = useState(false)
  const refreshSequence = useRef(0)
  const actionGuard = useRef(false)

  const files = workspace?.files ?? emptyWorkspaceFiles
  const currentFolder = workspace?.worktree ?? ''
  const choices = new Map(workspaceChoices.map(choice => [choice.folder, choice]))
  if (currentFolder && workspace) choices.set(currentFolder, { folder: currentFolder, name: workspace.name, demo: !!workspace.demo })
  const workspaceOptions = [...choices.values()].sort((a, b) => a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder))
  const identity = workspace ? workspaceKey(workspace) : ''
  const selected = files.find(file => file.path === path)
  const snapshot = selected && loaded?.identity === identity && loaded.file.path === path ? loaded.file : null
  const key = workspace && path ? draftId(workspace, path) : ''
  const storedDraft = drafts[key]
  const draft = storedDraft && (storedDraft.steps[storedDraft.cursor] !== storedDraft.base.source || storedDraft.base.revision === selected?.revision) ? storedDraft : undefined
  const draftSource = draft?.steps[draft.cursor]
  const source = draftSource ?? snapshot?.source ?? ''
  const dirty = !!draft && draftSource !== draft.base.source
  const stale = !!draft && dirty && (!selected || (snapshot ?? selected).revision !== draft.base.revision || selected.revision !== draft.base.revision)
  const currentDrafts = workspace ? Object.entries(drafts).filter(([id, value]) => id.startsWith('[' + JSON.stringify(identity) + ',') && value.steps[value.cursor] !== value.base.source) : []
  const capability = capabilityOf(path)
  const change = changeOf(path)
  const schema = /\/schemas\/[^/]+\/schema\.ya?ml$/.test(path)
  const workspaceRef = useRef(workspace)
  workspaceRef.current = workspace

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current
    try {
      const data = await request<WorkspaceData>('/api/workspace')
      if (sequence !== refreshSequence.current) return
      setWorkspace(data)
      setFatal('')
    } catch (reason) {
      if (sequence === refreshSequence.current) setFatal((reason as Error).message)
    }
  }, [])

  const refreshWorkspaceChoices = useCallback(async (signal?: AbortSignal) => {
    try {
      const { workspaces } = await request<{ workspaces: WorkspaceChoice[] }>('/api/workspaces', undefined, signal)
      if (!signal?.aborted) setWorkspaceChoices([...rememberWorkspaces(workspaces), ...workspaces.filter(choice => choice.demo)])
    } catch {
      // Keep saved folders available if the local workspace list cannot be loaded.
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    const abort = new AbortController()
    void refreshWorkspaceChoices(abort.signal)
    const sync = (event: StorageEvent) => {
      if (event.key === 'openspec-studio:workspaces') void refreshWorkspaceChoices(abort.signal)
    }
    window.addEventListener('storage', sync)
    return () => { abort.abort(); window.removeEventListener('storage', sync) }
  }, [refreshWorkspaceChoices])
  useEffect(() => {
    let socket: WebSocket
    let timer: ReturnType<typeof setTimeout> | undefined
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    let closed = false
    const connect = () => {
      socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + workspaceUrl('/api/events'))
      socket.addEventListener('open', () => { setConnected(true); void refresh() })
      socket.addEventListener('message', () => {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => { void refresh(); setRefreshIndex(index => index + 1) }, 65)
      })
      socket.addEventListener('close', () => {
        if (closed) return
        setConnected(false)
        timer = setTimeout(connect, 1800)
      })
    }
    connect()
    const poll = setInterval(() => { if (socket.readyState !== WebSocket.OPEN) void refresh() }, 4000)
    return () => { closed = true; socket.close(); clearInterval(poll); clearTimeout(timer); clearTimeout(refreshTimer) }
  }, [refresh])

  useEffect(() => {
    if (path || !workspace) return
    const first = files.find(file => file.path === preferredPath) ?? files.find(file => capabilityOf(file.path)) ?? files[0]
    if (first) setPath(first.path)
    else setView('overview')
  }, [path, workspace, files])

  useEffect(() => {
    if (!path || !identity || !selected) return
    const abort = new AbortController()
    request<FileSnapshot>('/api/file?path=' + encodeURIComponent(path), undefined, abort.signal)
      .then(file => { setLoaded({ identity, file }); setFileError('') })
      .catch(error => { if (!abort.signal.aborted) setFileError(error.message) })
    return () => abort.abort()
  }, [path, identity, selected?.revision])

  useEffect(() => {
    setNativeResult(null)
    setFileError('')
    setActionError('')
    setConflict(null)
  }, [identity, path])

  const flushDrafts = useCallback(() => {
    if (!persistDrafts(persistedDrafts.current, drafts)) return false
    persistedDrafts.current = drafts
    return true
  }, [drafts])
  useEffect(() => { flushDrafts() }, [flushDrafts])
  useEffect(() => { writeSetting('panel-widths', sizes) }, [sizes])
  useEffect(() => { document.documentElement.dataset.theme = theme; writeSetting('theme', theme) }, [theme])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3600)
    return () => clearTimeout(timer)
  }, [notice])

  const onOpen = useCallback((next: string) => {
    setPath(next)
    setMobilePanel(null)
    setView('document')
    setMode('structured')
    setActionError('')
    const changeId = changeOf(next)
    if (changeId) setExpandedChange(current => ({ ...current, [changeId]: true }))
  }, [])

  function navigate(next: View) {
    if (next === 'history') setHistoryPath(undefined)
    setView(next)
    setMobilePanel(null)
    setBranchMenu(false)
    setActionError('')
  }

  async function openFolder(folder: string) {
    if (actionGuard.current) return
    actionGuard.current = true
    setSwitching(true)
    setWorkspaceError('')
    try {
      if (!flushDrafts()) throw new Error('Studio could not store your drafts in this browser. Save your edits before switching folders.')
      const opened = await request<WorkspaceChoice & { id: string }>('/api/workspace/open', { folder })
      const { id, ...choice } = opened
      rememberWorkspaces([choice])
      if (id === workspaceId()) setFolderDialog(false)
      else location.assign(workspaceUrl('/', id))
    } finally {
      actionGuard.current = false
      setSwitching(false)
    }
  }

  function changeSource(next: string) {
    if (!snapshot || !key || next === source || actionGuard.current) return
    if (mode === 'structured' && selected?.valid === false && (schema || !snapshot.lastValid)) setMode('source')
    setDrafts(current => {
      const candidate = current[key]
      const pending = candidate && (candidate.steps[candidate.cursor] !== candidate.base.source || candidate.base.revision === snapshot.revision) ? candidate : undefined
      const steps = pending ? pending.steps.slice(0, pending.cursor + 1) : [snapshot.source]
      const newSteps = [...steps, next]
      // Preserve the base and the latest 24 edits or source changes.
      if (newSteps.length > 25) newSteps.splice(1, newSteps.length - 25)
      return { ...current, [key]: { base: pending?.base ?? snapshot, steps: newSteps, cursor: newSteps.length - 1 } }
    })
  }

  function stepDraft(direction: number) {
    setDrafts(current => {
      const item = current[key]
      if (!item) return current
      const cursor = item.cursor + direction
      if (cursor < 0 || cursor >= item.steps.length) return current
      return { ...current, [key]: { ...item, cursor } }
    })
  }

  function discardDraft() {
    setDrafts(current => {
      const next = { ...current }
      delete next[key]
      return next
    })
    setConflict(null)
    setActionError('')
    setNotice('Draft discarded')
  }

  async function resolveConflict(current = snapshot) {
    if (!draft || !current) return
    if (current === snapshot && current.revision !== selected?.revision) return
    try {
      const merged = await request<{ source: string; conflicts: unknown[] }>('/api/merge', { base: draft.base.source, ours: draft.steps[draft.cursor], theirs: current.source, path })
      if (!workspaceRef.current || workspaceKey(workspaceRef.current) !== identity) return
      setConflict({ key, base: draft.base, current, proposed: draft.steps[draft.cursor], result: merged.source, conflicts: merged.conflicts })
    } catch (reason) {
      setActionError((reason as Error).message)
    }
  }

  function rebaseDraft(next: string) {
    if (!conflict || key !== conflict.key) return
    setDrafts(current => ({ ...current, [key]: { base: conflict.current, steps: [conflict.current.source, next], cursor: 1 } }))
    setConflict(null)
    setActionError('')
    setNotice('Resolution staged as a draft')
  }

  async function save() {
    if (!workspace || !draft || !dirty || !snapshot || actionGuard.current) return
    if (stale) { await resolveConflict(); return }
    actionGuard.current = true
    setBusy(true)
    setActionError('')
    try {
      const saved = await request<FileSnapshot>('/api/save', { path, source, revision: draft.base.revision, branch: workspace.branch })
      if (workspaceRef.current && workspaceKey(workspaceRef.current) === identity) setLoaded(current => current?.file.path === path ? { identity, file: saved } : current)
      setDrafts(current => {
        if (current[key] !== draft) return current
        return { ...current, [key]: { ...draft, base: saved } }
      })
      setNotice('Changes saved to disk')
      await refresh()
    } catch (reason) {
      const error = reason as RequestError
      setActionError(error.message)
      if (error.status === 409) {
        const priorIdentity = identity
        await refresh()
        if (workspaceRef.current && workspaceKey(workspaceRef.current) === priorIdentity && error.current?.path === path && !/branch|worktree/i.test(error.message)) {
          setLoaded({ identity, file: error.current })
          await resolveConflict(error.current)
        }
      }
    } finally { actionGuard.current = false; setBusy(false) }
  }

  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (folderDialog || !(event.metaKey || event.ctrlKey)) return
      const button = event.key.toLowerCase()
      if (button === 'k') { event.preventDefault(); setPalette('search') }
      if (button === 'p' && event.shiftKey) { event.preventDefault(); setPalette('commands') }
      if (button === 's') { event.preventDefault(); if (!palette && !changeDialog && !conflict) void save() }
      if (view === 'document' && (button === 'z' || button === 'y') && !palette && !changeDialog && !conflict && draft) {
        const target = event.target as HTMLElement | null
        if (target?.matches('input, textarea, [contenteditable="true"]')) return
        event.preventDefault()
        stepDraft(button === 'y' || event.shiftKey ? 1 : -1)
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  })

  async function validate() {
    setValidating(true)
    setNativeResult(null)
    try {
      const result = await request<NativeResult>('/api/validate', path ? { path } : {})
      if (workspaceRef.current && workspaceKey(workspaceRef.current) === identity) setNativeResult(result)
    } catch (reason) { setNativeResult({ ok: false, output: (reason as Error).message }) }
    finally { setValidating(false) }
  }

  async function capturePacket() {
    if (!workspace?.branch || !selected || packetLoading) return
    setPacketLoading(true)
    try {
      const result = await request<unknown>('/api/work-packet', { paths: [selected.path], branch: workspace.branch })
      setPacket(JSON.stringify(result, null, 2))
    } catch (reason) { setActionError((reason as Error).message) }
    finally { setPacketLoading(false) }
  }

  function openArchive() {
    if (!workspace?.branch || !change) return
    const revisions = archiveRevisions(change, workspace.files)
    const inputs = new Set(revisions.map(file => draftId(workspace, file.path)))
    if (currentDrafts.some(([id]) => inputs.has(id))) {
      setActionError('Save the affected drafts before archiving this change.')
      return
    }
    archiveReview.current = { branch: workspace.branch, change, revisions }
    setActionError('')
    setChangeDialog('archive')
  }

  async function changeAction() {
    if (!workspace || actionGuard.current) return
    const creating = changeDialog === 'create'
    const name = creating ? newName.trim() : change
    if (!name) return
    actionGuard.current = true
    setBusy(true)
    setActionError('')
    try {
      if (!creating && (archiveReview.current?.change !== name || archiveReview.current.branch !== workspace.branch)) {
        setActionError('The Git branch changed. Reopen the archive review on the current branch.')
        return
      }
      const result = await request<NativeResult>(creating ? '/api/change' : '/api/archive', creating ? { name, branch: workspace.branch } : archiveReview.current)
      if (!result.ok) { setActionError(result.output); return }
      setChangeDialog('')
      setNotice(creating ? 'Change created' : 'Change archived')
      await refresh()
      setRefreshIndex(index => index + 1)
      navigate(creating ? 'changes' : 'history')
    } catch (reason) { setActionError((reason as Error).message) }
    finally { actionGuard.current = false; setBusy(false) }
  }

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice('Copied to clipboard') }
    catch { setNotice('Clipboard unavailable') }
  }

  const toggleTheme = () => setTheme(current => current === 'light' ? 'dark' : 'light')
  const openCreate = () => { setActionError(''); setNewName(''); setChangeDialog('create') }
  const liveBranch = workspace?.branch?.startsWith('detached:') ? 'Detached HEAD' : workspace?.branch ?? 'Detached HEAD'
  const changeArtifacts = change ? changesIn(files).get(change) ?? [] : []
  const documentFile = snapshot ?? draft?.base ?? null
  const documentTitle = titleOf(path, source)
  const invalidSource = selected?.valid === false && !dirty
  const realEditorMode = invalidSource && mode === 'structured' && (schema || !documentFile?.lastValid) ? 'source' : mode
  const editorProps = documentFile && { file: documentFile, source, onChange: changeSource, mode: realEditorMode, files, onOpen }
  const section = (id: string, title: string, children: ReactNode, action?: ReactNode) => <section className="nav-section">
    <div className="nav-title"><button aria-expanded={!collapsed[id]} onClick={() => setCollapsed(current => ({ ...current, [id]: !current[id] }))}>{title}<ChevronDown className={collapsed[id] ? 'collapsed' : ''} size={12} /></button>{action}</div>
    {!collapsed[id] && children}
  </section>

  return <div className={'studio ' + (!showInspector ? 'inspector-hidden ' : '') + (mobilePanel ? 'mobile-' + mobilePanel : '')} style={{ '--left-width': sizes.left + 'px', '--right-width': sizes.right + 'px' } as CSSProperties}>
    <header className="topbar">
      <IconButton className="mobile-nav-button" label={mobilePanel === 'nav' ? 'Hide repository navigation' : 'Show repository navigation'} aria-expanded={mobilePanel === 'nav'} onClick={() => setMobilePanel(current => current === 'nav' ? null : 'nav')}><PanelLeft size={17} /></IconButton>
      <Brand />
      <div className="top-divider" />
      <div className="branch-wrap">
        <button className="branch-button" onClick={() => setBranchMenu(open => !open)} aria-expanded={branchMenu} aria-label="Repository and Git branch"><GitBranch size={15} /><span>{workspace ? liveBranch : 'Connecting'}</span><ChevronDown size={12} /></button>
        {branchMenu && <div className="branch-menu"><strong>{workspace?.name ?? 'Repository'}</strong><small>{workspace?.worktree || liveBranch}</small><button onClick={() => navigate('history')}><GitCommitHorizontal size={15} /> View Git history</button>{workspace?.head && <button onClick={() => { void copy(workspace.head!); setBranchMenu(false) }}><Copy size={14} /> Copy HEAD revision</button>}</div>}
      </div>
      <button className="search-trigger" aria-label="Search workspace" onClick={() => setPalette('search')}><Search size={16} /><span>Search workspace…</span><kbd><Command size={11} /> K</kbd></button>
      <div className="top-actions">
        <span className={'sync-badge ' + (connected ? 'live' : '')} role="status"><i />{connected ? 'Live sync' : 'Connecting'}</span>
        <IconButton label="Command palette" onClick={() => setPalette('commands')}><Command size={17} /></IconButton>
        <IconButton label={theme === 'light' ? 'Switch to dark appearance' : 'Switch to light appearance'} onClick={toggleTheme}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</IconButton>
        <IconButton label="Toggle inspector" aria-pressed={mobilePanel === 'inspector' || showInspector} onClick={() => {
          if (matchMedia('(max-width: 940px)').matches) { setShowInspector(true); setMobilePanel(current => current === 'inspector' ? null : 'inspector') }
          else setShowInspector(value => !value)
        }}><PanelRight size={17} /></IconButton>
      </div>
    </header>

    <div className="studio-main">
      <aside className="sidebar">
        <div className="repository-switch">
          <span className="repo-icon"><FolderOpen size={18} /></span>
          <select aria-label="Workspace" title={currentFolder || 'Select workspace'} value={currentFolder} disabled={busy || switching}
            onFocus={() => void refreshWorkspaceChoices()}
            onChange={event => { void openFolder(event.target.value).catch(reason => setWorkspaceError(reason.message)) }}>
            {!currentFolder && <option value="" disabled>Select workspace</option>}
            {workspaceOptions.map(choice => <option key={choice.folder} value={choice.folder} title={choice.folder}>
              {workspaceOptions.some(other => other.folder !== choice.folder && other.name === choice.name) ? `${choice.name} (${choice.folder})` : choice.name}
            </option>)}
          </select>
          <ChevronsUpDown size={14} aria-hidden="true" />
        </div>
        <button className="open-folder-button" onClick={() => setFolderDialog(true)} disabled={busy || switching}><FolderOpen size={15} /> Open Folder</button>
        {workspaceError && <p className="workspace-switch-error" role="alert">{workspaceError}</p>}
        <nav aria-label="Repository navigation" className="sidebar-scroll">
          {section('workspace', 'Workspace', <ul className="workspace-nav">{navigation.map(item => <li key={item.view}><button className={view === item.view ? 'selected' : ''} onClick={() => navigate(item.view)} aria-current={view === item.view ? 'page' : undefined}><item.icon size={16} /><span>{item.label}</span></button></li>)}</ul>)}
          {section('capabilities', 'Capabilities', <CapabilityTree node={buildTree(files)} selected={view === 'document' ? path : ''} onOpen={onOpen} />)}
          {section('changes', 'Active changes', <ul className="changes-nav">{[...changesIn(files)].map(([name, artifacts]) => <li key={name}>
            <div className="change-nav-row"><button className="change-expander" onClick={() => setExpandedChange(current => ({ ...current, [name]: !current[name] }))} aria-label={(expandedChange[name] ? 'Collapse ' : 'Expand ') + labelPath(name)} aria-expanded={!!expandedChange[name]}><ChevronRight size={13} className={expandedChange[name] ? 'expanded' : ''} /></button><button className={'change-nav-open ' + (change === name && view === 'document' ? 'open' : '')} onClick={() => onOpen(artifacts.find(item => item.path.endsWith('/proposal.md'))?.path ?? artifacts[0].path)} title={name}><GitPullRequest size={15} /><span>{labelPath(name)}</span></button></div>
            {expandedChange[name] && <ul className="change-files">{artifacts.map(item => <li key={item.path}><button className={view === 'document' && path === item.path ? 'selected' : ''} onClick={() => onOpen(item.path)}><FileText size={13} /><span>{item.path.endsWith('/spec.md') ? titleOf(item.path) : fileName(item.path)}</span></button></li>)}</ul>}
          </li>)}</ul>, <IconButton label="New change" onClick={openCreate}><Plus size={14} /></IconButton>)}
        </nav>
        <div className="sidebar-foot"><span><GitBranch size={14} /> {workspace ? liveBranch : '—'}</span><code title={workspace?.head ?? ''}>{workspace?.head?.slice(0, 7)}</code></div>
      </aside>
      <Splitter side="left" size={sizes.left} onSize={size => setSizes(current => ({ ...current, left: Math.min(380, Math.max(204, size)) }))} />
      <main className="center" id="main-editor">
        {fatal && <div className="problem-strip" role="alert"><CircleAlert size={15} /><span>{fatal}</span><button className="text-button" onClick={() => void refresh()}>Retry</button></div>}
        {!workspace ? <Empty icon={<BookOpen size={22} />} title="Connecting to your workspace" detail="Loading native OpenSpec documents." /> : <>
          {view === 'overview' && <Overview workspace={workspace} onOpen={onOpen} onChanges={() => navigate('changes')} />}
          {view === 'capabilities' && <div className="workspace-view canvas-view"><Suspense fallback={<p className="muted">Loading capability map…</p>}><CapabilityCanvas files={files} onOpen={onOpen} /></Suspense></div>}
          {view === 'changes' && <ChangeList files={files} onOpen={onOpen} onCreate={openCreate} />}
          {view === 'workflow' && <WorkflowList files={files} onOpen={onOpen} />}
          {view === 'traceability' && <TraceabilityView files={files} onOpen={onOpen} refreshKey={identity + refreshIndex} />}
          {view === 'history' && <HistoryView key={historyPath ?? 'workspace'} files={files} onOpen={onOpen} path={historyPath}
            onAllFiles={() => setHistoryPath(undefined)} refreshKey={identity + workspace.head + refreshIndex} unversioned={workspace.branch === 'unversioned'} />}
          {view === 'activity' && <div className="workspace-view"><ViewHeading icon={<Activity size={22} />} title="Agent activity" detail="Writes, external edits, and synchronization events for this worktree." /><ActivityList items={workspace.activity} onOpen={onOpen} /></div>}
          {view === 'document' && path && <>
            <header className="document-header">
              <div className="breadcrumbs" aria-label="Document breadcrumbs">
                <button onClick={() => navigate('overview')}>Workspace</button><ChevronRight size={13} />
                {capability ? <><button onClick={() => navigate('capabilities')}>Specifications</button>{capability.split('/').slice(0, -1).map((part, index) => <span className="crumb" key={part + index}><ChevronRight size={13} />{labelPath(part)}</span>)}</>
                  : change ? <><button onClick={() => navigate('changes')}>Changes</button><span className="crumb"><ChevronRight size={13} />{labelPath(change)}</span></> : schema ? <button onClick={() => navigate('workflow')}>Workflow</button> : <span>OpenSpec</span>}
              </div>
              <div className="document-title-row"><div className="document-icon">{schema ? <Workflow size={23} /> : <FileText size={23} />}</div><div className="document-title"><h1>{documentTitle}</h1><p><span>{capability ? 'Capability specification' : schema ? 'Workflow schema' : change ? 'Change artifact' : 'Native OpenSpec document'}</span><i /> <code>{capability ?? fileName(path)}</code></p></div></div>
              <div className="document-toolbar">
                <ModeButtons mode={realEditorMode} onMode={setMode} canvas={!!capability} />
                <div className="document-actions">
                  {dirty && <span className="dirty-indicator"><i /> Unsaved</span>}
                  <IconButton label="View document history" onClick={() => { navigate('history'); setHistoryPath(path) }}><History size={15} /></IconButton>
                  <IconButton label="Undo" disabled={!draft?.cursor || busy} onClick={() => stepDraft(-1)}><Undo2 size={15} /></IconButton>
                  <IconButton label="Redo" disabled={!draft || draft.cursor >= draft.steps.length - 1 || busy} onClick={() => stepDraft(1)}><Redo2 size={15} /></IconButton>
                  <button className="button primary save-button" disabled={!dirty || !snapshot || busy} onClick={() => void save()}><Check size={15} /> {busy ? 'Saving…' : 'Save'}</button>
                </div>
              </div>
            </header>
            {change && <div className="artifact-tabs" aria-label="Change artifacts">{changeArtifacts.map(item => <button key={item.path} aria-pressed={path === item.path} className={path === item.path ? 'active' : ''} onClick={() => onOpen(item.path)}><FileText size={14} />{item.path.endsWith('/spec.md') ? titleOf(item.path) : fileName(item.path).replace(/\.md$/, '').replace(/^\.openspec\.yaml$/, 'Metadata')}</button>)}<button className="archive-button" onClick={openArchive}><Archive size={14} /> Archive</button></div>}
            <div className="document-scroll">
              {stale && <div className="problem-strip" role="alert"><CircleAlert size={17} /><span>{snapshot ? 'The file changed on disk while you were editing.' : 'The source file is missing. Your draft is preserved.'}</span>{snapshot && <button className="text-button" disabled={snapshot.revision !== selected?.revision} onClick={() => void resolveConflict()}>Resolve conflict</button>}<button className="text-button" onClick={discardDraft}>Discard draft</button></div>}
              {invalidSource && !stale && <div className="problem-strip"><CircleAlert size={17} /><span>External source has validation issues. Review the diagnostics before saving.</span><button className="text-button" onClick={() => { setMode('source'); setShowInspector(true); setInspectTab('inspector') }}>Review source</button></div>}
              {actionError && !changeDialog && <div className="problem-strip" role="alert"><CircleAlert size={17} />{actionError}</div>}
              {editorProps ? <div className={'document-body ' + (mode === 'canvas' || schema ? 'document-canvas' : '')}>
                <Suspense fallback={<p className="muted">Loading canvas…</p>}>
                  {schema ? <WorkflowView {...editorProps} embedded /> : mode === 'canvas' && capability ? <CapabilityCanvas files={files} onOpen={onOpen} path={path} /> : <Editor {...editorProps} />}
                </Suspense>
              </div> : <Empty icon={<FileText size={21} />} title={fileError || (selected ? 'Loading document…' : 'Document unavailable on this branch')} detail={!selected ? 'Choose a file from the repository navigation.' : undefined} />}
            </div>
          </>}
        </>}
      </main>
      {showInspector && <><Splitter side="right" size={sizes.right} onSize={size => setSizes(current => ({ ...current, right: Math.min(430, Math.max(230, size)) }))} /><Inspector data={workspace} file={view === 'document' ? documentFile : null} meta={view === 'document' ? selected : undefined} onOpen={onOpen} native={nativeResult} onValidate={() => void validate()} validating={validating} tab={inspectTab} onTab={setInspectTab} onCopy={value => void copy(value)} onPacket={() => void capturePacket()} packetLoading={packetLoading} /></>}
    </div>
    <footer className="statusbar"><div className="status-left"><span><GitBranch size={13} /> {workspace ? liveBranch : '—'}</span><span><CircleDot size={13} />{files.filter(file => !file.valid).length} issues</span>{currentDrafts.length > 0 && <span>{currentDrafts.length} unsaved {currentDrafts.length === 1 ? 'draft' : 'drafts'}</span>}</div><div className="status-right">{view === 'document' && path && <span className="status-format">{/\.ya?ml$/.test(path) ? 'YAML' : 'Markdown'}</span>}<span><span className={'status-dot ' + (connected ? 'live' : '')} />{connected ? 'Watching files' : 'Reconnecting'}</span><span className="status-protocol">OpenSpec{workspace?.cliVersion ? ' ' + workspace.cliVersion : ''}</span></div></footer>
    {notice && <div className="toast" role="status"><CircleCheck size={17} />{notice}<IconButton label="Dismiss notification" onClick={() => setNotice('')}><X size={14} /></IconButton></div>}
    {palette && <StudioPalette key={palette} mode={palette} files={files} onOpen={onOpen} onNavigate={navigate} onClose={() => setPalette(null)} onTheme={toggleTheme} onCreate={openCreate} onFolder={() => { if (!actionGuard.current) setFolderDialog(true) }} />}
    {folderDialog && <FolderDialog onOpen={openFolder} onClose={() => setFolderDialog(false)} />}
    {changeDialog && <Modal title={changeDialog === 'create' ? 'New change' : 'Archive change'} onClose={() => { if (!busy) setChangeDialog('') }}><form className="form-dialog" onSubmit={event => { event.preventDefault(); void changeAction() }}>
      <div className="dialog-heading"><h2>{changeDialog === 'create' ? 'New change' : 'Archive change'}</h2><IconButton label="Close dialog" onClick={() => setChangeDialog('')} type="button" disabled={busy}><X size={17} /></IconButton></div>
      {changeDialog === 'create' ? <label>Change name<input name="change-name" autoFocus value={newName} onChange={event => setNewName(event.target.value)} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="add-session-reporting" /><small>Use lowercase words separated by hyphens.</small></label> : <p>Archive <strong>{change}</strong> with the native CLI. OpenSpec will validate the change and apply its specification deltas.</p>}
      {actionError && <pre role="alert" className="dialog-error">{actionError}</pre>}
      <div className="dialog-actions"><button className="button" type="button" onClick={() => setChangeDialog('')} disabled={busy}>Cancel</button><button className="button primary" type="submit" disabled={busy}>{busy ? 'Running…' : changeDialog === 'create' ? 'Create change' : 'Archive change'}</button></div>
    </form></Modal>}
    {packet && <Modal title="Agent work packet" onClose={() => setPacket('')}><div className="form-dialog">
      <div className="dialog-heading"><h2>Agent work packet</h2><IconButton label="Close dialog" onClick={() => setPacket('')}><X size={17} /></IconButton></div>
      <label>Immutable snapshot<textarea aria-label="Work packet JSON" value={packet} readOnly rows={13} spellCheck={false} /></label>
      <div className="dialog-actions"><button className="button primary" onClick={() => void copy(packet)}><Copy size={14} /> Copy JSON</button></div>
    </div></Modal>}
    {conflict && <Modal title="Resolve file conflict" onClose={() => setConflict(null)} className="merge-dialog"><div className="form-dialog">
      <div className="dialog-heading"><h2>Resolve file conflict</h2><IconButton label="Close dialog" onClick={() => setConflict(null)}><X size={17} /></IconButton></div>
      <p>{conflict.conflicts.length ? 'Both versions edited overlapping lines. Choose a version or edit the merge below.' : 'The draft and disk edits can be combined. Review the proposed result.'}</p>
      <div className="merge-sources"><details><summary>Base · {conflict.base.revision.slice(0, 8)}</summary><pre>{conflict.base.source}</pre></details><details><summary>On disk · {conflict.current.revision.slice(0, 8)}</summary><pre>{conflict.current.source}</pre></details><details><summary>Your draft</summary><pre>{conflict.proposed}</pre></details></div>
      <label>Merged source<textarea aria-label="Merged source" value={conflict.result} onChange={event => setConflict(current => current && { ...current, result: event.target.value })} spellCheck={false} /></label>
      <div className="dialog-actions"><button className="button" onClick={discardDraft}>Use disk version</button><button className="button" onClick={() => rebaseDraft(conflict.proposed)}>Keep my draft</button><button className="button primary" disabled={/^<<<<<<</m.test(conflict.result)} onClick={() => rebaseDraft(conflict.result)}>Use merged draft</button></div>
    </div></Modal>}
  </div>
}
