import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { watch, type FSWatcher } from 'chokidar';
import { parseDocument } from 'yaml';
import { parseSpec } from '../spec/index.ts';
import { parseWorkflowSchema } from '../schema/index.ts';
import { absolutePath, hasCode, managedPath, readDiskFile, revision, type DiskFile } from './files.ts';
import { contextsEqual, takeLease, Transactions, type PlannedWrite } from './recovery.ts';
import {
  ConflictError, WorkspaceError, type Activity, type Diagnostic, type FileEdit, type FileSnapshot, type WorkspaceContext,
} from './types.ts';

export * from './merge.ts';
export * from './types.ts';

const runFile = promisify(execFile);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface WorkspaceOptions {
  watch?: boolean;
  stateDir?: string;
}

interface LockedWorkspace {
  read(path: string): FileSnapshot | null;
  list(): Promise<FileSnapshot[]>;
}

async function git(root: string, ...args: string[]): Promise<string | null> {
  try {
    const result = await runFile('git', ['-C', root, ...args], { timeout: 5000, windowsHide: true });
    return result.stdout.trim() || null;
  } catch (error) {
    if (hasCode(error, 'ENOENT') || (error && typeof error === 'object' && 'code' in error &&
      typeof error.code === 'number')) return null;
    throw error;
  }
}

async function findGitDirectory(root: string): Promise<string | null> {
  const result = await git(root, 'rev-parse', '--show-toplevel', '--absolute-git-dir');
  if (!result) return null;
  const [toplevel, directory] = result.split('\n');
  return toplevel === root && directory ? directory : null;
}

function validate(path: string, source: string): Diagnostic[] {
  if (Buffer.from(source).toString('utf8') !== source) return [{ severity: 'error', message: 'Source contains invalid Unicode' }];
  if (/^<{7} .*\r?$/m.test(source) && /^={7}\r?$/m.test(source) && /^>{7} .*\r?$/m.test(source)) {
    return [{ severity: 'error', message: 'Resolve the remaining merge conflict markers before saving' }];
  }
  if (/\.ya?ml$/i.test(path)) {
    if (/^openspec\/schemas\/[^/]+\/schema\.ya?ml$/i.test(path)) {
      return parseWorkflowSchema(source).diagnostics;
    }
    return parseDocument(source, { strict: true, uniqueKeys: true }).errors.map((error) => ({
      severity: 'error',
      message: error.message,
      line: error.linePos?.[0].line,
    }));
  }
  return parseSpec(source, path).diagnostics;
}

function snapshot(path: string, disk: DiskFile, previous?: FileSnapshot): FileSnapshot {
  let source: string;
  let diagnostics: Diagnostic[];
  try {
    source = decoder.decode(disk.bytes);
    diagnostics = validate(path, source);
  } catch (error) {
    source = disk.bytes.toString('utf8');
    diagnostics = [{ severity: 'error', message: error instanceof Error ? error.message : 'Invalid source' }];
  }
  const valid = diagnostics.every(({ severity }) => severity !== 'error');
  const lastValid = previous?.valid ? { source: previous.source, revision: previous.revision } : previous?.lastValid;
  return { path, source, revision: disk.revision, valid, diagnostics, lastValid: valid ? undefined : lastValid };
}

export class Workspace extends EventEmitter<{ activity: [activity: Activity] }> {
  private readonly files = new Map<string, FileSnapshot>();
  private readonly events: Activity[] = [];
  readonly root: string;
  private readonly gitDirectory: string | null;
  private readonly stateDirectory: string;
  private readonly transactions: Transactions;
  private queue: Promise<unknown> = Promise.resolve();
  private watcher?: FSWatcher;
  private contextWatcher?: FSWatcher;
  private contextTimer?: ReturnType<typeof setInterval>;
  private lastContext?: WorkspaceContext;
  private closed = false;

  private constructor(root: string, gitDirectory: string | null, stateDirectory: string) {
    super();
    this.root = root;
    this.gitDirectory = gitDirectory;
    this.stateDirectory = stateDirectory;
    this.transactions = new Transactions(root, stateDirectory);
  }

  static async open(rootPath: string, options: WorkspaceOptions = {}): Promise<Workspace> {
    const root = await realpath(rootPath);
    const gitDirectory = await findGitDirectory(root);
    const directory = resolve(options.stateDir ?? (gitDirectory
      ? join(gitDirectory, 'openspec-studio')
      : join(tmpdir(), `openspec-studio-${process.getuid?.() ?? 'user'}-${revision(root)}`)));
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const workspace = new Workspace(root, gitDirectory, directory);
    workspace.lastContext = await workspace.gitContext();
    try {
      const release = takeLease(workspace.stateDirectory);
      try {
        workspace.recover(workspace.lastContext);
      } finally {
        release();
      }
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      workspace.record('recovery', error.message);
    }
    await workspace.scan();
    if (options.watch !== false) await workspace.startWatching();
    return workspace;
  }

