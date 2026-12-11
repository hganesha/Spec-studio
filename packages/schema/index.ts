import { isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml';
import type { Node, Scalar, YAMLMap, YAMLSeq } from 'yaml';
import { z } from 'zod';

const relativePath = z.string().min(1).refine(
  value => !/^(?:[\\/]|[a-z]:)/iu.test(value) && !value.includes('\0') && !value.split(/[\\/]/u).includes('..'),
  'Use a relative path within the schema or change directory',
);

const artifactModel = z.object({
  id: z.string().min(1),
  generates: relativePath,
  description: z.string(),
  template: relativePath,
  instruction: z.string().optional(),
  requires: z.array(z.string()).default([]),
});

const schemaModel = z.object({
  name: z.string().min(1),
  version: z.number().int().positive(),
  description: z.string().optional(),
  artifacts: z.array(artifactModel).min(1).max(1000),
  apply: z.object({
    requires: z.array(z.string()).min(1),
    tracks: relativePath.nullable().optional(),
    instruction: z.string().optional(),
  }).optional(),
});

export type WorkflowArtifact = z.output<typeof artifactModel>;
export type WorkflowSchema = z.output<typeof schemaModel>;

export interface SchemaDiagnostic {
  severity: 'error' | 'warning';
  message: string;
  path?: string;
}

export interface SchemaProjection {
  schema: WorkflowSchema | null;
  diagnostics: SchemaDiagnostic[];
  order: string[];
}

/** Return an editable projection while leaving the original YAML as the source of truth. */
export function parseWorkflowSchema(source: string): SchemaProjection {
  let value: unknown;
  try {
    const document = parseDocument(source);
    if (document.errors.length) {
      return { schema: null, diagnostics: document.errors.map(error => ({ severity: 'error', message: error.message })), order: [] };
    }
    value = document.toJS({ maxAliasCount: 100 });
  } catch (error) {
    return { schema: null, diagnostics: [{ severity: 'error', message: String(error) }], order: [] };
  }
  const parsed = schemaModel.safeParse(value);
  if (!parsed.success) {
    return {
      schema: null,
      diagnostics: parsed.error.issues.map(issue => ({ severity: 'error', path: issue.path.join('.'), message: issue.message })),
      order: [],
    };
  }
  const schema = parsed.data;
  const diagnostics: SchemaDiagnostic[] = [];
  const ids = new Set<string>();
  for (const artifact of schema.artifacts) {
    if (ids.has(artifact.id)) diagnostics.push({ severity: 'error', message: `Duplicate artifact ID: ${artifact.id}`, path: artifact.id });
    ids.add(artifact.id);
  }
  if (ids.size < schema.artifacts.length) return { schema: null, diagnostics, order: [] };

  for (const artifact of schema.artifacts) {
    for (const dependency of artifact.requires) {
      if (!ids.has(dependency)) diagnostics.push({ severity: 'error', message: `${artifact.id} requires unknown artifact ${dependency}`, path: artifact.id });
    }
  }
  for (const dependency of schema.apply?.requires ?? []) {
    if (!ids.has(dependency)) diagnostics.push({ severity: 'error', message: `Apply requires unknown artifact ${dependency}`, path: 'apply.requires' });
  }
  const tracks = schema.apply?.tracks;
  if (tracks && !schema.artifacts.some(artifact => artifact.generates === tracks)) {
    diagnostics.push({ severity: 'warning', message: `OpenSpec progress cannot identify an artifact that generates ${tracks}`, path: 'apply.tracks' });
  }

  const artifactById = new Map(schema.artifacts.map(artifact => [artifact.id, artifact]));
  const visited = new Set<string>();
  const active = new Set<string>();
  function visit(id: string): void {
    if (active.has(id)) {
      const cycle = [...active];
      diagnostics.push({ severity: 'error', message: `Dependency cycle: ${[...cycle.slice(cycle.indexOf(id)), id].join(' → ')}`, path: id });
      return;
    }
    const artifact = artifactById.get(id);
    if (!artifact || visited.has(id)) return;
    active.add(id);
    for (const dependency of artifact.requires) visit(dependency);
    active.delete(id);
    visited.add(id);
  }
  for (const artifact of schema.artifacts) visit(artifact.id);
  // Each step picks the earliest declared ready artifact, matching the native
  // CLI's deterministic order even when multiple branches become ready.
  const emitted = new Set<string>();
  let next = schema.artifacts.find(artifact => artifact.requires.every(dependency => emitted.has(dependency)));
  while (next) {
    emitted.add(next.id);
    next = schema.artifacts.find(artifact => !emitted.has(artifact.id) && artifact.requires.every(dependency => emitted.has(dependency)));
  }
  const order = [...emitted];
  return { schema, diagnostics, order };
}

export function artifactStates(schema: WorkflowSchema, completed: ReadonlySet<string>) {
  return schema.artifacts.map(artifact => {
    const blockedBy = artifact.requires.filter(dependency => !completed.has(dependency));
    const state = completed.has(artifact.id) ? 'complete' : blockedBy.length ? 'blocked' : 'ready';
    return { id: artifact.id, state, blockedBy };
  });
}

export type ArtifactField = 'id' | 'generates' | 'description' | 'template' | 'instruction';

export type SchemaCommand =
  | { type: 'set-artifact-field'; id: string; field: ArtifactField; value: string }
  | { type: 'set-dependency'; prerequisite: string; artifact: string; enabled: boolean }
  | { type: 'add-artifact'; artifact: WorkflowArtifact }
  | { type: 'remove-artifact'; id: string };

type Patch = { start: number; end: number; text: string };

function nodeRange(node: Node): [number, number, number] {
  if (!node.range) throw new Error('This YAML value has no editable source span.');
  return node.range;
}

function lineStart(source: string, offset: number): number {
  return source.lastIndexOf('\n', offset - 1) + 1;
}

function afterLine(source: string, offset: number): number {
  const newline = source.indexOf('\n', offset);
  return newline < 0 ? source.length : newline + 1;
}

function lineIndent(source: string, offset: number): string {
  return /^ */.exec(source.slice(lineStart(source, offset)))?.[0] ?? '';
}

function scalarText(value: string): string {
  return value && !/[\r\n,[\]{}]/u.test(value) ? stringify(value).trimEnd() : JSON.stringify(value);
}

function patchScalar(source: string, node: Scalar, value: string): Patch {
  const [start, end] = nodeRange(node);
  if (node.value === value) return { start, end: start, text: '' };
  const original = source.slice(start, end);
  let text = scalarText(value);
  if (node.type === 'QUOTE_DOUBLE') text = JSON.stringify(value);
  if (node.type === 'QUOTE_SINGLE' && !/[\r\n]/u.test(value)) text = `'${value.replaceAll("'", "''")}'`;
  if (node.type === 'BLOCK_FOLDED' || node.type === 'BLOCK_LITERAL') {
    const header = original.split(/\r?\n/u)[0];
    const comment = /[ \t]+#.*$/u.exec(header)?.[0] ?? '';
    text += comment + (/\r?\n$/u.exec(original)?.[0] ?? '');
  }
  return { start, end, text };
}

function appendMapField(source: string, map: YAMLMap, field: string, serializedValue: string, eol: string): Patch {
  const [start, end] = nodeRange(map);
  if (map.flow) {
    return { start: end - 1, end: end - 1, text: `${map.items.length ? ', ' : ''}${field}: ${serializedValue}` };
  }
  const at = source[end - 1] === '\n' ? end : afterLine(source, end);
  const prefix = at > 0 && source[at - 1] !== '\n' ? eol : '';
  const firstKey = map.items[0]?.key;
  const indent = isScalar(firstKey) ? nodeRange(firstKey)[0] - lineStart(source, nodeRange(firstKey)[0]) : start - lineStart(source, start);
  return { start: at, end: at, text: `${prefix}${' '.repeat(indent)}${field}: ${serializedValue}${eol}` };
}

function appendDependency(source: string, seq: YAMLSeq, value: string, eol: string): Patch {
  const [start, end] = nodeRange(seq);
  if (seq.flow) {
    return appendFlowValue(source, seq, scalarText(value));
  }
  const at = source[end - 1] === '\n' ? end : afterLine(source, end);
  const prefix = at > 0 && source[at - 1] !== '\n' ? eol : '';
  return { start: at, end: at, text: `${prefix}${lineIndent(source, start)}- ${scalarText(value)}${eol}` };
}

function flowComma(source: string, start: number, end: number): number {
  const match = /^(?:\s|#[^\r\n]*(?:\r?\n|$))*,/u.exec(source.slice(start, end));
  return match ? start + match[0].length - 1 : -1;
}

function appendFlowValue(source: string, sequence: YAMLSeq, value: string): Patch {
  const [, end] = nodeRange(sequence);
  const last = sequence.items.at(-1);
  if (!last) return { start: end - 1, end: end - 1, text: value };
  if (!isScalar(last) && !isMap(last)) throw new Error('Use source mode to add an item to this formatted YAML list.');
  const lastEnd = nodeRange(last)[1];
  const trailingComma = flowComma(source, lastEnd, end - 1);
  return trailingComma >= 0
    ? { start: trailingComma + 1, end: trailingComma + 1, text: ` ${value},` }
    : { start: lastEnd, end: lastEnd, text: `, ${value}` };
}

function removeFromFlow(source: string, sequence: YAMLSeq, index: number): Patch[] {
  const node = sequence.items[index];
  if (!isScalar(node) && !isMap(node)) throw new Error('Use source mode to remove this YAML item.');
  const [start, end] = nodeRange(node);
  const previous = sequence.items[index - 1];
  const next = sequence.items[index + 1];
  const sequenceEnd = nodeRange(sequence)[1];
  const after = flowComma(source, end, (isScalar(next) || isMap(next)) ? nodeRange(next)[0] : sequenceEnd - 1);
  const before = (isScalar(previous) || isMap(previous)) ? flowComma(source, nodeRange(previous)[1], start) : -1;
  const patches = [{ start, end, text: '' }];
  if (after >= 0) {
    const spaceEnd = after + 1 + (/^[ \t]*/u.exec(source.slice(after + 1))?.[0].length ?? 0);
    patches.push({ start: after, end: spaceEnd, text: '' });
  } else if (before >= 0) {
    const whitespace = /^\s*$/u.test(source.slice(before + 1, start)) && !source.slice(before + 1, start).includes('\n');
    patches.push({ start: before, end: whitespace ? start : before + 1, text: '' });
  }
  return patches;
}

function removeDependency(source: string, sequence: YAMLSeq, key: Scalar, index: number): Patch[] {
  if (sequence.flow) return removeFromFlow(source, sequence, index);
  const item = sequence.items[index];
  if (!isScalar(item)) throw new Error('Use source mode to remove this YAML reference.');
  const [start, end] = nodeRange(item);
  const startOfLine = lineStart(source, start);
  const endOfLine = afterLine(source, end);
  const trailing = source.slice(end, endOfLine);
  const comment = /^[ \t]*(#.*(?:\r?\n|$))/u.exec(trailing);
  const patches: Patch[] = [];
  if (sequence.items.length === 1) {
    const keyEnd = nodeRange(key)[1];
    const colon = /^[ \t]*:/u.exec(source.slice(keyEnd));
    if (!colon) throw new Error('Use source mode to remove the last item from this formatted requires list.');
    const insertion = keyEnd + colon[0].length;
    patches.push({ start: insertion, end: insertion, text: ' []' });
  }
  patches.push({ start: startOfLine, end: endOfLine, text: comment ? lineIndent(source, start) + comment[1] : '' });
  return patches;
}

function scalarValue(map: YAMLMap, key: string): Scalar | undefined {
  const node = map.get(key, true);
  return isScalar(node) ? node : undefined;
}

function applyPatches(source: string, patches: Patch[]): string {
  let result = source;
  let boundary = source.length;
  for (const patch of patches.sort((left, right) => right.start - left.start || right.end - left.end)) {
    if (patch.end > boundary || patch.start > patch.end) throw new Error('Workflow edits overlap.');
    result = result.slice(0, patch.start) + patch.text + result.slice(patch.end);
    boundary = patch.start;
  }
  return result;
}

/** Produce the exact new source. Only edited YAML spans and their delimiters are patched. */
export function editWorkflowSchema(source: string, command: SchemaCommand): string {
  const original = parseWorkflowSchema(source);
  const schema = original.schema;
  if (!schema) throw new Error('Resolve structural schema errors in source mode before editing the graph.');
  const doc = parseDocument(source, { keepSourceTokens: true });
  const collection = doc.get('artifacts', true);
  if (!isSeq(collection)) throw new Error('Use source mode to edit an aliased artifact list.');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const patches: Patch[] = [];

  if (command.type === 'add-artifact') {
    const artifact = command.artifact;
    const [start, end] = nodeRange(collection);
    if (collection.flow) {
      const serialized = stringify(artifact, { collectionStyle: 'flow', lineWidth: 0 }).trimEnd();
      patches.push(appendFlowValue(source, collection, serialized));
    } else {
      const indent = lineIndent(source, start);
      const serialized = stringify([artifact], { lineWidth: 0 }).trimEnd().split('\n').map(line => indent + line).join(eol);
      const at = source[end - 1] === '\n' ? end : afterLine(source, end);
      patches.push({ start: at, end: at, text: (source[at - 1] === '\n' ? '' : eol) + serialized + eol });
    }
  } else {
    const id = command.type === 'set-dependency' ? command.artifact : command.id;
    const index = schema.artifacts.findIndex(artifact => artifact.id === id);
    const map = collection.items[index];
    if (!isMap(map)) throw new Error(`Artifact ${id} has no editable mapping.`);
    const details = schema.artifacts[index];
    if (command.type === 'set-artifact-field') {
      const { field, value } = command;
      if (details[field] === value) return source;
      const node = scalarValue(map, field);
      if (node) patches.push(patchScalar(source, node, value));
      else if (map.has(field)) throw new Error('Use source mode to edit this aliased value.');
      else patches.push(appendMapField(source, map, field, scalarText(value), eol));
      if (field === 'id') {
        for (const [artifactIndex, artifact] of schema.artifacts.entries()) {
          if (!artifact.requires.includes(id)) continue;
          const candidate = collection.items[artifactIndex];
          const refs = isMap(candidate) ? candidate.get('requires', true) : undefined;
          if (!isSeq(refs)) throw new Error('Use source mode to rename an aliased dependency.');
          for (const ref of refs.items) {
            if (!isScalar(ref)) throw new Error('Use source mode to rename an aliased dependency.');
            if (ref.value === id) patches.push(patchScalar(source, ref, value));
          }
        }
        if (schema.apply?.requires.includes(id)) {
          const refs = doc.getIn(['apply', 'requires'], true);
          if (!isSeq(refs)) throw new Error('Use source mode to rename an aliased apply dependency.');
          for (const ref of refs.items) {
            if (!isScalar(ref)) throw new Error('Use source mode to rename an aliased apply dependency.');
            if (ref.value === id) patches.push(patchScalar(source, ref, value));
          }
        }
      }
    } else if (command.type === 'set-dependency') {
      const refs = map.get('requires', true);
      const references = details.requires;
      if (references.includes(command.prerequisite) === command.enabled) return source;
      if (!refs) {
        patches.push(appendMapField(source, map, 'requires', `[${scalarText(command.prerequisite)}]`, eol));
      } else if (!isSeq(refs)) {
        throw new Error('Use source mode to edit an aliased requires list.');
      } else if (command.enabled) {
        patches.push(appendDependency(source, refs, command.prerequisite, eol));
      } else {
        const occurrences = references.filter(reference => reference === command.prerequisite);
        if (occurrences.length > 1) throw new Error('Remove duplicated references in source mode.');
        const pair = map.items.find(candidate => isScalar(candidate.key) && candidate.key.value === 'requires');
        if (!isScalar(pair?.key)) throw new Error('Use source mode to edit this formatted requires list.');
        patches.push(...removeDependency(source, refs, pair.key, references.indexOf(command.prerequisite)));
      }
    } else {
      if (schema.artifacts.length === 1) throw new Error('A workflow requires at least one artifact.');
      const dependents = schema.artifacts.filter(artifact => artifact.requires.includes(id)).map(artifact => artifact.id);
      if (schema.apply?.requires.includes(id)) dependents.push('apply');
      if (dependents.length) throw new Error(`Remove dependencies on this artifact first: ${dependents.join(', ')}.`);
      if (collection.flow) {
        patches.push(...removeFromFlow(source, collection, index));
      } else {
        const [start, end] = nodeRange(map);
        const startOfLine = lineStart(source, start);
        if (!/^ *-[ \t]/u.test(source.slice(startOfLine, start))) throw new Error('Use source mode to remove this formatted artifact.');
        patches.push({ start: startOfLine, end: source[end - 1] === '\n' ? end : afterLine(source, end), text: '' });
      }
    }
  }
  const result = applyPatches(source, patches);
  const existingErrors = new Set(original.diagnostics.filter(diagnostic => diagnostic.severity === 'error').map(diagnostic => diagnostic.message));
  const error = parseWorkflowSchema(result).diagnostics.find(diagnostic => diagnostic.severity === 'error' && !existingErrors.has(diagnostic.message));
  if (error) throw new Error(error.path ? `${error.path}: ${error.message}` : error.message);
  return result;
}
