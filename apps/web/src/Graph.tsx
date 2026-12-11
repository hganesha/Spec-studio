import { useCallback, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Background, BackgroundVariant, Controls, MarkerType, Position, ReactFlow,
} from '@xyflow/react';
import type { Connection, Edge, Node, NodeChange } from '@xyflow/react';
import {
  ArrowDownRight, ArrowLeft, ArrowRight, CircleAlert, FileCode2, FileText, Folder, GitMerge,
  GitPullRequest, Layers3, Plus, Search, Trash2, Workflow, X,
} from 'lucide-react';
import {
  editWorkflowSchema, parseWorkflowSchema,
} from '../../../packages/schema/index.ts';
import type { ArtifactField, SchemaCommand, SchemaDiagnostic, WorkflowArtifact } from '../../../packages/schema/index.ts';
import type { EditorProps, FileMeta } from './contracts.ts';
import { capabilityOf, fileName, labelPath } from './workspace-ui.ts';
import '@xyflow/react/dist/style.css';
import './graph.css';

type GraphNode = Node<{ label: ReactNode }>;
type NodeGeometry = Partial<Pick<GraphNode, 'position' | 'measured'>>;

interface FlowStageProps {
  label: string;
  nodes: GraphNode[];
  edges: Edge[];
  onSelect: (id: string) => void;
  onOpen?: (id: string) => void;
  onConnect?: (connection: Connection) => void;
}

function FlowStage({ label, nodes, edges, onSelect, onOpen, onConnect }: FlowStageProps) {
  const [geometry, setGeometry] = useState(() => new Map<string, NodeGeometry>());
  const updateGeometry = useCallback((changes: NodeChange<GraphNode>[]) => {
    setGeometry(current => {
      let next: Map<string, NodeGeometry> | undefined;
      for (const change of changes) {
        if (change.type !== 'position' && change.type !== 'dimensions') continue;
        const previous = (next ?? current).get(change.id) ?? {};
        let updated: NodeGeometry;
        if (change.type === 'position') {
          if (!change.position || (previous.position?.x === change.position.x && previous.position.y === change.position.y)) continue;
          updated = { ...previous, position: change.position };
        } else {
          if (!change.dimensions || (previous.measured?.width === change.dimensions.width && previous.measured.height === change.dimensions.height)) continue;
          updated = { ...previous, measured: change.dimensions };
        }
        next ??= new Map(current);
        next.set(change.id, updated);
      }
      return next ?? current;
    });
  }, []);
  // React Flow resets handle bounds when a controlled node is replaced without
  // its measurements, even when the unchanged DOM will never resize again.
  const controlledNodes = useMemo(() => nodes.map(node => ({ ...node, ...geometry.get(node.id) })), [nodes, geometry]);
  return <div className="studio-flow-stage" aria-label={label}>
    <ReactFlow<GraphNode>
      nodes={controlledNodes}
      edges={edges}
      onNodesChange={updateGeometry}
      onNodeClick={(_, node) => onSelect(node.id)}
      onNodeDoubleClick={onOpen ? (_, node) => onOpen(node.id) : undefined}
      nodesConnectable={Boolean(onConnect)}
      onConnect={onConnect}
      edgesFocusable={false}
      nodesFocusable={false}
      elementsSelectable={false}
      deleteKeyCode={null}
      minZoom={0.15}
      maxZoom={1.8}
      fitView
      fitViewOptions={{ padding: 0.18, maxZoom: 1.08 }}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={17} size={1} />
      <Controls position="bottom-right" showInteractive={false} />
    </ReactFlow>
  </div>;
}

interface TileProps {
  title: string;
  detail: string;
  icon: ReactNode;
  name: string;
  onSelect: () => void;
}
function Tile({ title, detail, icon, name, onSelect }: TileProps) {
  return <button type="button" className="studio-flow-tile" aria-label={name} onClick={event => {
    event.stopPropagation();
    onSelect();
  }}>
    <span className="studio-flow-tile-icon">{icon}</span>
    <span className="studio-flow-tile-text"><strong title={title}>{title}</strong><small title={detail}>{detail}</small></span>
  </button>;
}

