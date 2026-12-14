import { Activity as ActivityIcon, Archive, ArrowDownRight, ArrowRight, BookOpen, Box, Check, CheckCheck, ChevronRight, CircleAlert, CircleCheck, FileText, GitCommitHorizontal, GitPullRequest, Link2, Plus, SearchX, Workflow } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './trace-evidence.css'
import type { Activity, FileMeta, HistoryData, NativeResult, TraceLink, WorkspaceData } from './contracts.ts'
import { capabilityOf, changesIn, fileName, labelPath, request, shortDate, titleOf } from './workspace-ui.ts'

export type OpenFile = (path: string) => void

export function Empty({ icon, title, detail }: { icon?: React.ReactNode; title: string; detail?: string }) {
  return <div className="empty-state">{icon ?? <SearchX size={22} />}<strong>{title}</strong>{detail && <p>{detail}</p>}</div>
}

export function ViewHeading({ icon, title, detail, actions }: { icon: React.ReactNode; title: string; detail: string; actions?: React.ReactNode }) {
  return <header className="view-heading"><div className="view-heading-icon">{icon}</div><div><h1>{title}</h1><p>{detail}</p></div>{actions && <div className="view-actions">{actions}</div>}</header>
}

export function ActivityList({ items, onOpen, compact = false }: { items: Activity[]; onOpen: OpenFile; compact?: boolean }) {
  if (!items.length) return <Empty icon={<ActivityIcon size={20} />} title="No activity recorded" detail="File writes and external changes will appear here." />
  return <ul className={compact ? 'timeline compact' : 'timeline'}>{items.map((item, index) => <li key={String(item.time) + item.kind + index}>
    <div className="timeline-mark">{item.kind === 'written' ? <Check size={13} /> : <ActivityIcon size={13} />}</div>
    <div><strong>{item.message}</strong>
      {item.path && <button className="text-button mono" onClick={() => onOpen(item.path!)}>{compact ? fileName(item.path) : item.path}</button>}
      <small>{shortDate(item.time)}{item.branch ? ' · ' + item.branch : ''}</small>
    </div>
  </li>)}</ul>
}

interface ValidationResult extends NativeResult {
  data?: {
    summary?: { totals: { items: number; passed: number; failed: number } }
    items?: { id: string; type: string; valid: boolean; issues: { level: string; message: string }[] }[]
  }
}

function ProjectValidation() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<ValidationResult>()

  async function run() {
    setRunning(true)
    setResult(undefined)
    try {
      setResult(await request<ValidationResult>('/api/validate', { strict: true }))
    } catch (reason) {
      setResult({ ok: false, output: (reason as Error).message })
    } finally { setRunning(false) }
  }

  const totals = result?.data?.summary?.totals
  const failed = result?.data?.items?.filter(item => !item.valid) ?? []
  return <section className="view-section">
    <h2>OpenSpec project validation</h2>
    <p className="muted">Run the OpenSpec CLI against live specs and active changes.</p>
    <button className="button" onClick={() => void run()} disabled={running}>{running ? 'Validating…' : 'Run OpenSpec validation'}</button>
    {result && <div className="project-validation-result">
      <div className={'inline-notice ' + (result.ok ? 'success' : 'warning')} role="status">
        {totals ? `${totals.passed} of ${totals.items} passed · ${totals.failed} failed` : result.ok ? 'OpenSpec validation passed' : 'OpenSpec validation failed'}
      </div>
      {failed.map(item => <details key={item.type + ':' + item.id} className="archive-item" open>
        <summary><CircleAlert size={16} />{item.id}</summary>
        <ul>{item.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>
      </details>)}
      {!totals && result.output && <pre className="dialog-error">{result.output}</pre>}
    </div>}
  </section>
}

