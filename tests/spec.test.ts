import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyDelta, editSpec, parseSpec, parseYamlSource, patchSource, semanticDiff, setYamlScalar } from '../packages/spec/index.ts';

const path = 'openspec/specs/identity/sessions/spec.md';
const deltaPath = 'openspec/changes/improve-sessions/specs/identity/sessions/spec.md';
const purpose = 'Session records preserve authenticated device access until their authenticated state expires.';
const current = [
  '# Device sessions',
  '',
  '## Purpose',
  purpose,
  '',
  '## Requirements ##',
  '',
  'An unprojected introductory note.',
  '',
  '### Requirement: Keep client session ###',
  'The service SHALL issue a client session.',
  '',
  '#### Scenario: Sign in from a new device ##',
  '- **WHEN** someone signs in',
  '- **THEN** create a session',
  '',
  '### Requirement: Keep legacy transfer',
  'The service SHALL retain the legacy transfer option.',
  '',
  '#### Scenario: Legacy client',
  '- **WHEN** a legacy client requests a transfer',
  '- **THEN** transfer the session',
  '',
  '## Notes',
  '<!-- This comment and any following example must stay untouched. -->',
  '```md',
  '### Requirement: Hidden in a code example',
  '#### Scenario: Also hidden',
  '```',
  '',
].join('\r\n');

const change = [
  '# Spec delta',
  '',
  '## rEnAmEd Requirements ##',
  '+ FROM: `### Requirement: Keep client session`',
  '* TO: `### Requirement: Track device sessions`',
  '',
  '## MODIFIED Requirements',
  '### Requirement: Track device sessions',
  'The service SHALL issue and audit each client session.',
  '',
  '#### Scenario: Sign in from a new device',
  '- **WHEN** someone signs in',
  '- **THEN** create a session and record the device',
  '',
  '## REMOVED Requirements',
  '- `### Requirement: Keep legacy transfer`',
  '',
  '## ADDED Requirements',
  '### Requirement: Revoke lost devices',
  'The user SHALL be able to revoke a lost device.',
  '',
  '#### Scenario: Device is inaccessible',
  '- **WHEN** a device is marked lost',
  '- **THEN** expire its active session',
  '',
].join('\n');

describe('native Markdown projection and source edits', () => {
  it('retains original bytes, computes a UTF-8 digest and ignores fenced examples', () => {
    const source = '\uFEFF' + current.replace('Device sessions', 'Device sessions 🛰');
    const spec = parseSpec(source, path);
    expect(spec.source).toBe(source);
    expect(spec.revision).toBe(createHash('sha256').update(source).digest('hex'));
    expect(spec.requirements.map(requirement => requirement.name)).toEqual(['Keep client session', 'Keep legacy transfer']);
    expect(spec.title).toBe('Device sessions 🛰');
    expect(spec.requirements[0].scenarios[0].name).toBe('Sign in from a new device');
    expect(spec.diagnostics).toEqual([]);
    expect(patchSource(source, [])).toBe(source);
  });

  it('edits only the selected name or body and retains comments, BOM, and CRLF', () => {
    const source = '\uFEFF' + current;
    const spec = parseSpec(source, path);
    const requirement = spec.requirements[0];
    const renamed = editSpec(spec, { type: 'rename-requirement', id: requirement.id, name: 'Client session' });
    expect(renamed).toBe(source.replace('Requirement: Keep client session', 'Requirement: Client session'));
    const updated = editSpec(spec, { type: 'set-requirement-body', id: requirement.id, text: 'The service SHALL issue a secure session.\nIt MUST be logged.' });
    expect(updated).toBe(source.replace('The service SHALL issue a client session.', 'The service SHALL issue a secure session.\r\nIt MUST be logged.'));
    expect(editSpec(spec, { type: 'set-requirement-body', id: requirement.id, text: requirement.text })).toBe(source);
  });

  it('preserves carriage returns, hard breaks, and unaffected scenario identity', () => {
    const source = current.replaceAll('\r\n', '\r').replace('someone signs in', 'someone signs in  ');
    const spec = parseSpec(source, path);
    const requirement = spec.requirements[0];
    const scenario = requirement.scenarios[0];
    const changed = editSpec(spec, { type: 'set-scenario-body', id: requirement.id, scenarioId: scenario.id, text: scenario.text.replace('create a session', 'audit the user') });
    expect(changed).toBe(source.replace('create a session', 'audit the user'));
    expect(parseSpec(changed, path).requirements[0].scenarios[0].id).toBe(scenario.id);
  });

  it('inserts scenarios and requirements at their semantic boundaries', () => {
    const initial = parseSpec(current, path);
    const requirement = initial.requirements[0];
    const scenario = { name: 'A known device', text: '- **WHEN** the device returns\n- **THEN** continue the session' };
    const source = editSpec(initial, { type: 'add-scenario', id: requirement.id, ...scenario });
    const expanded = parseSpec(source, path);
    expect(expanded.requirements[0].scenarios.map(item => item.name)).toEqual(['Sign in from a new device', scenario.name]);
    const next = editSpec(expanded, { type: 'add-requirement', name: 'Check device', text: 'The service SHALL check a device.', scenarios: [scenario] });
    const parsed = parseSpec(next, path);
    expect(parsed.requirements.map(item => item.name)).toEqual(['Keep client session', 'Keep legacy transfer', 'Check device']);
    expect(parsed.diagnostics).toEqual([]);
    expect(next.split('## Notes')[1]).toBe(current.split('## Notes')[1]);
  });

  it('rejects overlapping patches and diagnoses a malformed specification', () => {
    expect(() => patchSource('abcdef', [{ start: 1, end: 3, text: '' }, { start: 2, end: 6, text: '' }])).toThrow(RangeError);
    const broken = parseSpec('### Requirement: Lost\n', path);
    expect(broken.diagnostics.map(issue => issue.code)).toEqual(['orphan-requirement', 'missing-purpose', 'missing-requirements']);
    expect(broken.source).toBe('### Requirement: Lost\n');
  });

  it('retains prose between rename lines when deleting the mapping', () => {
    const source = change.replace('* TO:', '<!-- keep this -->\n* TO:');
    const parsed = parseSpec(source, deltaPath);
    const edited = editSpec(parsed, { type: 'remove-rename', id: parsed.renames[0].id });
    expect(edited).toContain('<!-- keep this -->');
    expect(parseSpec(edited, deltaPath).renames).toEqual([]);
  });
});

