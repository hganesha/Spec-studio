import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  absolutePath, fsyncDirectory, hasCode, readDiskFile, removeFile, revision, stageFile, verifyDiskFile, writeStage, writeState,
  type DiskFile,
} from './files.ts';
import { ConflictError, type WorkspaceContext } from './types.ts';

type Baseline = { bytes: string; revision: string; mode: number };

export interface PlannedWrite {
  path: string;
  source: string;
  current: DiskFile | null;
}

interface JournalEntry {
  path: string;
  before: Baseline | null;
  after: string;
  stagedInode?: string;
}

interface Journal {
  version: 1;
  id: string;
  context: WorkspaceContext;
  entries: JournalEntry[];
  phase: 'prepared' | 'committed';
}

export function contextsEqual(left: WorkspaceContext, right: WorkspaceContext): boolean {
  return left.branch === right.branch && left.head === right.head && left.worktree === right.worktree;
}

function temporaryPath(target: string, journal: Journal, index: number): string {
  return join(dirname(target), `.openspec-studio-${journal.id}-${index}.tmp`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (hasCode(error, 'ESRCH')) return false;
    throw error;
  }
}

/** Studio clients cooperate through a per-worktree lease; native tools can remain independent. */
export function takeLease(directory: string): () => void {
  const path = join(directory, 'writer.lock');
  const reclaim = join(directory, 'writer-reclaim');
  const claim = JSON.stringify({ pid: process.pid, token: randomUUID() });
  const temporary = stageFile(path, claim);
  try {
    try {
      linkSync(temporary, path);
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
      let existing: string | undefined;
      try {
        existing = readFileSync(path, 'utf8');
      } catch (readError) {
        if (!hasCode(readError, 'ENOENT')) throw readError;
      }
      if (existing) {
        const owner: unknown = JSON.parse(existing);
        if (!owner || typeof owner !== 'object' || !('pid' in owner) || typeof owner.pid !== 'number' ||
            !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || isAlive(owner.pid)) {
          throw new ConflictError('Another Studio process is writing to this worktree');
        }
        try {
          mkdirSync(reclaim, { mode: 0o700 });
        } catch (reclaimError) {
          if (hasCode(reclaimError, 'EEXIST')) throw new ConflictError('A Studio writer lease is being recovered');
          throw reclaimError;
        }
        try {
          if (readFileSync(path, 'utf8') === existing) removeFile(path);
        } finally {
          rmdirSync(reclaim);
        }
      }
      try {
        linkSync(temporary, path);
      } catch (retryError) {
        if (hasCode(retryError, 'EEXIST')) throw new ConflictError('Another Studio process is writing to this worktree');
        throw retryError;
      }
    }
    fsyncDirectory(directory);
  } finally {
    removeFile(temporary);
  }
  return () => {
    if (readFileSync(path, 'utf8') === claim) {
      removeFile(path);
      fsyncDirectory(directory);
    }
  };
}

export class Transactions {
  private readonly path: string;
  private readonly root: string;

  constructor(root: string, directory: string) {
    this.root = root;
    this.path = join(directory, 'transaction.json');
  }

  private store(journal: Journal): void {
    writeState(this.path, JSON.stringify(journal));
  }

  private clear(journal: Journal): void {
    for (const [index, entry] of journal.entries.entries()) {
      const target = absolutePath(this.root, entry.path);
      const temporary = temporaryPath(target, journal, index);
      const staged = readDiskFile(temporary);
      if (staged && staged.revision === entry.after) {
        removeFile(temporary);
        fsyncDirectory(dirname(target));
      }
    }
    removeFile(this.path);
    fsyncDirectory(dirname(this.path));
  }