  list(): FileSnapshot[] {
    return [...this.files.values()].sort((left, right) => left.path.localeCompare(right.path));
  }

  recentActivity(): Activity[] {
    return [...this.events];
  }

  async context(): Promise<WorkspaceContext> {
    return this.enqueue(() => this.refreshContext());
  }

  async read(path: string): Promise<FileSnapshot | null> {
    return this.enqueue(async () => {
      await this.refreshContext();
      return this.refresh(path, true);
    });
  }

  /** Uses the same worktree lease as Studio writes. Intended for direct native CLI calls. */
  async runExclusive<T>(action: (context: WorkspaceContext, files: LockedWorkspace) => Promise<T>, branch?: string): Promise<T> {
    return this.enqueue(async () => {
      const context = await this.refreshContext();
      if (branch !== undefined && branch !== context.branch) {
        throw new ConflictError('The Git branch changed. Reopen the draft on its original branch.', undefined, context);
      }
      const release = takeLease(this.stateDirectory);
      try {
        const latest = await this.gitContext();
        this.ensureGitIdle(latest);
        if (!contextsEqual(latest, context)) {
          throw new ConflictError('The Git context changed before the operation started', undefined, latest);
        }
        this.recover(context);
        return await action(context, {
          read: path => this.refresh(path, true),
          list: async () => {
            await this.scan(true);
            const current = await this.gitContext();
            this.ensureGitIdle(current);
            if (!contextsEqual(current, context)) {
              throw new ConflictError('The Git context changed while reading source', undefined, current);
            }
            return this.list();
          },
        });
      } finally {
        release();
        try {
          await this.refreshContext();
          await this.scan(true);
        } catch (error) {
          this.record('context', error instanceof Error ? error.message : 'Unable to refresh workspace');
        }
      }
    });
  }