describe('effective specification and semantic diff', () => {
  it('runs all four operations in native order and preserves unprojected source', () => {
    const parsed = parseSpec(current, path);
    const effective = applyDelta(parsed, parseSpec(change, deltaPath));
    expect(effective.diagnostics).toEqual([]);
    expect(effective.document?.requirements.map(requirement => requirement.name)).toEqual(['Track device sessions', 'Revoke lost devices']);
    expect(effective.source).toContain('An unprojected introductory note.\r\n');
    expect(effective.source).toContain('## Requirements ##');
    expect(effective.source.split('## Notes')[1]).toBe(current.split('## Notes')[1]);
    expect(effective.source.replaceAll('\r\n', '')).not.toContain('\n');
    const diff = semanticDiff(parsed, effective.document!, effective.renames);
    expect(diff.map(item => item.type)).toEqual(['renamed', 'removed', 'added']);
    expect(diff[0].scenarios?.modified).toEqual(['Sign in from a new device']);
  });

  it('leaves the baseline untouched when a modification would lose scenarios', () => {
    const parsed = parseSpec(current, path);
    const changed = parseSpec(change.replace('#### Scenario: Sign in from a new device', '#### Scenario: Unknown device'), deltaPath);
    const effective = applyDelta(parsed, changed);
    expect(effective.diagnostics.some(issue => issue.code === 'scenario-loss')).toBe(true);
    expect(effective.source).toBe(current);
    expect(effective.document).toBe(parsed);
  });

  it('treats an already synced change as a byte-identical no-op', () => {
    const parsed = parseSpec(current, path);
    const delta = parseSpec(change, deltaPath);
    const initial = applyDelta(parsed, delta);
    const repeated = applyDelta(initial.document, delta);
    expect(repeated.source).toBe(initial.source);
    expect(repeated.diagnostics.filter(issue => issue.severity === 'error')).toEqual([]);
  });

  it('creates a main spec for ADDED and carries the delta purpose', () => {
    const source = ['# New', '## Purpose', purpose, '## ADDED Requirements', '### Requirement: Device authorization', 'This system SHALL authorize devices.', '#### Scenario: Request device access', '- **WHEN** a device connects', '- **THEN** authorize the device'].join('\n');
    const effective = applyDelta(null, parseSpec(source, deltaPath));
    expect(effective.document?.purpose).toBe(purpose);
    expect(effective.document?.path).toBe(path);
    expect(effective.document?.requirements[0].operation).toBe('BASE');
    expect(effective.diagnostics).toEqual([]);
  });
});