export function Overview({ workspace, onOpen, onChanges }: { workspace: WorkspaceData; onOpen: OpenFile; onChanges: () => void }) {
  const capabilities = workspace.files.filter(file => capabilityOf(file.path))
  const changes = [...changesIn(workspace.files)]
  const invalid = workspace.files.filter(file => !file.valid)
  return <div className="workspace-view">
    <ViewHeading icon={<Box size={22} />} title="Workspace overview" detail={workspace.name + ' · ' + (workspace.branch ?? 'Detached HEAD')} />
    <div className="overview-stats">
      <div><BookOpen size={17} /><strong>{capabilities.length}</strong><span>Capabilities</span></div>
      <button onClick={onChanges}><GitPullRequest size={17} /><strong>{changes.length}</strong><span>Active changes</span></button>
      <div><CircleCheck size={17} /><strong>{workspace.files.length - invalid.length}/{workspace.files.length}</strong><span>Pass Studio checks</span></div>
    </div>
    <section className="view-section"><h2>Studio document checks</h2>
      {invalid.length ? <div className="row-list">{invalid.map(file => <button key={file.path} className="data-row" onClick={() => onOpen(file.path)}><CircleAlert className="level-warning" size={17} /><div><strong>{titleOf(file.path)}</strong><small>{file.path}</small></div><ChevronRight size={15} /></button>)}</div>
        : <div className="inline-notice success"><CheckCheck size={18} /><span>All indexed documents pass Studio checks.</span></div>}
    </section>
    <ProjectValidation key={workspace.branch} />
    <section className="view-section"><h2>Active changes</h2>{changes.length ?
      <div className="row-list">{changes.map(([id, artifacts]) => <button key={id} className="data-row" onClick={() => onOpen(artifacts.find(file => file.path.endsWith('/proposal.md'))?.path ?? artifacts[0].path)}><GitPullRequest size={17} /><div><strong>{labelPath(id)}</strong><small>{id}</small></div><span>{artifacts.length} files</span><ChevronRight size={15} /></button>)}</div>
      : <Empty title="No active changes" />}</section>
    {!!workspace.overlaps?.length && <section className="view-section"><h2>Competing proposals</h2><div className="row-list">
      {workspace.overlaps.map(overlap => <div className="data-row trace-row" key={overlap.capability + ':' + overlap.requirement}>
        <CircleAlert size={17} className="level-warning" /><div><strong>{overlap.requirement}</strong><small>{overlap.capability}</small>
          {overlap.changes.map(change => <button className="text-button" key={change.path} onClick={() => onOpen(change.path)}>{labelPath(change.id)}</button>)}
        </div>
      </div>)}
    </div></section>}
    <section className="view-section"><h2>Recent activity</h2><ActivityList items={workspace.activity.slice(0, 6)} onOpen={onOpen} /></section>
  </div>
}

export function ChangeList({ files, onOpen, onCreate }: { files: FileMeta[]; onOpen: OpenFile; onCreate: () => void }) {
  const changes = [...changesIn(files)]
  return <div className="workspace-view">
    <ViewHeading icon={<GitPullRequest size={22} />} title="Change studio" detail="Proposals, designs, specifications, and implementation tasks." actions={<button className="button primary" onClick={onCreate}><Plus size={15} /> New change</button>} />
    {changes.length ? changes.map(([id, artifacts]) => <section className="view-section" key={id}><h2>{labelPath(id)} <code>{id}</code></h2><div className="row-list">{artifacts.map(file => <button key={file.path} className="data-row" onClick={() => onOpen(file.path)}><FileText size={17} /><div><strong>{titleOf(file.path)}</strong><small>{file.path.split(`/${id}/`)[1]}</small></div><ArrowRight size={15} /></button>)}</div></section>) : <Empty icon={<GitPullRequest size={22} />} title="No active changes" detail="Create a change to start planning in OpenSpec." />}
  </div>
}

export function WorkflowList({ files, onOpen }: { files: FileMeta[]; onOpen: OpenFile }) {
  const schemas = files.filter(file => /\/schemas\/[^/]+\/schema\.ya?ml$/.test(file.path))
  return <div className="workspace-view"><ViewHeading icon={<Workflow size={22} />} title="Workflow schemas" detail="Edit the native workflow artifacts and their dependencies." />
    {schemas.length ? <div className="row-list">{schemas.map(file => <button key={file.path} className="data-row" onClick={() => onOpen(file.path)}><Workflow size={17} /><div><strong>{titleOf(file.path)}</strong><small>{file.path}</small></div><ArrowRight size={15} /></button>)}</div> : <Empty icon={<Workflow size={22} />} title="No project workflow schemas" detail="Project schemas are loaded from openspec/schemas." />}
  </div>
}

