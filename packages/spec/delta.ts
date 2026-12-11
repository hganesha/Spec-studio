import { adaptNewlines, insertBlock, patchSource } from './edit.ts';
import { foldName } from './parse.ts';
import type { Diagnostic, EffectiveSpec, Patch, Rename, Requirement, SpecDocument } from './types.ts';

function normalized(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

function pathForDelta(delta: SpecDocument): string {
  const match = /(?:^|\/)openspec\/changes\/(?:archive\/)?[^/]+\/specs\/(.+)$/.exec(delta.path.replaceAll('\\', '/'));
  return match ? 'openspec/specs/' + match[1] : 'openspec/specs/new-capability/spec.md';
}

function missingScenarios(before: Requirement, after: Requirement): string[] {
  const available = new Map<string, number>();
  for (const scenario of after.scenarios) available.set(scenario.name, (available.get(scenario.name) ?? 0) + 1);
  return before.scenarios.flatMap(scenario => {
    const count = available.get(scenario.name) ?? 0;
    if (!count) return [scenario.name];
    available.set(scenario.name, count - 1);
    return [];
  });
}

export function applyProjectionDelta(
  base: SpecDocument | null,
  delta: SpecDocument,
  parse: (source: string, path: string) => SpecDocument,
): EffectiveSpec {
  const diagnostics: Diagnostic[] = [...delta.diagnostics];
  const basePath = base?.path ?? pathForDelta(delta);
  const capability = basePath.split('/').slice(-2, -1)[0] ?? 'Capability';
  const changeset = delta.path.match(/\/changes\/(?:archive\/)?([^/]+)/)?.[1] ?? 'this change';
  const newline = base?.newline ?? delta.newline;
  const source = base?.source ?? [
    '# ' + capability + ' Specification', '', '## Purpose', '',
    delta.purpose.trim() || `TBD - created by archiving change ${changeset}. Update Purpose after archive.`,
    '', '## Requirements', '',
  ].join(newline);
  const baseResult = (): EffectiveSpec => ({ source: base?.source ?? '', document: base, requirements: base?.requirements ?? [], diagnostics, renames: [] });
  const report = (code: string, message: string, line?: number, severity: Diagnostic['severity'] = 'error') =>
    diagnostics.push({ code, message, line, severity });

  if (delta.kind !== 'delta' || (base && base.kind !== 'spec')) {
    report('incompatible-spec', 'Effective preview requires a main specification and a native OpenSpec delta.');
    return baseResult();
  }
  if (base && base.path.startsWith('openspec/specs/') && pathForDelta(delta) !== base.path) {
    report('capability-mismatch', 'Delta and baseline reference different capability paths.');
    return baseResult();
  }
  if (base) {
    for (const issue of base.diagnostics) {
      if (['duplicate-requirement', 'delta-in-spec', 'orphan-requirement'].includes(issue.code)) diagnostics.push(issue);
    }
  }
  if (diagnostics.some(issue => issue.severity === 'error')) return baseResult();

  const origin = base ?? parse(source, basePath);
  const section = origin.sections.find(candidate => candidate.name.toLowerCase() === 'requirements');
  const baseRequirements = origin.requirements.filter(requirement => requirement.canonical);
  type Entry = { original?: Requirement; requirement: Requirement; block: string };
  const originEntries = baseRequirements.map(original => ({
    original, requirement: original, block: source.slice(original.span.start, original.span.end),
  }));
  const entries: Entry[] = [...originEntries];
  const names = new Map(originEntries.map(entry => [entry.original.name, entry] as [string, Entry]));
  const namesOf = (operation: Requirement['operation']) => delta.requirements.filter(requirement => requirement.operation === operation);
  const blockFor = (requirement: Requirement) => adaptNewlines(delta.source.slice(requirement.span.start, requirement.span.end), newline);
  const nearMatch = (name: string, exclude?: string) =>
    [...names.keys()].find(candidate => candidate !== exclude && foldName(candidate) === foldName(name));

  if (!base && (delta.renames.length || namesOf('MODIFIED').length)) {
    report('missing-baseline', 'Only ADDED requirements can create a new capability. RENAMED and MODIFIED operations require a baseline.');
    return baseResult();
  }
  if (base && delta.purpose.trim() && base.purpose.trim() && normalized(delta.purpose) !== normalized(base.purpose)) {
    report('delta-purpose-ignored', 'Delta Purpose is only used to seed a new capability.', undefined, 'warning');
  }

  const appliedRenames: Rename[] = [];
  for (const rename of delta.renames) {
    const entry = names.get(rename.from);
    if (!entry) {
      if (!names.has(rename.to) || nearMatch(rename.from, rename.to)) {
        report('rename-source', `Cannot rename missing requirement "${rename.from}".`, rename.line);
      }
      continue;
    }
    if (names.has(rename.to) || nearMatch(rename.to, rename.from)) {
      report('rename-target', `Cannot rename to existing requirement "${rename.to}".`, rename.line);
      continue;
    }
    const { span, nameSpan } = entry.requirement;
    entry.block = patchSource(entry.block, [{
      start: nameSpan.start - span.start, end: nameSpan.end - span.start, text: rename.to,
    }]);
    entry.requirement = {
      ...entry.requirement, name: rename.to, nameSpan: { start: nameSpan.start, end: nameSpan.start + rename.to.length },
    };
    names.delete(rename.from);
    names.set(rename.to, entry);
    appliedRenames.push(rename);
  }

  for (const removal of namesOf('REMOVED')) {
    if (names.has(removal.name)) names.delete(removal.name);
    else if (nearMatch(removal.name)) report('remove-mismatch', `Removal must match the exact name "${nearMatch(removal.name)}".`, removal.line);
    else report('already-removed', `Requirement "${removal.name}" is already absent.`, removal.line, 'warning');
  }

  for (const modification of namesOf('MODIFIED')) {
    const entry = names.get(modification.name);
    if (!entry) {
      report('modify-missing', `Cannot modify missing requirement "${modification.name}".`, modification.line);
      continue;
    }
    const missing = missingScenarios(entry.requirement, modification);
    if (missing.length) {
      report('scenario-loss', `Modified requirement "${modification.name}" omits scenarios: ${missing.join(', ')}.`, modification.line);
      continue;
    }
    const block = blockFor(modification);
    if (normalized(entry.block) !== normalized(block)) entry.block = block;
    entry.requirement = modification;
  }

  for (const addition of namesOf('ADDED')) {
    const block = blockFor(addition);
    const entry = names.get(addition.name);
    if (entry && normalized(entry.block) === normalized(block)) continue;
    if (entry || nearMatch(addition.name)) {
      report('add-existing', `Cannot add existing requirement "${addition.name}".`, addition.line);
      continue;
    }
    const added = { requirement: addition, block };
    names.set(addition.name, added);
    entries.push(added);
  }
  if (diagnostics.some(issue => issue.severity === 'error')) return baseResult();
  // Upstream does not create a capability for a pure no-op removal.
  if (!base && names.size === 0) return baseResult();

  const kept = new Set(names.values());
  const patches: Patch[] = [];
  for (const entry of originEntries) {
    const { span } = entry.original;
    if (!kept.has(entry)) patches.push({ ...span, text: '' });
    else if (source.slice(span.start, span.end) !== entry.block) patches.push({ ...span, text: entry.block });
  }
  const appended = entries.filter(entry => !entry.original && kept.has(entry)).map(entry => entry.block);
  if (appended.length) {
    const body = appended.join(newline.repeat(2));
    const block = section ? body : ['## Requirements', '', body].join(newline);
    patches.push(insertBlock(source, section?.span.end ?? source.length, block, newline));
  }
  const effective = patchSource(source, patches);
  const document = parse(effective, basePath);
  return {
    source: effective,
    document,
    requirements: document.requirements,
    diagnostics: [...diagnostics, ...document.diagnostics],
    renames: appliedRenames,
  };
}
