import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  AlignLeft, ArrowRight, ArrowUp, BookOpen, Braces, ChevronDown, ChevronRight,
  CircleCheck, Code2, Edit3, FileCode2, GitCompareArrows, ListChecks, Plus, Search, Trash2, X,
} from 'lucide-react'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { applyDelta, editSpec, parseSpec, semanticDiff } from '../../../packages/spec/browser.ts'
import type { EditorProps } from './contracts.ts'
import './editor.css'

type Document = ReturnType<typeof parseSpec>
type Requirement = Document['requirements'][number]
type Scenario = Requirement['scenarios'][number]
type Command = Parameters<typeof editSpec>[1]
type Commit = (command: Command) => boolean
type Node = {
  type: string
  value?: string
  depth?: number
  url?: string
  alt?: string
  title?: string | null
  ordered?: boolean
  start?: number | null
  lang?: string | null
  children?: Node[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

const operationLabels = { BASE: 'Current', ADDED: 'Added', MODIFIED: 'Modified', REMOVED: 'Removed' }
const operationVerbs = { BASE: 'Add requirement', ADDED: 'Add requirement', MODIFIED: 'Modify requirement', REMOVED: 'Remove requirement' }
const requestOptions = { headers: { accept: 'application/json' } }

function textareaText(source: string): string {
  return source.replace(/\r\n?/g, '\n')
}

/** Apply the changed range in a textarea value to its unnormalized source. */
function applyTextareaEdit(source: string, value: string): string {
  const previous = textareaText(source)
  if (previous === value) return source
  let start = 0
  while (start < previous.length && start < value.length && previous[start] === value[start]) start += 1
  let oldEnd = previous.length
  let newEnd = value.length
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === value[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  let sourceStart = start
  let sourceEnd = oldEnd
  let precedingPairs = 0
  for (const pair of source.matchAll(/\r\n/g)) {
    const offset = pair.index - precedingPairs
    if (offset >= oldEnd) break
    if (offset < start) sourceStart += 1
    sourceEnd += 1
    precedingPairs += 1
  }
  const newline = source.slice(sourceStart).match(/\r\n|\r|\n/)?.[0] ??
    source.match(/\r\n|\r|\n/)?.[0] ?? '\n'
  return source.slice(0, sourceStart) + value.slice(start, newEnd).replaceAll('\n', newline) + source.slice(sourceEnd)
}

function safeUrl(url: string): string | undefined {
  const value = url.trim().replace(/[\u0000-\u0020\u007f]/g, '')
  return !value.startsWith('//') && (!/^[a-z][a-z0-9+.-]*:/i.test(value) || /^(https?:|mailto:)/i.test(value))
    ? value
    : undefined
}

// Keep checkbox state aligned with the native CLI, including padded and
// custom one-character markers. Only x/X is complete.
const taskLine = /^\s*(?:[-*+]|\d{1,9}[.)])\s*\[(?:\s*([^\]\s]?)\s*\](?![([])|\s+\])/
type TaskChange = (start: number, end: number, marker: string) => void

function Markdown({ text, onTask }: { text: string; onTask?: TaskChange }) {
  const tree = useMemo(() => fromMarkdown(text) as Node, [text])
  function render(node: Node, key: number): ReactNode {
    const children = () => node.children?.map(render)
    switch (node.type) {
      case 'text': return node.value
      case 'strong': return <strong key={key}>{children()}</strong>
      case 'emphasis': return <em key={key}>{children()}</em>
      case 'inlineCode': return <code key={key}>{node.value}</code>
      case 'paragraph': return <p key={key}>{children()}</p>
      case 'heading': {
        const Heading = `h${Math.max(2, node.depth ?? 2)}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
        return <Heading key={key}>{children()}</Heading>
      }
      case 'link': return <a key={key} href={safeUrl(node.url ?? '')} target="_blank" rel="noreferrer">{children()}</a>
      case 'linkReference':
      case 'imageReference': return <span key={key}>{children() ?? text.slice(node.position?.start.offset, node.position?.end.offset)}</span>
      case 'image': return <span key={key} className="ose-image-alt">{node.alt ?? 'Image'}</span>
      case 'break': return <br key={key} />
      case 'thematicBreak': return <hr key={key} />
      case 'blockquote': return <blockquote key={key}>{children()}</blockquote>
      case 'code': return <pre key={key}><code>{node.value}</code></pre>
      case 'list': return node.ordered ? <ol key={key} start={node.start ?? undefined}>{children()}</ol> : <ul key={key}>{children()}</ul>
      case 'listItem': {
        const start = node.position?.start.offset
        const task = onTask && start !== undefined && taskLine.exec(text.slice(start).split('\n', 1)[0])
        if (task && onTask && start !== undefined) {
          const boxStart = task[0].indexOf('[') + 1
          const boxEnd = task[0].lastIndexOf(']')
          const markerOffset = task[1] ? boxStart + task[0].slice(boxStart, boxEnd).indexOf(task[1]) : boxStart
          const markerWidth = boxStart === boxEnd ? 0 : 1
          const paragraph = node.children?.[0]
          const first = paragraph?.children?.[0]
          const checked = task[1]?.toLowerCase() === 'x'
          const label = first?.type === 'text' ? (first.value ?? '').replace(/^\[[^\]]*\][ \t]*/, '') : ''
          return <li key={key} className="ose-task">
            <label>
              <input type="checkbox" checked={checked} onChange={(event) => onTask(start + markerOffset, start + markerOffset + markerWidth, event.target.checked ? 'x' : ' ')} />
              <span>{label}{paragraph?.children?.slice(1).map(render)}</span>
            </label>
            {node.children?.slice(1).map(render)}
          </li>
        }
        return <li key={key}>{children()}</li>
      }
      case 'html': return null
      default: return node.children ? <span key={key}>{children()}</span> : (node.value ?? null)
    }
  }
  return <div className="ose-markdown">{tree.children?.map(render)}</div>
}

function TextEdit({ initial, change, close, label }: {
  initial: string
  change: (value: string) => boolean
  close: () => void
  label: string
}) {
  const [value, setValue] = useState(() => textareaText(initial))
  const [openedSource] = useState(initial)
  const sourceChanged = initial !== openedSource
  const input = useRef<HTMLTextAreaElement>(null)
  const inputId = useId()
  function format(opening: string, closing = opening) {
    const field = input.current
    if (!field) return
    const { selectionStart: start, selectionEnd: end } = field
    setValue(`${value.slice(0, start)}${opening}${value.slice(start, end)}${closing}${value.slice(end)}`)
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(start + opening.length, end + opening.length)
    })
  }
  return <form className="ose-edit" onSubmit={(event) => { event.preventDefault(); if (!sourceChanged && change(applyTextareaEdit(initial, value))) close() }}>
    <div className="ose-format-bar">
      <label htmlFor={inputId}>{label}</label>
      <div>
        <button type="button" title="Bold" aria-label="Bold" onClick={() => format('**')}><strong>B</strong></button>
        <button type="button" title="Italic" aria-label="Italic" onClick={() => format('_')}><em>I</em></button>
        <button type="button" title="Inline code" aria-label="Inline code" onClick={() => format('`')}><Code2 size={14} /></button>
        <button type="button" title="List item" aria-label="List item" onClick={() => format('- ', '')}><ListChecks size={14} /></button>
      </div>
    </div>
    <textarea ref={input} id={inputId} autoFocus value={value} onChange={(event) => setValue(event.target.value)} rows={Math.min(12, Math.max(4, value.split('\n').length + 1))} />
    {sourceChanged && <p className="ose-inline-error" role="status">This text changed on disk. Copy your text before reopening the editor.</p>}
    <div className="ose-edit-actions">
      <button className="ose-button" type="button" onClick={close}>Cancel</button>
      <button className="ose-button primary" type="submit" disabled={sourceChanged}>Apply to draft</button>
    </div>
  </form>
}

function TitleEdit({ initial, change, close, label }: {
  initial: string
  change: (value: string) => boolean
  close: () => void
  label: string
}) {
  const [value, setValue] = useState(initial)
  return <form className="ose-title-edit" onSubmit={(event) => { event.preventDefault(); if (change(value)) close() }}>
    <input aria-label={label} autoFocus required value={value} onChange={(event) => setValue(event.target.value)} />
    <button className="ose-button primary" type="submit">Apply</button>
    <button className="ose-icon" type="button" aria-label="Cancel rename" title="Cancel rename" onClick={close}><X size={14} /></button>
  </form>
}

function AddScenario({ confirm, close }: { confirm: (name: string, text: string) => boolean; close: () => void }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('- **WHEN** \n- **THEN** ')
  return <form className="ose-detail-form" onSubmit={(event) => { event.preventDefault(); if (confirm(name, text)) close() }}>
    <label>Scenario name<input autoFocus required value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label>Scenario steps<textarea required rows={4} value={text} onChange={(event) => setText(event.target.value)} /></label>
    <div className="ose-edit-actions">
      <button className="ose-button" type="button" onClick={close}>Cancel</button>
      <button className="ose-button primary" type="submit">Add scenario</button>
    </div>
  </form>
}

function ScenarioDetails({ scenario, requirement, commit }: { scenario: Scenario; requirement: Requirement; commit?: Commit }) {
  const [editing, setEditing] = useState<'name' | 'text' | null>(null)
  const id = requirement.id
  const scenarioId = scenario.id
  return <div className="ose-scenario">
    <div className="ose-scenario-heading">
      <CircleCheck size={15} className="ose-scenario-icon" aria-hidden />
      {editing === 'name' ? <TitleEdit initial={scenario.name} label="Scenario name" close={() => setEditing(null)}
        change={(name) => commit?.({ type: 'rename-scenario', id, scenarioId, name }) ?? false} /> : <h4>{scenario.name}</h4>}
      {commit && <div className="ose-icon-group">
        <button type="button" className="ose-icon" title="Rename scenario" aria-label={`Rename scenario ${scenario.name}`} onClick={() => setEditing('name')}><Edit3 size={13} /></button>
        <button type="button" className="ose-icon" title="Remove scenario from draft" aria-label={`Remove scenario ${scenario.name}`} onClick={() => commit({ type: 'remove-scenario', id, scenarioId })}><Trash2 size={13} /></button>
      </div>}
    </div>
    {editing === 'text' ? <TextEdit initial={scenario.text} label="Scenario steps" close={() => setEditing(null)}
      change={(text) => commit?.({ type: 'set-scenario-body', id, scenarioId, text }) ?? false} /> : <div className="ose-scenario-content">
      <Markdown text={scenario.text} />
      {commit && <button type="button" className="ose-text-button ose-scenario-edit" onClick={() => setEditing('text')}><Edit3 size={13} /> Edit steps</button>}
    </div>}
  </div>
}

function RequirementDetails({ requirement, commit }: { requirement: Requirement; commit?: Commit }) {
  const [editing, setEditing] = useState<'name' | 'body' | 'scenario' | null>(null)
  const id = requirement.id
  return <div className="ose-requirement-details">
    {editing === 'name' && <TitleEdit initial={requirement.name} label="Requirement name" close={() => setEditing(null)}
      change={(name) => commit?.({ type: 'rename-requirement', id, name }) ?? false} />}
    {editing === 'body' ? <TextEdit initial={requirement.text} label="Requirement description" close={() => setEditing(null)}
      change={(text) => commit?.({ type: 'set-requirement-body', id, text }) ?? false} /> : <div className="ose-description">
      <Markdown text={requirement.text} />
      {commit && <div className="ose-icon-group">
        <button type="button" className="ose-icon" title="Edit requirement" aria-label={`Edit requirement ${requirement.name}`} onClick={() => setEditing('body')}><Edit3 size={14} /></button>
        <button type="button" className="ose-icon" title="Rename requirement" aria-label={`Rename requirement ${requirement.name}`} onClick={() => setEditing('name')}><AlignLeft size={14} /></button>
        <button type="button" className="ose-icon" title="Remove requirement block from draft" aria-label={`Remove requirement block ${requirement.name}`} onClick={() => commit({ type: 'remove-requirement', id })}><Trash2 size={14} /></button>
      </div>}
    </div>}
    {requirement.operation !== 'REMOVED' && <>
      <div className="ose-scenario-label">
        <span>Scenarios</span><span className="ose-count">{requirement.scenarios.length}</span>
      </div>
      <div className="ose-scenarios">
        {requirement.scenarios.map((scenario) => <ScenarioDetails key={scenario.id} scenario={scenario} requirement={requirement} commit={commit} />)}
      </div>
      {editing === 'scenario' ? <AddScenario close={() => setEditing(null)}
        confirm={(name, text) => commit?.({ type: 'add-scenario', id, name, text }) ?? false} /> : commit &&
        <button type="button" className="ose-text-button ose-add-scenario" onClick={() => setEditing('scenario')}><Plus size={14} /> Add scenario</button>}
    </>}
  </div>
}

function RequirementList({ requirements, commit }: { requirements: Requirement[]; commit?: Commit }) {
  const [expanded, setExpanded] = useState<string[] | null>(null)
  const open = expanded ?? (requirements[0] ? [requirements[0].id] : [])
  return <div className="ose-requirements">
    {requirements.map((requirement) => {
      const isOpen = open.includes(requirement.id)
      const Icon = isOpen ? ChevronDown : ChevronRight
      return <article key={requirement.id} className={`ose-requirement ${isOpen ? 'expanded' : ''}`}>
        <button type="button" className="ose-requirement-trigger" aria-expanded={isOpen}
          onClick={() => setExpanded(isOpen ? open.filter((id) => id !== requirement.id) : [...open, requirement.id])}>
          <Icon size={16} />
          <span className="ose-requirement-name">{requirement.name}</span>
          {requirement.operation !== 'BASE' && <span className={`ose-operation ${requirement.operation.toLowerCase()}`}>{operationLabels[requirement.operation]}</span>}
          {requirement.operation === 'BASE' && <span className="ose-requirement-summary">{requirement.scenarios.length} {requirement.scenarios.length === 1 ? 'scenario' : 'scenarios'}</span>}
        </button>
        {isOpen && <RequirementDetails requirement={requirement} commit={commit} />}
      </article>
    })}
  </div>
}

function AddRequirement({ delta, baseline, commit, close }: { delta: boolean; baseline: Document | null; commit: Commit; close: () => void }) {
  const [operation, setOperation] = useState<Requirement['operation']>(delta ? 'ADDED' : 'BASE')
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [scenario, setScenario] = useState('')
  const [steps, setSteps] = useState('- **WHEN** \n- **THEN** ')
  const [copied, setCopied] = useState<Requirement>()
  const remove = operation === 'REMOVED'
  const modifying = operation === 'MODIFIED'
  const chooseExisting = baseline && (remove || modifying)
  function submit(event: FormEvent) {
    event.preventDefault()
    const scenarios = remove ? [] : copied?.scenarios ?? [{ name: scenario, text: steps }]
    if (commit({ type: 'add-requirement', name, text, operation, scenarios })) close()
  }
  return <form className="ose-detail-form ose-add-requirement" onSubmit={submit}>
    {delta && <label>Operation<select value={operation} onChange={(event) => {
      setOperation(event.target.value as Requirement['operation'])
      setName('')
      setText('')
      setCopied(undefined)
    }}>
      <option value="ADDED">Add requirement</option><option value="MODIFIED">Modify requirement</option><option value="REMOVED">Remove requirement</option>
    </select></label>}
    {chooseExisting ? <label>Requirement name<select required value={name} onChange={(event) => {
      const existing = baseline.requirements.find((requirement) => requirement.name === event.target.value)
      setName(event.target.value)
      setText(modifying ? existing?.text ?? '' : '')
      setCopied(modifying ? existing : undefined)
    }}>
      <option value="">Select a current requirement</option>
      {baseline.requirements.map((requirement) => <option key={requirement.id} value={requirement.name}>{requirement.name}</option>)}
    </select></label> : <label>Requirement name<input autoFocus required value={name} onChange={(event) => setName(event.target.value)} /></label>}
    <label>{remove ? 'Reason and migration' : 'Requirement description'}<textarea required rows={3} value={text} onChange={(event) => setText(event.target.value)} placeholder={remove ? '**Reason**: …\n**Migration**: …' : 'The system SHALL…'} /></label>
    {copied && <p className="ose-muted">The modification includes all {copied.scenarios.length} existing scenarios. Edit them in the draft after adding the requirement.</p>}
    {!remove && !copied && <>
      <label>Scenario name<input required value={scenario} onChange={(event) => setScenario(event.target.value)} /></label>
      <label>Scenario steps<textarea required rows={4} value={steps} onChange={(event) => setSteps(event.target.value)} /></label>
    </>}
    <div className="ose-edit-actions">
      <button className="ose-button" type="button" onClick={close}>Cancel</button>
      <button className="ose-button primary" type="submit">{operationVerbs[operation]}</button>
    </div>
  </form>
}

function StructuredSpec({ document, baseline, newCapability, commit }: {
  document: Document
  baseline: Document | null
  newCapability: boolean
  commit?: Commit
}) {
  const [purposeEditing, setPurposeEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const requirements = document.requirements.filter((requirement) =>
    [requirement.name, requirement.text, ...requirement.scenarios.map((scenario) => scenario.name)].some((text) => text.toLowerCase().includes(query.trim().toLowerCase())))
  return <div className="ose-document">
    {(document.purposeSpan || document.kind !== 'delta' || newCapability) && <section className="ose-purpose">
      <div className="ose-section-heading">
        <h2><BookOpen size={16} /> Purpose</h2>
        {commit && <button type="button" className="ose-icon" title="Edit purpose" aria-label="Edit purpose" onClick={() => setPurposeEditing(true)}><Edit3 size={14} /></button>}
      </div>
      {purposeEditing && commit ? <TextEdit initial={document.purpose ?? ''} label="Capability purpose" close={() => setPurposeEditing(false)}
        change={(text) => commit({ type: 'set-purpose', text })} /> : document.purpose ?
        <Markdown text={document.purpose} /> : <p className="ose-muted">Add the purpose of this capability.</p>}
    </section>}
    <section>
      <div className="ose-section-heading ose-requirements-heading">
        <h2><ListChecks size={17} /> Requirements <span className="ose-count">{document.requirements.length}</span></h2>
        <div className="ose-section-actions">
          {document.requirements.length >= 4 && <label className="ose-filter" title="Filter requirements"><Search size={14} /><input aria-label="Filter requirements" placeholder="Filter" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
          {commit && <button type="button" className="ose-button" onClick={() => setAdding(true)}><Plus size={15} /> Add requirement</button>}
        </div>
      </div>
      {adding && commit && <AddRequirement delta={document.kind === 'delta'} baseline={baseline} commit={commit} close={() => setAdding(false)} />}
      {requirements.length ? <RequirementList requirements={requirements} commit={commit} /> : <p className="ose-empty">{query ? 'No requirements match this filter.' : 'No requirement blocks in this file.'}</p>}
    </section>
  </div>
}

function SourceEditor({ source, onChange }: { source: string; onChange: (source: string) => void }) {
  const gutter = useRef<HTMLDivElement>(null)
  const value = textareaText(source)
  const lineCount = value.split('\n').length
  return <section className="ose-source" aria-label="Native source editor">
    <div className="ose-source-top"><span><FileCode2 size={15} /> Native source</span><span>{lineCount} {lineCount === 1 ? 'line' : 'lines'}</span></div>
    <div className="ose-source-body">
      <div ref={gutter} className="ose-gutter" aria-hidden>{Array.from({ length: lineCount }, (_, index) => <div key={index}>{index + 1}</div>)}</div>
      <textarea aria-label="Document source" autoCapitalize="off" autoCorrect="off" spellCheck={false} wrap="off" value={value}
        onScroll={(event) => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
          event.preventDefault()
          const field = event.currentTarget
          const { selectionStart: start, selectionEnd: end } = field
          onChange(applyTextareaEdit(source, value.slice(0, start) + '  ' + value.slice(end)))
          requestAnimationFrame(() => field.setSelectionRange(start + 2, start + 2))
        }}
        onChange={(event) => onChange(applyTextareaEdit(source, event.target.value))} />
    </div>
  </section>
}

function useBaseline(basePath: string | undefined, revision: string | undefined) {
  const [result, setResult] = useState<{ key: string; document?: Document; error?: string; previous?: boolean }>()
  const key = basePath && revision ? `${basePath}:${revision}` : undefined
  useEffect(() => {
    if (!basePath || !key) return
    const controller = new AbortController()
    fetch(`/api/file?path=${encodeURIComponent(basePath)}`, { ...requestOptions, signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as EditorProps['file'] & { message?: string }
        if (!response.ok) throw new Error(body.message ?? 'Could not read the current specification.')
        const fallback = typeof body.lastValid === 'string' ? body.lastValid : body.lastValid?.source
        const source = body.valid === false ? fallback : body.source
        if (source === undefined) throw new Error('The current specification has no valid revision to preview.')
        return { key, document: parseSpec(source, basePath), previous: body.valid === false }
      })
      .then(setResult)
      .catch((error: Error) => { if (error.name !== 'AbortError') setResult({ key, error: error.message }) })
    return () => controller.abort()
  }, [basePath, key])
  const current = key && result?.key === key ? result : undefined
  return { base: current?.document ?? null, previous: current?.previous, error: current?.error, loading: Boolean(key && !current) }
}

function Effective({ document, baseline, basePath, onOpen, mode }: {
  document: Document
  baseline: ReturnType<typeof useBaseline>
  basePath: string
  onOpen: EditorProps['onOpen']
  mode: 'preview' | 'diff'
}) {
  const { base, error, loading, previous } = baseline
  if (loading) return <p className="ose-empty" role="status">Reading the current specification…</p>
  if (error) return <p className="ose-empty" role="alert">{error}</p>
  const effective = applyDelta(base, document)
  const failed = effective.diagnostics.some((diagnostic) => diagnostic.severity === 'error')
  const diff = !failed && effective.document ? semanticDiff(base ?? parseSpec('', basePath), effective.document, effective.renames) : []
  return <div className="ose-document ose-effective">
    <div className="ose-section-heading">
      <h2>{mode === 'diff' ? 'Semantic diff' : 'Effective specification'}</h2>
      {base && <button type="button" className="ose-text-button" onClick={() => onOpen(basePath)}>Open current spec <ArrowRight size={14} /></button>}
    </div>
    {previous && <p className="ose-empty" role="status">The current file is invalid. This preview uses its last valid revision.</p>}
    {effective.diagnostics.length > 0 && <ul className="ose-diagnostics">
      {effective.diagnostics.map((diagnostic, index) => <li key={index}>{diagnostic.message}</li>)}
    </ul>}
    {failed ? <p className="ose-empty">Resolve the delta diagnostics to preview proposed behavior.</p> : mode === 'diff' ? <div className="ose-diff">
      {diff.length ? diff.map((item, index) => <article key={`${item.name}:${index}`} className="ose-diff-item">
        <header><span className={`ose-operation ${item.type}`}>{item.type}</span><h3>{item.name}</h3></header>
        <div className="ose-diff-columns">
          {item.before && <section><h4>Current</h4><Markdown text={item.before.text} />
            {item.before.scenarios.map((scenario) => <ScenarioDetails key={scenario.id} requirement={item.before!} scenario={scenario} />)}</section>}
          {item.after && <section><h4>Proposed</h4><Markdown text={item.after.text} />
            {item.after.scenarios.map((scenario) => <ScenarioDetails key={scenario.id} requirement={item.after!} scenario={scenario} />)}</section>}
        </div>
      </article>) : <p className="ose-empty">This delta leaves behavior unchanged.</p>}
    </div> : <div className="ose-preview-columns">
      <section><h3>Current</h3>{base ? <RequirementList requirements={base.requirements} /> : <p className="ose-empty">This capability is new.</p>}</section>
      <section><h3>Proposed</h3><RequirementList requirements={effective.requirements} /></section>
    </div>}
  </div>
}

function MarkdownEditor({ path, source, onChange }: { path: string; source: string; onChange?: (source: string) => void }) {
  const [editing, setEditing] = useState(false)
  const isTasks = /\/tasks\.md$/.test(path)
  const tasks = useMemo(() => {
    const matches = source.split('\n').flatMap((line) => {
      const match = taskLine.exec(line)
      return match ? [match] : []
    })
    return { total: matches.length, completed: matches.filter((match) => match[1]?.toLowerCase() === 'x').length }
  }, [source])
  return <div className="ose-document ose-generic">
    <div className="ose-section-heading">
      {isTasks ? <h2><ListChecks size={17} /> {tasks.completed} of {tasks.total} tasks completed</h2> : <h2><AlignLeft size={17} /> Document</h2>}
      {onChange && <button type="button" className="ose-button" onClick={() => setEditing(true)}><Edit3 size={14} /> Edit Markdown</button>}
    </div>
    {editing && onChange ? <TextEdit initial={source} label="Document Markdown" close={() => setEditing(false)} change={(text) => {
      onChange(text)
      return true
    }} /> : <Markdown text={source} onTask={isTasks && onChange ? (start, end, marker) => {
      onChange(source.slice(0, start) + marker + source.slice(end))
    } : undefined} />}
  </div>
}

function DeltaRenames({ document, commit }: { document: Document; commit?: Commit }) {
  const [adding, setAdding] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const renames = document.renames
  function add(event: FormEvent) {
    event.preventDefault()
    if (commit?.({ type: 'add-rename', from, to })) {
      setAdding(false)
      setFrom('')
      setTo('')
    }
  }
  return <section className="ose-document ose-renames">
    <div className="ose-section-heading">
      <h2>Renamed requirements <span className="ose-count">{renames.length}</span></h2>
      {commit && <button type="button" className="ose-button" onClick={() => setAdding(true)}><Plus size={14} /> Add rename</button>}
    </div>
    {adding && commit && <form className="ose-detail-form" onSubmit={add}>
      <label>Current name<input autoFocus required value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label>Proposed name<input required value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <div className="ose-edit-actions">
        <button className="ose-button" type="button" onClick={() => setAdding(false)}>Cancel</button>
        <button className="ose-button primary" type="submit">Add rename to draft</button>
      </div>
    </form>}
    {renames.length > 0 && <ul>{renames.map((rename) => <li key={rename.id}>
      <span>{rename.from}</span><ArrowRight size={14} /><strong>{rename.to}</strong>
      {commit && <button type="button" className="ose-icon" title="Remove rename from draft" aria-label={`Remove rename from ${rename.from}`} onClick={() => commit({ type: 'remove-rename', id: rename.id })}><Trash2 size={14} /></button>}
    </li>)}</ul>}
  </section>
}

export default function Editor(props: EditorProps) {
  const { file, source, onChange, mode } = props
  const path = file.path
  const isSpec = /\/specs\/.+\/spec\.md$/.test(path)
  return <DocumentEditor key={path} {...props} path={path} isSpec={isSpec} mode={mode} source={source} onChange={onChange} />
}

function DocumentEditor({ path, isSpec, file, source, onChange, mode, files, onOpen }: EditorProps & { path: string; isSpec: boolean }) {
  const [deltaMode, setDeltaMode] = useState<'delta' | 'preview' | 'diff'>('delta')
  const [error, setError] = useState<string | null>(null)
  const lastValid = typeof file.lastValid === 'string' ? file.lastValid : file.lastValid?.source
  const showingPrevious = file.valid === false && source === file.source && lastValid !== undefined
  const projection = showingPrevious ? lastValid : source
  const document = useMemo(() => isSpec ? parseSpec(projection, path) : null, [isSpec, path, projection])
  const capabilityFile = path.match(/^openspec\/changes\/(?:archive\/)?[^/]+\/specs\/(.+)$/)?.[1]
  const basePath = capabilityFile ? `openspec/specs/${capabilityFile}` : undefined
  const baseRevision = files.find((file) => file.path === basePath)?.revision
  const baseline = useBaseline(basePath, baseRevision)
  if (mode === 'source' || !path.endsWith('.md')) return <SourceEditor source={source} onChange={onChange} />
  const previousNote = showingPrevious && <p className="ose-empty" role="status">Showing the last valid revision. Open Source to repair the version on disk.</p>
  if (!document) return <div className="ose-document">
    {previousNote}
    <MarkdownEditor path={path} source={projection} onChange={showingPrevious ? undefined : onChange} />
  </div>
  const commit: Commit = (command) => {
    try {
      onChange(editSpec(document, command))
      setError(null)
      return true
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
      return false
    }
  }
  const edit = showingPrevious ? undefined : commit
  return <div className="ose-editor">
    {previousNote}
    {basePath && <div className="ose-delta-tabs" role="group" aria-label="Delta views">
      <button type="button" aria-pressed={deltaMode === 'delta'} onClick={() => setDeltaMode('delta')}><Braces size={15} /> Delta</button>
      <button type="button" aria-pressed={deltaMode === 'preview'} onClick={() => setDeltaMode('preview')}><ArrowUp size={15} /> Effective preview</button>
      <button type="button" aria-pressed={deltaMode === 'diff'} onClick={() => setDeltaMode('diff')}><GitCompareArrows size={15} /> Semantic diff</button>
    </div>}
    {error && <div className="ose-error" role="alert"><span>{error}</span><button className="ose-icon" type="button" aria-label="Dismiss editor error" onClick={() => setError(null)}><X size={15} /></button></div>}
    {deltaMode === 'delta' || !basePath ? <>
      <StructuredSpec document={document} baseline={baseline.base} newCapability={Boolean(basePath && !baseRevision)} commit={edit} />
      {document.kind === 'delta' && <DeltaRenames document={document} commit={edit} />}
    </> : <Effective document={document} baseline={baseline} basePath={basePath} onOpen={onOpen} mode={deltaMode} />}
  </div>
}