function CommitDiff({ commit, path }: { commit: string; path?: string }) {
  const [diff, setDiff] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const query = new URLSearchParams({ commit })
    if (path) query.set('path', path)
    request<{ diff: string }>('/api/history/diff?' + query, undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted) setDiff(data.diff) })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [commit, path])

  if (error) return <p className="inline-notice warning" role="alert">{error}</p>
  if (diff === undefined) return <p className="inline-notice" role="status">Reading changes…</p>
  if (!diff) return <p className="inline-notice">No changes to display for these files.</p>
  return <pre className="history-diff" aria-label="Commit diff" tabIndex={0}><code>{diff.split('\n').map((line, index) => {
    const change = line.startsWith('+') && !line.startsWith('+++ ') ? 'added'
      : line.startsWith('-') && !line.startsWith('--- ') ? 'removed' : undefined
    return <span className={change} key={index}>{line}{'\n'}</span>
  })}</code></pre>
}

export function HistoryView({ files, onOpen, refreshKey, unversioned, path, onAllFiles }: {
  files: FileMeta[]; onOpen: OpenFile; refreshKey: string; unversioned: boolean; path?: string; onAllFiles: () => void
}) {
  const [history, setHistory] = useState<HistoryData>()
  const [page, setPage] = useState(0)
  const [selectedCommit, setSelectedCommit] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const query = new URLSearchParams({ page: String(page) })
    if (path) query.set('path', path)
    request<HistoryData>('/api/history?' + query, undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted) { setHistory(data); setError('') } })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [refreshKey, page, path])

  function goToPage(next: number) {
    setSelectedCommit('')
    setHistory(undefined)
    setError('')
    setPage(next)
  }

  return <div className="workspace-view"><ViewHeading icon={<GitCommitHorizontal size={22} />} title="Git history"
    detail={path ?? 'Repository commits and archived OpenSpec changes.'}
    actions={path && <button className="button" onClick={onAllFiles}>All OpenSpec files</button>} />
    {error && <div role="alert" className="inline-notice warning"><CircleAlert size={17} />{error}</div>}
    {!history && !error && <p className="muted">Reading Git history…</p>}
    {history && <>
      <section className="view-section"><h2>Commits</h2>
        {history.commits.length ? <div className="row-list">{history.commits.map(commit => <div className="history-commit" key={commit.hash}>
          <button className="data-row" aria-expanded={selectedCommit === commit.hash} onClick={() => setSelectedCommit(selected => selected === commit.hash ? '' : commit.hash)}>
            <GitCommitHorizontal size={17} /><div><strong>{commit.subject}</strong><small>{commit.author} · {shortDate(commit.date)}</small></div><code title={commit.hash}>{commit.shortHash}</code>
          </button>
          {selectedCommit === commit.hash && <CommitDiff key={commit.hash} commit={commit.hash} path={path} />}
        </div>)}</div> : unversioned ? <Empty title="Git history is unavailable" detail="This folder has no Git history. A Git checkout contains the commit history." /> : <Empty title={path ? 'No commits for this document' : 'No commits yet'} />}
        {(page > 0 || history.hasMore) && <div className="history-pagination">
          <button className="button" disabled={page === 0} onClick={() => goToPage(page - 1)}>Newer commits</button>
          <button className="button" disabled={!history.hasMore} onClick={() => goToPage(page + 1)}>Older commits</button>
        </div>}
      </section>
      {!path && <section className="view-section"><h2>Archived changes ({history.archived.length})</h2>{history.archived.length ? history.archived.map(change => {
        const artifacts = files.filter(file => file.path.startsWith(change.path.replace(/\/$/, '') + '/'))
        return <details className="archive-item" key={change.id}><summary><Archive size={17} />{labelPath(change.id)} <small>{change.id}</small></summary><div className="row-list">{artifacts.map(file => <button key={file.path} className="data-row" onClick={() => onOpen(file.path)}><FileText size={16} /><div><strong>{titleOf(file.path)}</strong><small>{file.path}</small></div><ArrowDownRight size={15} /></button>)}</div></details>
      }) : <Empty title="No archived changes" />}</section>}
    </>}
  </div>
}

