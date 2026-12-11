import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { mergeSpecification, mergeText, Workspace, type WorkspaceContext } from '../packages/sync/index.ts';
import { parseSpec } from '../packages/spec/index.ts';

const proposal = 'openspec/changes/expand-audit/proposal.md';
const design = 'openspec/changes/expand-audit/design.md';
const config = 'openspec/config.yaml';
const original = '\ufeff# Expand audit\r\n\r\n<!-- keep this -->\r\n\r\nRecord agent activity.  \r\n';

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
}

async function repo(action: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-sync-test-')));
  try {
    git(root, 'init', '-b', 'main');
    git(root, 'config', 'user.name', 'Studio test');
    git(root, 'config', 'user.email', 'studio@example.net');
    await mkdir(join(root, 'openspec/changes/expand-audit'), { recursive: true });
    await writeFile(join(root, proposal), original);
    await writeFile(join(root, design), '# Design\n');
    await writeFile(join(root, config), 'schema: spec-driven\n');
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'Initial specification');
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function work(root: string, action: (workspace: Workspace) => Promise<void>, watch = false): Promise<void> {
  const workspace = await Workspace.open(root, { watch });
  try {
    await action(workspace);
  } finally {
    await workspace.close();
  }
}

describe('worktree synchronization', () => {
  test('keeps original bytes and inode for unchanged source', () => repo(async (root) => work(root, async (workspace) => {
    const before = await stat(join(root, proposal));
    const file = (await workspace.read(proposal))!;
    expect(file.source).toBe(original);
    await workspace.write([{ path: proposal, source: file.source, revision: file.revision }], 'main');
    expect(await readFile(join(root, proposal))).toEqual(Buffer.from(original));
    expect((await stat(join(root, proposal))).ino).toBe(before.ino);
  })));

  test('serializes competing edits and reports the winning revision', () => repo(async (root) => work(root, async (workspace) => {
    const file = (await workspace.read(proposal))!;
    const first = workspace.write([{ path: proposal, source: '# Written by Studio\n', revision: file.revision }]);
    const second = workspace.write([{ path: proposal, source: '# Concurrent writer\n', revision: file.revision }]);
    const [saved, stale] = await Promise.allSettled([first, second]);
    expect(saved.status).toBe('fulfilled');
    expect(stale).toMatchObject({
      status: 'rejected',
      reason: { statusCode: 409, current: { source: '# Written by Studio\n' } },
    });
    expect(await readFile(join(root, proposal), 'utf8')).toBe('# Written by Studio\n');
  })));

  test('watches external changes and keeps the valid projection when YAML breaks', () => repo(async (root) => work(root, async (workspace) => {
    const file = (await workspace.read(config))!;
    const activity = new Promise((resolve) => {
      workspace.on('activity', (event) => {
        if (event.path === config && event.kind === 'change') resolve(event);
      });
    });
    await writeFile(join(root, config), 'schema: [');
    await activity;
    const invalid = workspace.list().find(({ path }) => path === config);
    expect(invalid).toMatchObject({ valid: false, lastValid: { source: file.source, revision: file.revision } });
    expect(await readFile(join(root, config), 'utf8')).toBe('schema: [');
    await expect(workspace.write([{ path: config, source: 'schema: [', revision: invalid!.revision }]))
      .rejects.toMatchObject({ statusCode: 422 });
    await workspace.write([{ path: config, source: 'schema: spec-driven\n# Recovered\n', revision: invalid!.revision }]);
    expect((await workspace.read(config))?.valid).toBe(true);
  }, true)));

  test('checks external revisions even without a watcher', () => repo(async (root) => work(root, async (workspace) => {
    const file = (await workspace.read(proposal))!;
    await writeFile(join(root, proposal), '# Saved by Git-native agent\n');
    await expect(workspace.write([{ path: proposal, source: '# Studio draft\n', revision: file.revision }], 'main'))
      .rejects.toMatchObject({ statusCode: 409, current: { path: proposal, source: '# Saved by Git-native agent\n' } });
  })));

  test('guards against branch switches with an unchanged file hash', () => repo(async (root) => work(root, async (workspace) => {
    const file = (await workspace.read(proposal))!;
    git(root, 'switch', '-c', 'audit-rewrite');
    await expect(workspace.write([{ path: proposal, source: '# Studio draft\n', revision: file.revision }], 'main'))
      .rejects.toMatchObject({ statusCode: 409, context: { branch: 'audit-rewrite', worktree: root } });
    expect(await readFile(join(root, proposal), 'utf8')).toBe(original);
    git(root, 'switch', 'main');
    await workspace.write([{ path: proposal, source: '# Studio draft\n', revision: file.revision }], 'main');
  })));

  test('discovers the actual Git directory for linked worktrees', () => repo(async (root) => {
    const target = join(root, 'linked-worktree');
    git(root, 'worktree', 'add', '-b', 'side', target);
    await work(target, async (workspace) => {
      expect(await workspace.context()).toMatchObject({ branch: 'side', worktree: target });
      const file = (await workspace.read(proposal))!;
      await workspace.write([{ path: proposal, source: '# Side branch\n', revision: file.revision }], 'side');
      expect(await readFile(join(root, proposal), 'utf8')).toBe(original);
      expect(await readFile(join(target, proposal), 'utf8')).toBe('# Side branch\n');
    });
  }));

  test('rejects traversal and source symlinks', () => repo(async (root) => work(root, async (workspace) => {
    await writeFile(join(root, 'unmanaged.md'), '# Unmanaged\n');
    await symlink(join(root, 'unmanaged.md'), join(root, 'openspec/symlink.md'));
    for (const path of ['openspec/../unmanaged.md', 'openspec/symlink.md']) {
      await expect(workspace.write([{ path, source: 'changed', revision: null }])).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(await readFile(join(root, 'unmanaged.md'), 'utf8')).toBe('# Unmanaged\n');
  })));

  test('does not turn non-UTF-8 native bytes into replacement characters on save', () => repo(async (root) => work(root, async (workspace) => {
    const bytes = Buffer.from([0x66, 0x80, 0x6f]);
    await writeFile(join(root, proposal), bytes);
    const current = await workspace.read(proposal);
    expect(current).toMatchObject({ valid: false, lastValid: { source: original } });
    expect(await readFile(join(root, proposal))).toEqual(bytes);
  })));
});

function crashTransaction(root: string, context: WorkspaceContext): void {
  const recoveryURL = new URL('../packages/sync/recovery.ts', import.meta.url).href;
  const filesURL = new URL('../packages/sync/files.ts', import.meta.url).href;
  const script = `
    import { takeLease, Transactions } from ${JSON.stringify(recoveryURL)};
    import { absolutePath, readDiskFile } from ${JSON.stringify(filesURL)};
    const { root, context, proposal, design } = JSON.parse(process.argv[1]);
    const directory = root + '/.git/openspec-studio';
    takeLease(directory);
    const transaction = new Transactions(root, directory);
    const edits = [proposal, design].map(path => ({
      path,
      source: '# Interrupted write\\n',
      current: readDiskFile(absolutePath(root, path)),
    }));
    let checkpoints = 0;
    await transaction.write(edits, context, async () => {
      if (++checkpoints === 2) process.exit(137);
      return context;
    });`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify({
    root, context, proposal, design,
  })], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(137);
}

describe('transaction recovery', () => {
  test('rolls back an interrupted transaction using the durable journal', () => repo(async (root) => {
    let context!: WorkspaceContext;
    await work(root, async (workspace) => { context = await workspace.context(); });
    crashTransaction(root, context);
    expect(await readFile(join(root, proposal), 'utf8')).toBe('# Interrupted write\n');
    expect(await readFile(join(root, design), 'utf8')).toBe('# Design\n');
    await work(root, async (workspace) => {
      expect(workspace.recentActivity()).toContainEqual(expect.objectContaining({ kind: 'recovery', message: expect.stringContaining('Rolled back') }));
      expect((await workspace.read(proposal))?.source).toBe(original);
      expect((await workspace.read(design))?.source).toBe('# Design\n');
      expect(git(root, 'status', '--porcelain')).toBe('');
    });
  }));

  test('preserves a native edit inserted after a Studio process stops', () => repo(async (root) => {
    let context!: WorkspaceContext;
    await work(root, async (workspace) => { context = await workspace.context(); });
    crashTransaction(root, context);
    await writeFile(join(root, proposal), '# External repair\n');
    await work(root, async (workspace) => {
      expect(workspace.recentActivity()).toContainEqual(expect.objectContaining({ kind: 'recovery', message: expect.stringContaining('needs review') }));
      expect((await workspace.read(proposal))?.source).toBe('# External repair\n');
      expect((await workspace.read(design))?.source).toBe('# Design\n');
      await expect(workspace.write([{path: design, source: '# Attempt\n', revision: (await workspace.read(design))!.revision}]))
        .rejects.toMatchObject({ statusCode: 409 });
    });
  }));
});

describe('three-way source merge', () => {
  test('merges independent requirement insertions at the same native anchor', () => {
    const path = 'openspec/specs/capability/spec.md';
    const prefix = '# Capability\n\n## Purpose\n\nDefine the complete observable behavior for this product capability.\n\n## Requirements\n\n';
    const block = (name: string) => `### Requirement: ${name}\nThe application SHALL record this outcome.\n\n#### Scenario: Recording\n- **WHEN** the action succeeds\n- **THEN** the outcome is recorded\n`;
    const base = prefix + block('First');
    const ours = base + '\n' + block('Second');
    const theirs = base + '\n' + block('Third');
    const result = mergeSpecification(path, base, ours, theirs);
    expect(result.conflicts).toEqual([]);
    expect(result.source.startsWith(base)).toBe(true);
    expect(parseSpec(result.source, path).requirements.map(requirement => requirement.name)).toEqual(['First', 'Second', 'Third']);
  });

  test('surfaces duplicate requirement identity created by disjoint source edits', () => {
    const path = 'openspec/specs/capability/spec.md';
    const prefix = '# Capability\n\n## Purpose\n\nDefine the complete observable behavior for this product capability.\n\n## Requirements\n\n';
    const block = (name: string) => `### Requirement: ${name}\nThe application MUST record this outcome.\n\n#### Scenario: Recording\n- **WHEN** the action succeeds\n- **THEN** the outcome is recorded\n`;
    const base = prefix + block('First') + '\n' + block('Second');
    const ours = base.replace('Requirement: First', 'Requirement: Shared');
    const theirs = base.replace('Requirement: Second', 'Requirement: Shared');
    expect(mergeText(base, ours, theirs).conflicts).toEqual([]);
    expect(mergeSpecification(path, base, ours, theirs).conflicts).toHaveLength(1);
  });

  test('zips separate line and word changes without discarding formatting', () => {
    const base = '## Requirements\r\n\r\nRecord read and write activity.\r\n';
    const ours = base.replace('read', 'view');
    const theirs = base.replace('write', 'update');
    expect(mergeText(base, ours, theirs)).toEqual({
      source: '## Requirements\r\n\r\nRecord view and update activity.\r\n',
      conflicts: [],
    });
  });

  test('returns conflict regions for incompatible changes', () => {
    const base = '# Source\n\nDefault retention is 30 days.\n';
    const ours = base.replace('30', '10');
    const theirs = base.replace('30', '60');
    const result = mergeText(base, ours, theirs);
    expect(result.source).toContain('<<<<<<< Studio');
    expect(result.conflicts[0]).toMatchObject({
      base: 'Default retention is 30 days.\n',
      ours: 'Default retention is 10 days.\n',
      theirs: 'Default retention is 60 days.\n',
    });
  });

  test('keeps insertions immediately before another edit', () => {
    expect(mergeText('A\nB\n', 'A\nX\nB\n', 'A\nC\n')).toEqual({ source: 'A\nX\nC\n', conflicts: [] });
  });
});