  async write(edits: FileEdit[], branch?: string): Promise<FileSnapshot[]> {
    return this.runExclusive(async (context) => {
      const paths = new Set<string>();
      const planned: PlannedWrite[] = [];
      for (const edit of edits) {
        if (paths.has(edit.path)) throw new WorkspaceError(`Duplicate transaction path: ${edit.path}`, 400);
        paths.add(edit.path);
        const current = readDiskFile(absolutePath(this.root, edit.path));
        if ((current?.revision ?? null) !== edit.revision) {
          throw new ConflictError(`Source changed on disk: ${edit.path}`, this.refresh(edit.path, true), context);
        }
        const diagnostics = validate(edit.path, edit.source);
        const invalid = diagnostics.find(({ severity }) => severity === 'error');
        if (invalid) throw new WorkspaceError(invalid.message, 422, diagnostics);
        if (current?.revision !== revision(edit.source)) {
          planned.push({ path: edit.path, source: edit.source, current });
        }
      }
      try {
        await this.transactions.write(planned, context, async () => {
          const current = await this.gitContext();
          this.ensureGitIdle(current);
          if (!contextsEqual(current, context)) {
            throw new ConflictError('The Git context changed while writing', undefined, current);
          }
          return current;
        });
      } catch (error) {
        this.recover(await this.gitContext());
        if (error instanceof ConflictError && edits.length === 1) {
          throw new ConflictError(error.message, this.refresh(edits[0].path, true), error.context ?? context);
        }
        throw error;
      }
      return edits.map(({ path }) => {
        const result = this.refresh(path, true);
        if (!result) throw new ConflictError(`Saved file was removed by another process: ${path}`, null, context);
        return result;
      });
    }, branch);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.contextTimer);
    await Promise.all([this.watcher?.close(), this.contextWatcher?.close()]);
    await this.queue;
    this.removeAllListeners();
  }

  private recover(context: WorkspaceContext): void {
    this.ensureGitIdle(context);
    const message = this.transactions.recover(context);
    if (message) this.record('recovery', message);
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new WorkspaceError('Workspace is closed', 503));
    const next = this.queue.then(action);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async gitContext(): Promise<WorkspaceContext> {
    if (!this.gitDirectory) return { branch: 'unversioned', head: null, worktree: this.root };
    const headPath = join(this.gitDirectory, 'HEAD');
    const reference = (await readFile(headPath, 'utf8')).trim();
    if (!reference.startsWith('ref: ')) {
      return { branch: `detached:${reference}`, head: reference, worktree: this.root };
    }
    const ref = reference.slice('ref: '.length);
    const branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
    const head = await git(this.root, 'rev-parse', '--verify', ref);
    if ((await readFile(headPath, 'utf8')).trim() !== reference) {
      throw new ConflictError('The Git branch changed while reading its context');
    }
    return { branch, head, worktree: this.root };
  }

  private ensureGitIdle(context: WorkspaceContext): void {
    const directory = this.gitDirectory;
    if (directory && ['index.lock', 'HEAD.lock'].some((name) => existsSync(join(directory, name)))) {
      throw new ConflictError('Git is updating this worktree. Retry after it finishes.', undefined, context);
    }
  }

  private async refreshContext(): Promise<WorkspaceContext> {
    const current = await this.gitContext();
    const previous = this.lastContext;
    this.lastContext = current;
    if (previous && !contextsEqual(current, previous)) {
      if (previous.branch !== current.branch) this.files.clear();
      await this.scan();
      this.record('context', previous.branch !== current.branch
        ? `Repository switched to ${current.branch}`
        : `Git HEAD updated on ${current.branch}`);
    }
    return current;
  }

  private record(kind: Activity['kind'], message: string, path?: string): void {
    const event = { kind, message, path, branch: this.lastContext?.branch, time: new Date().toISOString() };
    this.events.push(event);
    if (this.events.length > 100) this.events.shift();
    this.emit('activity', event);
  }

  private refresh(path: string, publish: boolean): FileSnapshot | null {
    const disk = readDiskFile(absolutePath(this.root, path));
    const previous = this.files.get(path);
    if (!disk) {
      if (this.files.delete(path) && publish) this.record('unlink', 'Source removed', path);
      return null;
    }
    if (previous?.revision === disk.revision) return previous;
    const next = snapshot(path, disk, previous);
    this.files.set(path, next);
    if (publish) this.record(previous ? 'change' : 'add', next.valid ? 'Source synchronized' : 'Source has errors', path);
    return next;
  }

  private async scan(publish = false): Promise<void> {
    const seen = new Set<string>();
    const visit = async (parent: string): Promise<void> => {
      const entries = await readdir(join(this.root, parent), { withFileTypes: true }).catch((error: unknown) => {
        if (hasCode(error, 'ENOENT')) return [];
        throw error;
      });
      for (const entry of entries) {
        const path = `${parent}/${entry.name}`;
        if (entry.isDirectory() && entry.name !== '.git') await visit(path);
        if (entry.isFile() && managedPath(path)) {
          seen.add(path);
          try {
            this.refresh(path, publish);
          } catch (error) {
            if (publish) this.record('change', error instanceof Error ? error.message : 'Unable to read source', path);
          }
        }
      }
    };
    // A symlink at openspec is excluded before traversal; file reads also check each component.
    const entries = await readdir(this.root, { withFileTypes: true });
    if (entries.some((entry) => entry.name === 'openspec' && entry.isDirectory())) await visit('openspec');
    for (const path of this.files.keys()) {
      if (!seen.has(path)) {
        this.files.delete(path);
        if (publish) this.record('unlink', 'Source removed', path);
      }
    }
  }

  private async startWatching(): Promise<void> {
    this.watcher = watch(join(this.root, 'openspec'), {
      ignoreInitial: true,
      followSymlinks: false,
      awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
      ignored: (path, info) => Boolean(info?.isFile() && !managedPath(relative(this.root, path).split(sep).join('/'))),
    });
    this.watcher.on('all', (_event, target) => {
      const path = relative(this.root, target).split(sep).join('/');
      if (!managedPath(path) || this.closed) return;
      void this.enqueue(async () => {
        await this.refreshContext();
        this.refresh(path, true);
      }).catch((error: Error) => this.record('change', error.message, path));
    });
    this.watcher.on('error', (error) => this.record('change', String(error)));
    if (this.gitDirectory) {
      const refresh = (): void => {
        if (!this.closed) void this.context().catch((error: Error) => this.record('context', error.message));
      };
      this.contextWatcher = watch([join(this.gitDirectory, 'HEAD'), join(this.gitDirectory, 'logs/HEAD')], {
        ignoreInitial: true,
        followSymlinks: false,
      }).on('all', refresh).on('error', (error) => this.record('context', String(error)));
      this.contextTimer = setInterval(refresh, 1500);
      this.contextTimer.unref();
    }
    await new Promise<void>((ready) => this.watcher?.once('ready', ready));
    await this.scan(true);
  }
}
