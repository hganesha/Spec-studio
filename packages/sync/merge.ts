import { diffLines, diffWordsWithSpace, type Change } from 'diff';
import { parseSpec } from '../spec/browser.ts';

type Edit = { start: number; end: number; text: string };
type SideEdit = Edit & { side: 'ours' | 'theirs' };
type ResolveInsertion = (ours: string, theirs: string) => string | undefined;

export interface MergeConflict {
  start: number;
  end: number;
  base: string;
  ours: string;
  theirs: string;
}

export interface MergeResult {
  source: string;
  conflicts: MergeConflict[];
}

function edits(changes: Change[]): Edit[] {
  const result: Edit[] = [];
  let offset = 0;
  let pending: Edit | undefined;
  for (const change of changes) {
    if (!change.added && !change.removed) {
      if (pending) result.push(pending);
      pending = undefined;
      offset += change.value.length;
      continue;
    }
    pending ??= { start: offset, end: offset, text: '' };
    if (change.removed) {
      offset += change.value.length;
      pending.end = offset;
    } else {
      pending.text += change.value;
    }
  }
  if (pending) result.push(pending);
  return result;
}

function collides(left: Edit, right: Edit): boolean {
  if (left.start === left.end && right.start === right.end) return left.start === right.start;
  return left.start < right.end && right.start < left.end;
}

function replace(base: string, start: number, end: number, replacements: Edit[]): string {
  let result = '';
  let offset = start;
  for (const edit of replacements) {
    result += base.slice(offset, edit.start) + edit.text;
    offset = edit.end;
  }
  return result + base.slice(offset, end);
}

function marker(text: string, eol: string): string {
  return text && !text.endsWith('\n') ? text + eol : text;
}

function mark(base: string, ours: string, theirs: string, eol: string): string {
  return [
    '<<<<<<< Studio' + eol,
    marker(ours, eol),
    '||||||| Base' + eol,
    marker(base, eol),
    '=======' + eol,
    marker(theirs, eol),
    '>>>>>>> Repository' + eol,
  ].join('');
}

function mergeEdits(base: string, ours: Edit[], theirs: Edit[], refine: boolean, resolveInsertion?: ResolveInsertion): MergeResult {
  const ordered: SideEdit[] = [
    ...ours.map((edit): SideEdit => ({ ...edit, side: 'ours' })),
    ...theirs.map((edit): SideEdit => ({ ...edit, side: 'theirs' })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  const groups: SideEdit[][] = [];
  for (const edit of ordered) {
    const previous = groups.at(-1);
    if (previous?.some((candidate) => candidate.side !== edit.side && collides(candidate, edit))) {
      previous.push(edit);
    } else {
      groups.push([edit]);
    }
  }

  const eol = base.includes('\r\n') ? '\r\n' : '\n';
  const conflicts: MergeConflict[] = [];
  const merged: Edit[] = [];
  for (const group of groups) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    const start = group[0].start;
    const end = Math.max(...group.map((edit) => edit.end));
    const original = base.slice(start, end);
    const left = replace(base, start, end, group.filter((edit) => edit.side === 'ours'));
    const right = replace(base, start, end, group.filter((edit) => edit.side === 'theirs'));
    if (left === right) {
      merged.push({ start, end, text: left });
      continue;
    }
    if (start === end && resolveInsertion) {
      const combined = resolveInsertion(left, right);
      if (combined !== undefined) {
        merged.push({ start, end, text: combined });
        continue;
      }
    }
    if (refine && original && original.length + left.length + right.length <= 20_000) {
      const wordMerge = merge(original, left, right, false);
      if (!wordMerge.conflicts.length) {
        merged.push({ start, end, text: wordMerge.source });
        continue;
      }
    }
    conflicts.push({ start, end, base: original, ours: left, theirs: right });
    merged.push({ start, end, text: mark(original, left, right, eol) });
  }
  return { source: replace(base, 0, base.length, merged), conflicts };
}

function merge(base: string, ours: string, theirs: string, lines: boolean, resolveInsertion?: ResolveInsertion): MergeResult {
  if (ours === theirs || theirs === base) return { source: ours, conflicts: [] };
  if (ours === base) return { source: theirs, conflicts: [] };

  const options = { maxEditLength: 2500 };
  const ourChanges = lines ? diffLines(base, ours, options) : diffWordsWithSpace(base, ours, options);
  const theirChanges = lines ? diffLines(base, theirs, options) : diffWordsWithSpace(base, theirs, options);
  if (!ourChanges || !theirChanges) {
    const eol = base.includes('\r\n') ? '\r\n' : '\n';
    return { source: mark(base, ours, theirs, eol), conflicts: [{ start: 0, end: base.length, base, ours, theirs }] };
  }
  return mergeEdits(base, edits(ourChanges), edits(theirChanges), lines, resolveInsertion);
}

/** Merge independent source edits while surfacing every competing edit. */
export function mergeText(base: string, ours: string, theirs: string): MergeResult {
  return merge(base, ours, theirs, true);
}

/** Combine concurrent additions at one requirement boundary and validate the merged identity space. */
export function mergeSpecification(path: string, base: string, ours: string, theirs: string): MergeResult {
  const baseline = parseSpec(base, path);
  if (baseline.kind === 'markdown') return mergeText(base, ours, theirs);
  const eol = baseline.newline;
  const additions = (fragment: string) => {
    if (!/^### Requirement:[ \t]/u.test(fragment.trimStart()) ||
        /^(?:#{1,2}|###(?![ \t]+Requirement:))[ \t]/mu.test(fragment)) return null;
    const document = parseSpec(`# Merge fragment${eol}${eol}## Purpose${eol}${eol}${baseline.purpose}${eol}${eol}## Requirements${eol}${eol}${fragment}`,
      'openspec/specs/merge-fragment/spec.md');
    if (!document.requirements.length || document.diagnostics.some(item => item.severity === 'error')) return null;
    return document.requirements.map(requirement => requirement.name);
  };
  const resolveInsertion = baseline.kind === 'spec' ? (left: string, right: string) => {
    const leftNames = additions(left);
    const rightNames = additions(right);
    if (!leftNames || !rightNames || rightNames.some(name => leftNames.includes(name))) return undefined;
    const separator = left.endsWith(eol + eol) || right.startsWith(eol) ? '' : left.endsWith(eol) ? eol : eol + eol;
    return left + separator + right;
  } : undefined;
  const result = merge(base, ours, theirs, true, resolveInsertion);
  if (result.conflicts.length) return result;
  const hasErrors = (text: string) => parseSpec(text, path).diagnostics.some(item => item.severity === 'error');
  if (!hasErrors(result.source) || hasErrors(ours) || hasErrors(theirs)) return result;
  return {
    source: mark(base, ours, theirs, eol),
    conflicts: [{ start: 0, end: base.length, base, ours, theirs }],
  };
}
