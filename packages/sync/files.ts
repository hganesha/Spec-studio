import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, writeFileSync,
  renameSync, unlinkSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { ConflictError, WorkspaceError } from './types.ts';

export function revision(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function hasCode(error: unknown, code: string): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === code;
}

export function managedPath(path: string): boolean {
  return path.startsWith('openspec/') &&
    !path.includes('\\') && !path.includes('\0') &&
    path.split('/').every((part) => part && part !== '.' && part !== '..' && part !== '.git') &&
    /\.(md|yaml|yml)$/i.test(path);
}

export function absolutePath(root: string, path: string): string {
  if (!managedPath(path)) throw new WorkspaceError('Expected a Markdown or YAML path under openspec/', 400);
  const target = join(root, path);
  assertSafePath(root, path);
  return target;
}

export function assertSafePath(root: string, relative: string): void {
  const parts = relative.split('/');
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    try {
      const info = lstatSync(current);
      const appropriate = index === parts.length - 1 ? info.isFile() : info.isDirectory();
      if (info.isSymbolicLink() || !appropriate) {
        throw new WorkspaceError(`Unsafe workspace path: ${relative}`, 400);
      }
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return;
      throw error;
    }
  }
}

export interface DiskFile {
  bytes: Buffer;
  revision: string;
  mode: number;
  inode: string;
  stamp: string;
}

function diskStamp(info: BigIntStats): string {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

export function verifyDiskFile(target: string, expected: DiskFile): void {
  const info = lstatSync(target, { bigint: true, throwIfNoEntry: false });
  if (!info?.isFile() || diskStamp(info) !== expected.stamp) {
    throw new ConflictError('The source changed while Studio was preparing an atomic replacement');
  }
}

export function readDiskFile(target: string): DiskFile | null {
  let descriptor: number;
  try {
    descriptor = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw error;
  }
  try {
    const info = fstatSync(descriptor, { bigint: true });
    if (!info.isFile()) throw new WorkspaceError('Only regular workspace files are supported', 400);
    const bytes = readFileSync(descriptor);
    const stamp = diskStamp(info);
    if (diskStamp(fstatSync(descriptor, { bigint: true })) !== stamp) {
      throw new ConflictError('The source changed during a read. Retry after the native write completes.');
    }
    return { bytes, revision: revision(bytes), mode: Number(info.mode & 0o777n), inode: `${info.dev}:${info.ino}`, stamp };
  } finally {
    closeSync(descriptor);
  }
}

export function fsyncDirectory(directory: string): void {
  const descriptor = openSync(directory, constants.O_RDONLY);
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

export function stageFile(target: string, bytes: string | Buffer, mode = 0o600): string {
  const temporary = join(dirname(target), `.openspec-studio-${randomUUID()}.tmp`);
  writeStage(temporary, bytes, mode);
  return temporary;
}

export function writeStage(temporary: string, bytes: string | Buffer, mode: number): void {
  const descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode);
  try {
    fchmodSync(descriptor, mode);
    writeFileSync(descriptor, bytes);
    fsyncSync(descriptor);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

export function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }
}

export function writeState(target: string, bytes: string): void {
  const temporary = stageFile(target, bytes);
  try {
    renameSync(temporary, target);
    fsyncDirectory(dirname(target));
  } finally {
    removeFile(temporary);
  }
}
