import { normalizeName } from './parse.ts';
import type { Patch, ScenarioInput, Section, Span, SpecCommand, SpecDocument } from './types.ts';

export function patchSource(source: string, patches: readonly Patch[]): string {
  let cursor = 0;
  let result = '';
  for (const patch of [...patches].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (!Number.isSafeInteger(patch.start) || !Number.isSafeInteger(patch.end) ||
      patch.start < cursor || patch.end < patch.start || patch.end > source.length) {
      throw new RangeError('Source edits overlap or exceed the document.');
    }
    result += source.slice(cursor, patch.start) + patch.text;
    cursor = patch.end;
  }
  return result + source.slice(cursor);
}

export function adaptNewlines(text: string, newline: string): string {
  return text.replace(/\r\n|\n|\r/g, newline);
}

function plainName(value: string): string {
  const name = value.trim();
  if (!name || /[\r\n]/.test(name) || normalizeName(name) !== name) {
    throw new Error('Enter a non-empty, single-line heading name.');
  }
  return name;
}

function editBody(document: SpecDocument, span: Span, text: string): string {
  if (text === document.source.slice(span.start, span.end)) return document.source;
  const replacement = adaptNewlines(text, document.newline);
  return patchSource(document.source, [{
    ...span, text: span.start === span.end && replacement ? document.newline + replacement : replacement,
  }]);
}

/**
 * Insert a Markdown block without reformatting the existing heading, separator
 * or adjacent bytes. A block never starts or ends with a newline.
 */
export function insertBlock(source: string, at: number, block: string, newline: string): Patch {
  const before = source.slice(0, at).match(/(?:[ \t]*(?:\r\n|\n|\r))+[ \t]*$/)?.[0] ?? '';
  const count = before.match(/\r\n|\n|\r/g)?.length ?? 0;
  const prefix = at ? newline.repeat(Math.max(0, 2 - count)) : '';
  const suffix = at < source.length ? newline.repeat(2) : newline;
  return { start: at, end: at, text: prefix + block + suffix };
}

function appendToSection(document: SpecDocument, section: Section | undefined, title: string, block: string): string {
  const at = section?.span.end ?? document.source.length;
  const content = section ? block : ['## ' + title, '', block].join(document.newline);
  return patchSource(document.source, [insertBlock(document.source, at, content, document.newline)]);
}

function scenarioBlock(scenario: ScenarioInput, newline: string): string {
  return ['#### Scenario: ' + plainName(scenario.name), adaptNewlines(scenario.text, newline)].filter(Boolean).join(newline);
}

function deleteBlock(document: SpecDocument, span: Span): string {
  return patchSource(document.source, [{ ...span, text: '' }]);
}

function findSection(document: SpecDocument, name: string): Section | undefined {
  const matches = document.sections.filter(section => section.name.toLowerCase() === name.toLowerCase());
  return document.kind === 'spec' ? matches[0] : matches.at(-1);
}

export function editSpec(document: SpecDocument, command: SpecCommand): string {
  const { source, newline } = document;
  switch (command.type) {
    case 'set-purpose': {
      if (document.purposeSpan) return editBody(document, document.purposeSpan, command.text);
      const position = document.sections[0]?.headerSpan.start ?? source.length;
      const block = ['## Purpose', '', adaptNewlines(command.text, newline)].join(newline);
      return patchSource(source, [insertBlock(source, position, block.trimEnd(), newline)]);
    }
    case 'add-requirement': {
      if (document.kind === 'markdown') throw new Error('Open an OpenSpec specification or delta first.');
      const name = plainName(command.name);
      const operation = command.operation ?? (document.kind === 'spec' ? 'BASE' : 'ADDED');
      if ((operation === 'BASE') !== (document.kind === 'spec')) throw new Error('Requirement operation does not match the document type.');
      if (document.requirements.some(requirement => requirement.name === name)) throw new Error(`Requirement "${name}" already exists.`);
      if (operation === 'REMOVED' && command.scenarios?.length) throw new Error('A removal cannot include scenarios.');
      const section = operation === 'BASE' ? 'Requirements' : operation + ' Requirements';
      const block = [
        '### Requirement: ' + name,
        adaptNewlines(command.text, newline),
        ...(command.scenarios ?? []).map(scenario => scenarioBlock(scenario, newline)),
      ].filter(Boolean).join(newline.repeat(2));
      return appendToSection(document, findSection(document, section), section, block);
    }
    case 'add-rename': {
      if (document.kind !== 'delta') throw new Error('Rename operations belong in a delta specification.');
      const from = plainName(command.from);
      const to = plainName(command.to);
      if (from.includes('`') || to.includes('`')) throw new Error('Rename mapping names cannot include backticks.');
      if (from === to || document.renames.some(rename => rename.from === from || rename.to === to)) throw new Error('Rename source and destination must be distinct and unique.');
      const section = 'RENAMED Requirements';
      const block = ['- FROM: `### Requirement: ' + from + '`', '- TO: `### Requirement: ' + to + '`'].join(newline);
      return appendToSection(document, findSection(document, section), section, block);
    }
    case 'remove-rename': {
      const rename = document.renames.find(pair => pair.id === command.id);
      if (!rename) throw new Error('Rename mapping was not found.');
      return patchSource(source, [{ ...rename.fromLineSpan, text: '' }, { ...rename.toLineSpan, text: '' }]);
    }
  }

  const requirement = document.requirements.find(candidate => candidate.id === command.id);
  if (!requirement) throw new Error('Requirement was not found in this revision.');
  switch (command.type) {
    case 'set-requirement-body':
      return editBody(document, requirement.bodySpan, command.text);
    case 'rename-requirement': {
      const name = plainName(command.name);
      if (document.requirements.some(candidate => candidate.id !== requirement.id && candidate.name === name)) throw new Error(`Requirement "${name}" already exists.`);
      return patchSource(source, [{ ...requirement.nameSpan, text: name }]);
    }
    case 'remove-requirement':
      return deleteBlock(document, requirement.foreignTail
        ? { start: requirement.span.start, end: requirement.foreignTail.start }
        : requirement.span);
    case 'add-scenario': {
      if (requirement.operation === 'REMOVED') throw new Error('A removal cannot include scenarios.');
      const name = plainName(command.name);
      if (requirement.scenarios.some(scenario => scenario.name === name)) throw new Error(`Scenario "${name}" already exists.`);
      const at = requirement.foreignTail?.start ?? requirement.span.end;
      const patch = insertBlock(source, at, scenarioBlock(command, newline), newline);
      // The block ends on a content line, so the existing separator is useful
      // as the inserted block's separator too.
      if (at === requirement.span.end && at < source.length) {
        patch.text = patch.text.slice(0, -newline.length * 2);
      }
      return patchSource(source, [patch]);
    }
    default: {
      const scenario = requirement.scenarios.find(candidate => candidate.id === command.scenarioId);
      if (!scenario) throw new Error('Scenario was not found in this revision.');
      switch (command.type) {
        case 'set-scenario-body':
          return editBody(document, scenario.bodySpan, command.text);
        case 'remove-scenario':
          return deleteBlock(document, scenario.span);
        case 'rename-scenario': {
          const name = plainName(command.name);
          if (requirement.scenarios.some(candidate => candidate.id !== scenario.id && candidate.name === name)) throw new Error(`Scenario "${name}" already exists.`);
          return patchSource(source, [{ ...scenario.nameSpan, text: name }]);
        }
      }
    }
  }
}