describe('CST-aware YAML scalar editing', () => {
  it('preserves anchors, scalar quotes, comments, and untouched source', () => {
    const source = '# Workflow\r\nname: &id "old-name" # keep\r\ncopy: *id\r\nrequires: []\r\n';
    const updated = setYamlScalar(source, ['name'], 'next-name');
    expect(updated).toBe(source.replace('"old-name"', '"next-name"'));
    expect(setYamlScalar(source, ['name'], 'old-name')).toBe(source);
    expect(() => setYamlScalar(source, ['copy'], 'next-name')).toThrow(/scalar/);
  });

  it('preserves literal scalar comments, indentation, and unrelated YAML', () => {
    const source = 'a:\r\n  b: |2- # keep\r\n    First\r\n# outer\r\nc: foo\r\n';
    const text = 'New\nline\n';
    const updated = setYamlScalar(source, ['a', 'b'], text);
    expect(updated).toContain(' | # keep\r\n    New\r\n    line\r\n# outer\r\nc: foo\r\n');
    expect(parseYamlSource(updated).document.getIn(['a', 'b'])).toBe(text);
  });
});

it('uses the same capability and requirement semantics as CLI validate and archive', async () => {
  const { spawn } = await import('node:child_process');
  const { mkdtemp, mkdir, open, readFile, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = await mkdtemp(join(tmpdir(), 'openspec-sdk-cli-'));
  const bin = fileURLToPath(new URL('../node_modules/@fission-ai/openspec/bin/openspec.js', import.meta.url));
  async function openspec(...args: string[]) {
    const stdoutPath = join(root, '.cli-stdout');
    const stderrPath = join(root, '.cli-stderr');
    const stdout = await open(stdoutPath, 'w');
    const stderr = await open(stderrPath, 'w');
    try {
      const child = spawn(process.execPath, [bin, ...args], {
        cwd: root, env: { ...process.env, OPENSPEC_TELEMETRY: '0' }, stdio: ['ignore', stdout.fd, stderr.fd],
      });
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once('exit', resolve);
        child.once('error', reject);
      });
      const output = await readFile(stdoutPath, 'utf8');
      if (code !== 0) throw new Error(output + await readFile(stderrPath, 'utf8'));
      return output;
    } finally {
      await stdout.close();
      await stderr.close();
    }
  }
  try {
    const proposal = 'openspec/changes/improve-sessions/proposal.md';
    const tasks = 'openspec/changes/improve-sessions/tasks.md';
    const files = [
      [path, current], [deltaPath, change], [tasks, '## Implementation\n\n- [x] 1.1 Update session handling\n'],
      [proposal, '# Improve sessions\n\n## Why\n\nUsers need audited, revocable device sessions.\n\n## What Changes\n\n- Audit sessions and remove legacy transfer.\n\n## Capabilities\n\n### Modified Capabilities\n\n- `identity/sessions`\n\n## Impact\n\nSession service and device settings.\n'],
    ];
    await Promise.all(files.map(async ([relative, source]) => {
      const destination = join(root, relative);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, source);
    }));
    expect((await openspec('--version')).trim()).toBe('2.3.0');
    const published = JSON.parse(await openspec('validate', '--all', '--json', '--no-interactive'));
    expect(published.summary.totals.failed).toBe(0);
    const effective = applyDelta(parseSpec(current, path), parseSpec(change, deltaPath));
    expect(effective.diagnostics).toEqual([]);
    expect(await openspec('archive', 'improve-sessions', '--yes', '--json')).toContain('improve-sessions');
    const archived = await readFile(join(root, path), 'utf8');
    const expected = parseSpec(archived, path);
    expect(semanticDiff(expected, effective.document!)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps a fence inside opaque frontmatter from masking the delta body', () => {
  const source = ['---', '"opaque": |', '  ```', '---', change].join('\n');
  const parsed = parseSpec(source, deltaPath);
  expect(parsed.renames).toHaveLength(1);
  expect(parsed.requirements).toHaveLength(3);
  expect(parsed.source).toBe(source);
});