function graphEdge(source: string, target: string, active: boolean): Edge {
  return {
    id: JSON.stringify([source, target]),
    type: 'smoothstep',
    source,
    target,
    selectable: false,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: active ? 'var(--accent)' : 'var(--flow-edge)' },
    style: { stroke: active ? 'var(--accent)' : 'var(--flow-edge)', strokeWidth: 1.5 },
  };
}

type WorkflowProps = EditorProps & { embedded?: boolean };

export function WorkflowView(props: WorkflowProps) {
  return <WorkflowDocument key={props.file.path} {...props} />;
}

function WorkflowDocument({ file, source, onChange, mode, onOpen, files, embedded = false }: WorkflowProps) {
  const projection = useMemo(() => parseWorkflowSchema(source), [source]);
  const lastGood = typeof file.lastValid === 'string' ? file.lastValid : file.lastValid?.source;
  const lastGoodProjection = useMemo(() => lastGood === undefined ? null : parseWorkflowSchema(lastGood), [lastGood]);
  const graph = projection.schema ? projection : lastGoodProjection ?? projection;
  const schema = graph.schema;
  const usingLastGood = graph !== projection;
  const [selectedId, select] = useState<string | null>(null);
  const [newArtifact, setNewArtifact] = useState(false);
  const [error, setError] = useState('');
  const artifact = schema?.artifacts.find(item => item.id === selectedId);
  const templateDir = file.path.substring(0, file.path.lastIndexOf('/') + 1) + 'templates/';
  const templates = useMemo(() => files.filter(item => item.path.startsWith(templateDir)).map(item => item.path.slice(templateDir.length)), [files, templateDir]);

  function selectArtifact(id: string) {
    setNewArtifact(false);
    setError('');
    select(id);
  }
  function apply(commands: SchemaCommand[], nextSelection?: string | null): boolean {
    try {
      const result = commands.reduce(editWorkflowSchema, source);
      setError('');
      if (result !== source) onChange(result);
      if (nextSelection !== undefined) select(nextSelection);
      setNewArtifact(false);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  }
  function connect({ source: prerequisite, target }: Connection) {
    if (usingLastGood || !prerequisite || !target) return;
    apply([{ type: 'set-dependency', artifact: target, prerequisite, enabled: true }], target);
  }

  const depths = new Map<string, number>();
  const rows = new Map<number, number>();
  const nodes: GraphNode[] = [];
  const edges: Edge[] = [];
  if (schema) {
    const byId = new Map(schema.artifacts.map(item => [item.id, item]));
    for (const id of graph.order) {
      depths.set(id, Math.max(-1, ...(byId.get(id)?.requires.map(parent => depths.get(parent) ?? -1) ?? [])) + 1);
    }
    const byDepth = new Map<number, WorkflowArtifact[]>();
    for (const item of schema.artifacts) {
      const depth = depths.get(item.id) ?? 0;
      const previous = byDepth.get(depth) ?? [];
      byDepth.set(depth, [...previous, item]);
    }
    const maxRows = Math.max(...[...byDepth.values()].map(group => group.length));
    for (const item of schema.artifacts) {
      const depth = depths.get(item.id) ?? 0;
      const row = rows.get(depth) ?? 0;
      rows.set(depth, row + 1);
      const offset = (maxRows - (byDepth.get(depth)?.length ?? 1)) * 48;
      nodes.push({
        id: item.id,
        data: { label: <Tile
          title={labelPath(item.id)}
          name={`Select ${item.id}`}
          detail={item.generates}
          icon={<FileText size={15} />}
          onSelect={() => selectArtifact(item.id)}
        /> },
        position: { x: depth * 217, y: row * 96 + offset },
        className: `studio-flow-node${artifact?.id === item.id ? ' is-selected' : ''}`,
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
      });
      for (const prerequisite of new Set(item.requires)) {
        if (byId.has(prerequisite)) edges.push(graphEdge(prerequisite, item.id, item.id === selectedId || prerequisite === selectedId));
      }
    }
  }

  return <section className="studio-graph">
    <header className={`studio-graph-heading${embedded ? ' studio-graph-heading-embedded' : ''}`}>
      {!embedded && <div className="studio-graph-heading-icon"><Workflow size={23} /></div>}
      <div className="studio-workflow-heading-text">
        {!embedded && <h1>{schema ? labelPath(schema.name) : labelPath(file.path.split('/').at(-2) ?? 'Workflow')}</h1>}
        <p>{schema?.description || 'Design the artifacts and dependencies in this OpenSpec workflow.'}</p>
      </div>
      {mode !== 'source' && schema && !usingLastGood && <button type="button" className="studio-graph-btn" onClick={() => {
        select(null);
        setError('');
        setNewArtifact(true);
      }}><Plus size={15} /> Add artifact</button>}
    </header>
    <Diagnostics diagnostics={projection.diagnostics} error={error} />
    {mode === 'source' ? <label className="studio-graph-source">
      <span><FileCode2 size={15} /> Workflow YAML</span>
      <textarea aria-label="Workflow YAML" spellCheck={false} value={source} onChange={event => onChange(event.target.value)} />
    </label> : schema ? <>
      {usingLastGood && <p className="studio-graph-notice"><CircleAlert size={15} /> Showing the last valid graph. Fix the current YAML in Source mode to resume editing.</p>}
      <div className="studio-graph-caption"><span><GitMerge size={15} /> Artifact dependencies</span><span>{nodes.length} artifacts · {edges.length} connections</span></div>
      <FlowStage label="Artifact dependency graph" nodes={nodes} edges={edges} onSelect={selectArtifact} onConnect={usingLastGood ? undefined : connect} />
      {!usingLastGood && newArtifact && <ArtifactDetails
        key="new-artifact"
        artifact={null}
        candidates={schema.artifacts}
        templates={templates}
        onCancel={() => { setNewArtifact(false); setError(''); }}
        onApply={apply}
      />}
      {!usingLastGood && artifact && <ArtifactDetails
        key={artifact.id}
        artifact={artifact}
        candidates={schema.artifacts}
        templates={templates}
        onCancel={() => select(null)}
        onApply={apply}
        onOpen={templates.includes(artifact.template) ? () => onOpen(templateDir + artifact.template) : undefined}
      />}
      {!artifact && !newArtifact && <p className="studio-graph-help">Select an artifact to edit its fields and prerequisites. Drag between a source and target handle to link them.</p>}
      {schema.apply && <div className="studio-workflow-apply">
        <span><GitPullRequest size={15} /> Apply gate</span>
        <div>{schema.apply.requires.map((id, index) => <button type="button" key={id + index} onClick={() => selectArtifact(id)}>{id}</button>)}</div>
        {schema.apply.tracks && <code>{schema.apply.tracks}</code>}
      </div>}
    </> : <p className="studio-graph-notice"><CircleAlert size={15} /> Open Source mode to repair the workflow YAML.</p>}
  </section>;
}

function Diagnostics({ diagnostics, error }: { diagnostics: SchemaDiagnostic[]; error: string }) {
  if (!diagnostics.length && !error) return null;
  return <div className="studio-graph-diagnostics" aria-live="polite">
    {error && <div className="studio-graph-error"><CircleAlert size={15} /> {error}</div>}
    {diagnostics.map((diagnostic, index) => <div key={`${diagnostic.message}-${index}`} className={`studio-graph-${diagnostic.severity}`}>
      <CircleAlert size={15} /> <span>{diagnostic.path && <code>{diagnostic.path} · </code>}{diagnostic.message}</span>
    </div>)}
  </div>;
}

const fields: { key: ArtifactField; label: string; required?: boolean; multiline?: boolean }[] = [
  { key: 'id', label: 'Artifact ID', required: true },
  { key: 'generates', label: 'Output path', required: true },
  { key: 'template', label: 'Template path', required: true },
  { key: 'description', label: 'Artifact description', multiline: true },
  { key: 'instruction', label: 'Instructions', multiline: true },
];

function propertyValues(artifact: WorkflowArtifact | null): Record<ArtifactField, string> {
  return {
    id: artifact?.id ?? '',
    generates: artifact?.generates ?? '',
    template: artifact?.template ?? '',
    description: artifact?.description ?? '',
    instruction: artifact?.instruction ?? '',
  };
}

interface ArtifactDetailsProps {
  artifact: WorkflowArtifact | null;
  candidates: WorkflowArtifact[];
  templates: string[];
  onApply: (commands: SchemaCommand[], nextSelection?: string | null) => boolean;
  onCancel: () => void;
  onOpen?: () => void;
}

function ArtifactDetails({ artifact, candidates, templates, onApply, onCancel, onOpen }: ArtifactDetailsProps) {
  const [values, setValues] = useState(() => propertyValues(artifact));
  const [previousArtifact, rememberArtifact] = useState(() => propertyValues(artifact));
  const [prerequisite, setPrerequisite] = useState('');
  const current = propertyValues(artifact);
  const fieldsChanged = fields.some(field => values[field.key] !== previousArtifact[field.key]);
  const sourceChanged = fields.some(field => current[field.key] !== previousArtifact[field.key]);
  const isStale = fieldsChanged && sourceChanged;
  const shown = !fieldsChanged && sourceChanged ? current : values;
  const options = candidates.filter(candidate => candidate.id !== artifact?.id && !artifact?.requires.includes(candidate.id));
  const templateList = `studio-templates-${artifact?.id ?? 'new'}`;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isStale) return;
    if (!artifact) {
      onApply([{ type: 'add-artifact', artifact: {
        ...shown,
        id: shown.id.trim(),
        instruction: shown.instruction || undefined,
        requires: [],
      } }], shown.id.trim());
      return;
    }
    // Rename last because every earlier command addresses the original artifact.
    const commands: SchemaCommand[] = [...fields.filter(field => field.key !== 'id'), fields[0]].flatMap(({ key }) => (
      shown[key] === current[key] ? [] : [{ type: 'set-artifact-field', id: artifact.id, field: key, value: shown[key] }]
    ));
    if (onApply(commands, shown.id)) rememberArtifact(shown);
  }

  return <section className="studio-graph-details" aria-label={artifact ? `Edit ${artifact.id}` : 'Create artifact'}>
    <div className="studio-graph-details-heading">
      <div><FileText size={17} /><h2>{artifact ? labelPath(artifact.id) : 'New artifact'}</h2></div>
      <button type="button" className="studio-graph-iconbtn" aria-label="Close artifact details" onClick={onCancel}><X size={16} /></button>
    </div>
    {isStale && <div className="studio-graph-notice"><CircleAlert size={15} />
      The artifact changed while you were editing its fields.
      <button type="button" className="studio-graph-btn" onClick={() => { setValues(current); rememberArtifact(current); }}>Reload fields</button>
    </div>}
    <form className="studio-graph-form" onSubmit={save}>
      {fields.map(field => {
        const update = (value: string) => {
          if (!fieldsChanged && sourceChanged) rememberArtifact(current);
          setValues({ ...shown, [field.key]: value });
        };
        return <label key={field.key} className={field.multiline ? 'studio-graph-multiline' : ''}>
          <span>{field.label}</span>
          {field.multiline
            ? <textarea rows={field.key === 'instruction' ? 3 : 2} value={shown[field.key]} onChange={event => update(event.target.value)} />
            : <input
              list={field.key === 'template' ? templateList : undefined}
              required={field.required}
              value={shown[field.key]}
              onChange={event => update(event.target.value)}
              spellCheck={false}
            />}
        </label>;
      })}
      <datalist id={templateList}>{templates.map(template => <option key={template} value={template} />)}</datalist>
      <div className="studio-graph-form-actions">
        {onOpen && <button type="button" className="studio-graph-btn" onClick={onOpen}><FileCode2 size={15} /> Open template</button>}
        <button type="submit" className="studio-graph-btn is-primary" disabled={isStale || Boolean(artifact && !fieldsChanged)}>{artifact ? 'Apply changes' : 'Create artifact'}</button>
      </div>
    </form>
    {artifact && <div className="studio-graph-dependencies">
      <h3>Prerequisites</h3>
      {artifact.requires.length ? <ul>{[...new Set(artifact.requires)].map(id => <li key={id}>
        <code>{id}</code>
        <button type="button" className="studio-graph-iconbtn" aria-label={`Remove dependency ${id}`} onClick={() => onApply([{ type: 'set-dependency', artifact: artifact.id, prerequisite: id, enabled: false }])}><X size={14} /></button>
      </li>)}</ul> : <span className="studio-graph-empty">No prerequisites.</span>}
      <form onSubmit={event => {
        event.preventDefault();
        if (prerequisite && onApply([{ type: 'set-dependency', artifact: artifact.id, prerequisite, enabled: true }])) setPrerequisite('');
      }} className="studio-graph-dependency-form">
        <label><span>Prerequisite</span><select value={prerequisite} onChange={event => setPrerequisite(event.target.value)}>
          <option value="">Select an artifact</option>
          {options.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.id}</option>)}
        </select></label>
        <button type="submit" className="studio-graph-btn" disabled={!prerequisite}><Plus size={14} /> Add dependency</button>
      </form>
      <button type="button" className="studio-graph-btn studio-graph-remove" onClick={() => onApply([{ type: 'remove-artifact', id: artifact.id }], null)}>
        <Trash2 size={14} /> Remove artifact
      </button>
    </div>}
  </section>;
}