  /** Roll back only bytes and inodes attributable to an interrupted Studio transaction. */
  recover(context: WorkspaceContext): string | null {
    let journal: Journal;
    try {
      journal = JSON.parse(readFileSync(this.path, 'utf8')) as Journal;
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null;
      throw error;
    }
    if (journal.version !== 1 || !/^[a-f\d-]{36}$/i.test(journal.id)) {
      throw new ConflictError('The Studio transaction journal could not be verified');
    }
    if (journal.phase === 'committed') {
      this.clear(journal);
      return 'Finished cleanup for a committed transaction';
    }
    if (!contextsEqual(journal.context, context)) {
      throw new ConflictError('Interrupted transaction belongs to a different Git revision', undefined, context);
    }
    const conflicts: string[] = [];
    for (let index = journal.entries.length - 1; index >= 0; index--) {
      const entry = journal.entries[index];
      const target = absolutePath(this.root, entry.path);
      const current = readDiskFile(target);
      if ((current?.revision ?? null) === (entry.before?.revision ?? null)) continue;
      if (!current || current.revision !== entry.after || current.inode !== entry.stagedInode) {
        const staged = readDiskFile(temporaryPath(target, journal, index));
        if (!entry.stagedInode || (staged?.inode === entry.stagedInode && current?.inode !== entry.stagedInode)) continue;
        conflicts.push(entry.path);
        continue;
      }
      if (entry.before) {
        const before = Buffer.from(entry.before.bytes, 'base64');
        if (revision(before) !== entry.before.revision) {
          conflicts.push(entry.path);
          continue;
        }
        const temporary = stageFile(target, before, entry.before.mode);
        try {
          const latest = readDiskFile(target);
          if (latest?.revision !== entry.after || latest.inode !== entry.stagedInode) {
            conflicts.push(entry.path);
            continue;
          }
          verifyDiskFile(target, latest);
          renameSync(temporary, target);
          fsyncDirectory(dirname(target));
        } finally {
          removeFile(temporary);
        }
      } else {
        verifyDiskFile(target, current);
        removeFile(target);
        fsyncDirectory(dirname(target));
      }
    }
    if (conflicts.length) {
      throw new ConflictError(`Interrupted transaction needs review: ${conflicts.join(', ')}`, undefined, context);
    }
    this.clear(journal);
    return 'Rolled back an interrupted Studio transaction';
  }

  async write(
    edits: PlannedWrite[],
    context: WorkspaceContext,
    checkContext: () => Promise<WorkspaceContext>,
  ): Promise<void> {
    if (!edits.length) return;
    const journal: Journal = {
      version: 1,
      id: randomUUID(),
      context,
      phase: 'prepared',
      entries: edits.map(({ path, source, current }) => ({
        path,
        before: current && { bytes: current.bytes.toString('base64'), revision: current.revision, mode: current.mode },
        after: revision(source),
      })),
    };
    this.store(journal);
    for (const [index, entry] of journal.entries.entries()) {
      const target = absolutePath(this.root, entry.path);
      mkdirSync(dirname(target), { recursive: true });
      const temporary = temporaryPath(target, journal, index);
      writeStage(temporary, edits[index].source, entry.before?.mode ?? (0o666 & ~process.umask()));
      entry.stagedInode = readDiskFile(temporary)?.inode;
      fsyncDirectory(dirname(target));
    }
    this.store(journal);
    for (const [index, entry] of journal.entries.entries()) {
      await checkContext();
      const target = absolutePath(this.root, entry.path);
      const current = readDiskFile(target);
      if ((current?.revision ?? null) !== (entry.before?.revision ?? null)) {
        throw new ConflictError(`File changed during the transaction: ${entry.path}`);
      }
      const temporary = temporaryPath(target, journal, index);
      if (current) {
        verifyDiskFile(target, current);
        renameSync(temporary, target);
      } else {
        try {
          linkSync(temporary, target);
          removeFile(temporary);
        } catch (error) {
          if (hasCode(error, 'EEXIST')) throw new ConflictError(`File was created during the transaction: ${entry.path}`);
          throw error;
        }
      }
      fsyncDirectory(dirname(target));
    }
    await checkContext();
    for (const entry of journal.entries) {
      const current = readDiskFile(absolutePath(this.root, entry.path));
      if (current?.revision !== entry.after || current.inode !== entry.stagedInode) {
        throw new ConflictError(`File changed before transaction committed: ${entry.path}`);
      }
    }
    this.store({ ...journal, phase: 'committed' });
    this.clear(journal);
  }
}