interface EvidenceSnapshot {
  path: string
  source: string
  head: string
}

function EvidencePreview({ path, refreshKey, onClose }: { path: string; refreshKey: string; onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<EvidenceSnapshot>()
  const [error, setError] = useState('')
  const panel = useRef<HTMLElement>(null)

  useEffect(() => { panel.current?.scrollIntoView({ block: 'nearest' }) }, [path])

  useEffect(() => {
    const abort = new AbortController()
    setSnapshot(undefined)
    setError('')
    request<EvidenceSnapshot>('/api/evidence?path=' + encodeURIComponent(path), undefined, abort.signal)
      .then(value => { if (!abort.signal.aborted) setSnapshot(value) })
      .catch(reason => { if (!abort.signal.aborted) setError(String(reason.message)) })
    return () => abort.abort()
  }, [path, refreshKey])

  return <section ref={panel} className="view-section evidence-preview" aria-label="Tracked source preview">
    <div className="evidence-preview-heading">
      <div><h2>Tracked source</h2><code>{path}</code></div>
      <button className="button" onClick={onClose}>Close preview</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!snapshot && !error && <p role="status">Reading Git source…</p>}
    {snapshot && <>
      <p>Git revision <code title={snapshot.head}>{snapshot.head.slice(0, 12)}</code></p>
      <pre><code>{snapshot.source}</code></pre>
    </>}
  </section>
}

export function TraceabilityView({ onOpen, files, refreshKey }: { onOpen: OpenFile; files: FileMeta[]; refreshKey: string }) {
  const [links, setLinks] = useState<TraceLink[]>()
  const [error, setError] = useState('')
  const [evidencePath, setEvidencePath] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    request<{ links: TraceLink[] }>('/api/traceability', undefined, abort.signal)
      .then(data => { setLinks(data.links); setError('') })
      .catch(reason => { if (!abort.signal.aborted) setError(String(reason.message)) })
    return () => abort.abort()
  }, [refreshKey])

  function target(link: TraceLink) {
    const path = link.resolvedPath
    if (path) {
      const nativeFile = files.some(file => file.path === path)
      const select = nativeFile ? () => onOpen(path) : () => setEvidencePath(path)
      return <button className="text-button mono" onClick={select}
        aria-pressed={nativeFile ? undefined : evidencePath === path}>{link.target}</button>
    }
    if (link.kind === 'external' && /^https?:\/\//i.test(link.target)) {
      return <a className="text-button mono" href={link.target} target="_blank" rel="noreferrer">{link.target}</a>
    }
    return <code>{link.target}</code>
  }

  return <div className="workspace-view">
    <ViewHeading icon={<Link2 size={22} />} title="Traceability" detail="Follow references from specification artifacts to requirements, code, and tests." />
    {error && <div role="alert" className="inline-notice warning"><CircleAlert size={17} />{error}</div>}
    {!links && !error && <p className="muted">Indexing references…</p>}
    {evidencePath && <EvidencePreview path={evidencePath} refreshKey={refreshKey} onClose={() => setEvidencePath('')} />}
    {links && (links.length ? <div className="row-list">
      {links.map((link, index) => <div key={link.path + link.line + index} className="data-row trace-row">
        <Link2 size={16} />
        <div><strong>{link.label}</strong><button className="text-button mono" onClick={() => onOpen(link.path)}>{link.path}:{link.line}</button></div>
        <span className="chip">{link.kind}</span>
        {target(link)}
      </div>)}
    </div> : <Empty title="No traceability links found" detail="Markdown file references in OpenSpec documents are indexed here." />)}
  </div>
}