interface Directory {
  id: string;
  title: string;
  path?: string;
  deltas: { id: string; path: string }[];
  children: Directory[];
}

function capabilityTree(files: FileMeta[]): Directory {
  const root: Directory = { id: '', title: 'Specifications', deltas: [], children: [] };
  const byId = new Map([['', root]]);
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const baseline = capabilityOf(file.path);
    const delta = /^openspec\/changes\/(?!archive\/)([^/]+)\/specs\/(.+)\/spec\.md$/u.exec(file.path);
    const capability = baseline ?? delta?.[2];
    if (!capability) continue;
    const segments = capability.split('/');
    let parent = root;
    for (const [index, segment] of segments.entries()) {
      const id = segments.slice(0, index + 1).join('/');
      let directory = byId.get(id);
      if (!directory) {
        directory = { id, title: labelPath(segment), deltas: [], children: [] };
        parent.children.push(directory);
        byId.set(id, directory);
      }
      parent = directory;
    }
    if (baseline) parent.path = file.path;
    if (delta) parent.deltas.push({ id: delta[1], path: file.path });
  }
  return root;
}

function capabilityFilter(item: Directory, query: string): Directory | null {
  if (!query || item.id.toLowerCase().includes(query) || item.title.toLowerCase().includes(query)) return item;
  const children = item.children.flatMap(child => {
    const filtered = capabilityFilter(child, query);
    return filtered ? [filtered] : [];
  });
  return children.length ? { ...item, children } : null;
}

