import type { Diagnostic, Rename, Requirement, RequirementOperation, Scenario, Section, Span, SpecDocument, SpecKind } from './types.ts';

interface Heading { level: number; name: string; nameSpan: Span }
interface Line extends Span { number: number; value: string; next: number; fenced: boolean; heading?: Heading }

const requirementPattern = /^(###\s*Requirement:\s*)(.+)$/i;
const removedBullet = /^(\s*[-*+]\s*`?###\s*Requirement:\s*)(.+?)`?\s*$/;
const renamePattern = /^(\s*[-*+]?\s*(FROM|TO):\s*`?###\s*Requirement:\s*)(.+?)`?\s*$/;
const normative = /\b(SHALL|MUST)\b/;
const operations = new Map<string, RequirementOperation>([
  ['added requirements', 'ADDED'],
  ['modified requirements', 'MODIFIED'],
  ['removed requirements', 'REMOVED'],
]);

export function normalizeName(value: string): string {
  return value.replace(/[ \t]+#+[ \t]*$/, '').trim();
}

export function foldName(value: string): string {
  return normalizeName(value).toLowerCase().replace(/\s+/g, ' ');
}

function nameRange(value: string, start: number): Heading['nameSpan'] & { name: string } {
  const name = normalizeName(value);
  const offset = value.length - value.trimStart().length;
  return { name, start: start + offset, end: start + offset + name.length };
}

function sourceLines(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  function add(end: number, next: number) {
    const bom = start === 0 && source.startsWith('\uFEFF') ? 1 : 0;
    const value = source.slice(start + bom, end);
    lines.push({ start: start + bom, end, next, number: lines.length + 1, value, fenced: false });
  }
  for (const match of source.matchAll(/\r\n|\n|\r/g)) {
    const next = match.index + match[0].length;
    add(match.index, next);
    start = next;
  }
  if (start < source.length) add(source.length, source.length);
  return lines;
}

function describeLines(lines: Line[], begin: number): void {
  let fence = '';
  for (const line of lines.slice(begin)) {
    const match = line.value.match(/^\s*(`{3,}|~{3,})(.*)$/);
    const opener = match && !(match[1][0] === '`' && match[2].includes('`'));
    line.fenced = Boolean(fence || opener);
    if (fence) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = '';
    } else if (opener) {
      fence = match[1];
    }
    const title = !line.fenced && /^(#{1,6}\s+)(.+)$/.exec(line.value);
    if (title) {
      const name = nameRange(title[2], line.start + title[1].length);
      line.heading = { level: title[1].trimEnd().length, name: name.name, nameSpan: { start: name.start, end: name.end } };
    }
  }
}

function frontmatterEnd(lines: Line[]): number {
  if (lines[0]?.value.trimEnd() !== '---') return 0;
  let hasKey = false;
  let hasComment = false;
  for (let index = 1; index < lines.length; index++) {
    const value = lines[index].value;
    if (/^#{2,6}(?:\s|$)/.test(value) || requirementPattern.test(value)) return 0;
    if (value.trimEnd() === '---') return hasKey || !hasComment ? index + 1 : 0;
    if (hasKey || !value.trim()) continue;
    if (value.trimStart().startsWith('#')) {
      hasComment = true;
      continue;
    }
    if (!/^(?:"[^"]+"|'[^']+'|[\p{L}\p{N}_.-]+)\s*:(?:\s|$)/u.test(value)) return 0;
    hasKey = true;
  }
  return 0;
}

function specIdentity(path: string, lines: Line[]): SpecKind {
  const normalized = path.replaceAll('\\', '/');
  if (/(?:^|\/)openspec\/changes\/(?:archive\/)?[^/]+\/specs\/(?:[^/]+\/)*spec\.md$/.test(normalized)) return 'delta';
  if (/(?:^|\/)openspec\/specs\/(?:[^/]+\/)*spec\.md$/.test(normalized)) return 'spec';
  if (normalized.includes('openspec/')) return 'markdown';
  if (lines.some(line => line.heading?.level === 2 && (operations.has(line.heading.name.toLowerCase()) || line.heading.name.toLowerCase() === 'renamed requirements'))) return 'delta';
  if (/(?:^|\/)spec\.md$/.test(normalized) || lines.some(line => line.heading?.name.toLowerCase() === 'requirements')) return 'spec';
  return 'markdown';
}

/** Preserve content indentation and trailing spaces (Markdown hard breaks). */
function contentRange(lines: Line[], start: number, end: number, anchor: number): Span {
  while (start < end && !lines[start].value.trim()) start++;
  while (start < end && !lines[end - 1].value.trim()) end--;
  return start === end ? { start: anchor, end: anchor } : { start: lines[start].start, end: lines[end - 1].end };
}

function rangeOf(line: Line): Span {
  return { start: line.start, end: line.end };
}

function following(lines: Line[], start: number, predicate: (line: Line) => boolean, limit = lines.length): number {
  let index = start;
  while (index < limit && !predicate(lines[index])) index++;
  return index;
}

function uncovered(source: string, known: Span[]): Span[] {
  const spans: Span[] = [];
  let cursor = 0;
  for (const span of known.sort((a, b) => a.start - b.start)) {
    if (cursor < span.start) spans.push({ start: cursor, end: span.start });
    cursor = Math.max(cursor, span.end);
  }
  if (cursor < source.length) spans.push({ start: cursor, end: source.length });
  return spans;
}

export function parseProjection(source: string, path: string, revision: string): SpecDocument {
  const lines = sourceLines(source);
  const begin = frontmatterEnd(lines);
  describeLines(lines, begin);
  const kind = specIdentity(path, lines);
  const diagnostics: Diagnostic[] = [];
  const requirements: Requirement[] = [];
  const renames: Rename[] = [];
  const sections: Section[] = [];
  const known: Span[] = [];
  const counts = new Map<string, number>();
  const names = new Map<string, Requirement>();
  const newline = source.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const report = (code: string, message: string, line?: number, severity: Diagnostic['severity'] = 'error') =>
    diagnostics.push({ code, message, line, severity });
  const nextId = (category: string, name: string) => {
    const key = JSON.stringify([path, category, name]);
    const count = counts.get(key) ?? 0;
    counts.set(key, count + 1);
    return JSON.stringify([path, category, name, count]);
  };

  function readRequirement(index: number, end: number, operation: RequirementOperation, label: Heading['nameSpan'] & { name: string }, bullet = false) {
    const line = lines[index];
    const bodyEnd = bullet ? index + 1 : following(lines, index + 1, candidate => Boolean(candidate.heading), end);
    const bodySpan = contentRange(lines, index + 1, bodyEnd, line.end);
    const bodyLines = lines.slice(index + 1, bodyEnd).filter(candidate => !candidate.fenced);
    const meaningfulBody = bodyLines.map(candidate => candidate.value.trim()).filter(Boolean);
    const prose = meaningfulBody.filter(value => !/^\*\*[^*]+\*\*:/.test(value)).join('\n') || meaningfulBody.join('\n');
    const id = nextId(operation, label.name);
    const span = contentRange(lines, index, end, line.end);
    const scenarios: Scenario[] = [];
    const scenarioCounts = new Map<string, number>();
    for (let cursor = index + 1; cursor < end; cursor++) {
      const candidate = lines[cursor];
      if (candidate.heading?.level !== 4) continue;
      const prefix = candidate.heading.name.match(/^Scenario:\s*/i)?.[0].length ?? 0;
      const name = candidate.heading.name.slice(prefix);
      const nameSpan = { start: candidate.heading.nameSpan.start + prefix, end: candidate.heading.nameSpan.end };
      const limit = following(lines, cursor + 1, child => Boolean(child.heading && child.heading.level <= 4), end);
      const scenarioBody = contentRange(lines, cursor + 1, limit, candidate.end);
      const scenarioText = source.slice(scenarioBody.start, scenarioBody.end);
      const occurrence = scenarioCounts.get(name) ?? 0;
      scenarioCounts.set(name, occurrence + 1);
      scenarios.push({
        id: JSON.stringify([id, name, occurrence]), name, nameSpan, bodySpan: scenarioBody,
        span: contentRange(lines, cursor, limit, candidate.end), text: scenarioText, line: candidate.number,
      });
      known.push(rangeOf(candidate), scenarioBody);
      if (operation === 'REMOVED' || !scenarioText || !prefix) continue;
      const steps = lines.slice(cursor + 1, limit).filter(step => !step.fenced).map(step => step.value).join('\n');
      if (!(/(?:\*\*|__)(?:WHEN|GIVEN):?(?:\*\*|__)/i.test(steps) || /\b(?:WHEN|GIVEN)\b/.test(steps)) || !(/(?:\*\*|__)THEN:?(?:\*\*|__)/i.test(steps) || /\bTHEN\b/.test(steps))) {
        report('scenario-steps', `Scenario "${name}" should have a WHEN or GIVEN trigger and a THEN outcome.`, candidate.number, 'warning');
      }
    }

    if (!label.name) report('missing-name', 'Requirement has no name.', line.number);
    if (operation !== 'REMOVED') {
      if (!prose && (operation !== 'BASE' || requirementPattern.test(line.value))) report('missing-text', `Requirement "${label.name}" has no text.`, line.number, operation === 'BASE' ? 'warning' : 'error');
      else if (!normative.test(prose || label.name)) report('normative-keyword', `Requirement "${label.name}" should use SHALL or MUST.`, line.number, 'warning');
      if (!scenarios.some(scenario => scenario.text)) report('missing-scenarios', `Requirement "${label.name}" must include at least one scenario with a body.`, line.number);
      if (operation !== 'MODIFIED' && prose.length > 500) report('long-requirement', `Requirement "${label.name}" exceeds 500 characters.`, line.number, 'warning');
    }
    if (names.has(label.name)) report('duplicate-requirement', `Requirement "${label.name}" appears more than once.`, line.number);
    const foreign = operation === 'ADDED' || operation === 'MODIFIED'
      ? lines.slice(index + 1, end).find(candidate => candidate.heading?.level === 3)
      : undefined;
    const requirement: Requirement = {
      id, name: label.name, nameSpan: { start: label.start, end: label.end }, bodySpan, span, headerSpan: rangeOf(line),
      operation, canonical: requirementPattern.test(line.value) || bullet, text: source.slice(bodySpan.start, bodySpan.end), line: line.number, scenarios,
      ...(foreign ? { foreignTail: { start: foreign.start, end: span.end } } : {}),
    };
    names.set(label.name, requirement);
    requirements.push(requirement);
    known.push(rangeOf(line), bodySpan);
  }

  const sectionAt: number[] = [];
  const headingLevel = (line: Line) => line.heading?.level ?? 7;
  for (let index = begin; index < lines.length; index++) {
    if (lines[index].heading?.level === 2) sectionAt.push(index);
  }
  const titleLine = lines.slice(begin).find(line => line.heading?.level === 1);
  if (titleLine) known.push(rangeOf(titleLine));
  let purpose = '';
  let purposeSpan: Span | undefined;
  let mainSectionFound = false;

  for (let sectionIndex = 0; sectionIndex < sectionAt.length; sectionIndex++) {
    const start = sectionAt[sectionIndex];
    const line = lines[start];
    const sectionName = line.heading!.name;
    const sectionEnd = sectionAt[sectionIndex + 1] ?? lines.length;
    const key = sectionName.toLowerCase();
    sections.push({ name: sectionName, headerSpan: rangeOf(line), span: { start: line.start, end: lines[sectionEnd]?.start ?? source.length } });
    if (key === 'purpose' && !purposeSpan) {
      const end = following(lines, start + 1, candidate => headingLevel(candidate) <= 2, sectionEnd);
      purposeSpan = contentRange(lines, start + 1, end, line.end);
      purpose = source.slice(purposeSpan.start, purposeSpan.end);
      known.push(rangeOf(line), purposeSpan);
    }
    const mainSection = kind === 'spec' && key === 'requirements' && !mainSectionFound;
    const operation = mainSection ? 'BASE' : kind === 'delta' ? operations.get(key) : undefined;
    if (mainSection) mainSectionFound = true;
    if (kind === 'spec' && (operations.has(key) || key === 'renamed requirements')) {
      report('delta-in-spec', `"${sectionName}" is only valid in a change delta.`, line.number);
    }
    if (operation) {
      known.push(rangeOf(line));
      const recognized = (candidate: Line) => !candidate.fenced && (requirementPattern.test(candidate.value) || (operation === 'REMOVED' && removedBullet.test(candidate.value)));
      let index = start + 1;
      while (index < sectionEnd) {
        const candidate = lines[index];
        if (operation === 'BASE' && headingLevel(candidate) <= 2) break;
        const header = !candidate.fenced && (requirementPattern.exec(candidate.value) || (operation === 'REMOVED' && removedBullet.exec(candidate.value)));
        const bullet = Boolean(header && operation === 'REMOVED' && !candidate.value.startsWith('###'));
        const legacy = operation === 'BASE' && candidate.heading?.level === 3;
        if (!header && !legacy) {
          index++;
          continue;
        }
        const name = header
          ? nameRange(header[2], candidate.start + header[1].length)
          : { ...candidate.heading!.nameSpan, name: candidate.heading!.name };
        const end = bullet ? index + 1 : following(lines, index + 1, child =>
          operation === 'BASE' ? headingLevel(child) <= 3 : recognized(child), sectionEnd);
        readRequirement(index, end, operation, name, bullet);
        index = end;
      }
    } else if (kind === 'delta' && key === 'renamed requirements') {
      known.push(rangeOf(line));
      const seenFrom = new Set(renames.map(pair => pair.from));
      const seenTo = new Set(renames.map(pair => pair.to));
      let pending: { line: Line; name: string; start: number; end: number } | undefined;
      for (const candidate of lines.slice(start + 1, sectionEnd)) {
        const match = !candidate.fenced && renamePattern.exec(candidate.value);
        if (!match) continue;
        const name = nameRange(match[3], candidate.start + match[1].length);
        if (match[2] === 'FROM') {
          if (pending) report('unpaired-rename', `FROM "${pending.name}" has no matching TO line.`, pending.line.number);
          pending = { ...name, line: candidate };
        } else if (pending) {
          const { name: from, start: fromStart, end: fromEnd } = pending;
          const to = name.name;
          const span = { start: pending.line.start, end: candidate.end };
          const pair: Rename = { id: nextId('RENAMED', from), from, to, fromSpan: { start: fromStart, end: fromEnd }, toSpan: { start: name.start, end: name.end }, fromLineSpan: rangeOf(pending.line), toLineSpan: rangeOf(candidate), span, line: pending.line.number };
          renames.push(pair);
          known.push(rangeOf(pending.line), rangeOf(candidate));
          if (seenFrom.has(from) || seenTo.has(to)) report('duplicate-rename', `Rename "${from}" → "${to}" duplicates a source or destination.`, pending.line.number);
          seenFrom.add(from);
          seenTo.add(to);
          pending = undefined;
        } else report('unpaired-rename', `TO "${name.name}" has no matching FROM line.`, candidate.number);
      }
      if (pending) report('unpaired-rename', `FROM "${pending.name}" has no matching TO line.`, pending.line.number);
    }
  }

  if (kind !== 'markdown') {
    const covered = new Set(requirements.map(requirement => requirement.line));
    for (const line of lines.slice(begin)) {
      if (line.fenced || !requirementPattern.test(line.value) || covered.has(line.number)) continue;
      report('orphan-requirement', 'Requirement appears outside a recognized requirements section.', line.number, kind === 'spec' ? 'error' : 'warning');
    }
  }
  if (kind === 'spec') {
    if (!purpose.trim()) report('missing-purpose', 'Specification requires a non-empty Purpose section.');
    else if (purpose.trim().length < 50) report('short-purpose', 'Purpose should be at least 50 characters.', undefined, 'warning');
    if (!mainSectionFound) report('missing-requirements', 'Specification requires a Requirements section.');
    else if (!requirements.length) report('empty-requirements', 'Specification requires at least one requirement.');
  }
  if (kind === 'delta') {
    if (requirements.length === 0 && renames.length === 0) report('missing-delta', 'Delta contains no recognized specification operations.');
    for (const rename of renames) {
      const old = requirements.find(requirement => requirement.operation === 'REMOVED'
        ? foldName(requirement.name) === foldName(rename.from)
        : requirement.operation === 'MODIFIED' && requirement.name === rename.from);
      const added = requirements.find(requirement => requirement.operation === 'ADDED' && requirement.name === rename.to);
      if (old || added) report('rename-collision', `Rename "${rename.from}" → "${rename.to}" conflicts with the ${(old ?? added)!.operation} section.`, rename.line);
    }
  }
  return {
    source, path, revision, kind, title: titleLine?.heading?.name ?? path.split('/').at(-1) ?? path,
    purpose, purposeSpan, requirements, renames, sections, diagnostics, newline,
    unknown: uncovered(source, known),
  };
}