function findCapability(tree: Directory, id: string): Directory | undefined {
  if (tree.id === id) return tree;
  for (const child of tree.children) {
    const found = findCapability(child, id);
    if (found) return found;
  }
}

function capabilityCount(directory: Directory): number {
  return Number(Boolean(directory.path || directory.deltas.length)) + directory.children.reduce((count, child) => count + capabilityCount(child), 0);
}

const capabilityRoot = '@specifications';

export function CapabilityCanvas({ files, onOpen, path }: { files: FileMeta[]; onOpen: (path: string) => void; path?: string }) {
  const tree = useMemo(() => capabilityTree(files), [files]);
  const [selection, setSelection] = useState(() => path ? capabilityOf(path) ?? '' : '');
  const [focus, setFocus] = useState('');
  const [query, setQuery] = useState('');
  const focusTree = findCapability(tree, focus) ?? tree;
  const filtered = capabilityFilter(focusTree, query.trim().toLowerCase());
  const detail = findCapability(tree, selection);
  const nodes: GraphNode[] = [];
  const edges: Edge[] = [];
  let leaf = 0;
  function layout(directory: Directory, depth: number, parent?: string): number {
    const id = directory.id || capabilityRoot;
    const locations = directory.children.map(child => layout(child, depth + 1, id));
    const height = locations.length ? (locations[0] + locations[locations.length - 1]) / 2 : leaf++ * 81;
    const folder = directory.children.length > 0 || !directory.id;
    nodes.push({
      id,
      data: { label: <Tile
        title={directory.title}
        detail={folder ? `${capabilityCount(directory)} capabilities` : directory.path ? 'spec.md' : 'Proposed capability'}
        icon={folder ? <Folder size={15} /> : <FileText size={15} />}
        name={`Select ${directory.title}`}
        onSelect={() => setSelection(directory.id)}
      /> },
      position: { x: depth * 215, y: height },
      className: `studio-flow-node${folder ? ' is-directory' : ''}${detail?.id === directory.id ? ' is-selected' : ''}`,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    });
    if (parent) edges.push(graphEdge(parent, id, detail?.id === directory.id));
    return height;
  }
  if (filtered && (filtered.children.length || filtered.path || filtered.deltas.length)) layout(filtered, 0);

  function openFromNode(id: string) {
    const item = findCapability(tree, id === capabilityRoot ? '' : id);
    if (item?.path) onOpen(item.path);
    else if (item?.children.length) {
      setFocus(item.id);
      setQuery('');
    } else if (item?.deltas.length === 1) onOpen(item.deltas[0].path);
  }

  return <section className="studio-graph">
    <header className="studio-graph-heading">
      <div className="studio-graph-heading-icon"><Layers3 size={22} /></div>
      <div><h1>Capability map</h1><p>Explore the native specification hierarchy and changes that affect each capability.</p></div>
    </header>
    <div className="studio-graph-caption">
      <span>{focus && <button type="button" className="studio-graph-iconbtn" title="Back to parent directory" aria-label="Back to parent directory" onClick={() => {
        const parent = focus.split('/').slice(0, -1).join('/');
        setFocus(parent);
        setSelection(parent);
      }}><ArrowLeft size={15} /></button>}<Folder size={15} /> {focus || 'openspec/specs'}</span>
      <label className="studio-graph-filter"><Search size={15} /><input aria-label="Filter capabilities" placeholder="Filter capabilities" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    {nodes.length ? <FlowStage key={`${focus}:${query}`} label="Capability hierarchy graph" nodes={nodes} edges={edges} onSelect={id => setSelection(id === capabilityRoot ? '' : id)} onOpen={openFromNode} /> :
      <div className="studio-graph-blank">{query ? 'No capabilities match this filter.' : 'No specifications found in this workspace.'}</div>}
    {detail && nodes.length > 0 && <div className="studio-graph-details studio-capability-details">
      <div className="studio-graph-details-heading">
        <div>{detail.children.length ? <Folder size={17} /> : <FileText size={17} />}<h2>{detail.title}</h2></div>
        {detail.path && <button type="button" className="studio-graph-btn is-primary" onClick={() => onOpen(detail.path!)}>Open specification <ArrowRight size={15} /></button>}
      </div>
      {detail.id && <code className="studio-graph-path">{detail.path || `openspec/specs/${detail.id}`}</code>}
      {detail.children.length > 0 && detail.id !== focus && <button type="button" className="studio-graph-btn" onClick={() => { setFocus(detail.id); setQuery(''); }}>
        <ArrowDownRight size={15} /> Focus this directory
      </button>}
      {detail.deltas.length > 0 && <div className="studio-graph-related">
        <h3>Active changes</h3>
        {detail.deltas.map(delta => <button type="button" key={delta.path} className="studio-graph-btn" onClick={() => onOpen(delta.path)} title={delta.path}>
          <GitPullRequest size={15} /> {labelPath(delta.id)} <code>{fileName(delta.path)}</code>
        </button>)}
      </div>}
    </div>}
  </section>;
}
