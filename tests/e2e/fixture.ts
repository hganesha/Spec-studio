import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test as base } from '@playwright/test';

const run = promisify(execFile);
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const serverFile = join(projectRoot, 'apps/server/server.ts');
const nativeCli = join(projectRoot, 'node_modules/@fission-ai/openspec/bin/openspec.js');

export const sessionPath = 'openspec/specs/identity/session-management/spec.md';
export const taskPath = 'openspec/changes/add-session-revocation/tasks.md';
export const schemaPath = 'openspec/schemas/release-gated/schema.yaml';

type Studio = {
  url: string;
  read(path: string): Promise<string>;
  write(path: string, source: string): Promise<void>;
  git(...args: string[]): Promise<string>;
  cli(...args: string[]): Promise<unknown>;
};

export const test = base.extend<{ studio: Studio }>({
  studio: async ({}, use) => {
    await access(join(projectRoot, 'dist/index.html')).catch(() => {
      throw new Error('Build Studio with npm run build before running browser tests.');
    });
    const child = spawn(process.execPath, ['--experimental-strip-types', serverFile, '--demo'], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: '0', STUDIO_HOST: '127.0.0.1', OPENSPEC_TELEMETRY: '0' },
    });
    const closed = once(child, 'close');
    let root: string | undefined;
    try {
      const ready = new Promise<{ url: string; root: string }>((resolve, reject) => {
        let output = '';
        let errors = '';
        const timeout = setTimeout(() => reject(new Error('Studio did not start within 10 seconds.\n' + errors)), 10_000);
        child.stdout.on('data', (data: Buffer) => {
          output += data.toString();
          const match = /OpenSpec Studio listening at (https?:\/\/\S+)\r?\nWorktree: ([^\n]+)\r?\n/.exec(output);
          if (match) {
            clearTimeout(timeout);
            resolve({ url: match[1], root: match[2].trimEnd() });
          }
        });
        child.stderr.on('data', (data: Buffer) => { errors += data.toString(); });
        child.once('error', (error) => { clearTimeout(timeout); reject(error); });
        child.once('exit', () => {
          clearTimeout(timeout);
          reject(new Error('Studio exited before becoming ready.\n' + errors));
        });
      });
      const session = await ready;
      root = session.root;
      const native = (file: string, args: string[]) => run(file, args, {
        cwd: session.root, env: { ...process.env, OPENSPEC_TELEMETRY: '0' },
      });
      await use({
        url: session.url,
        read: (path) => readFile(join(session.root, path), 'utf8'),
        write: (path, source) => writeFile(join(session.root, path), source, 'utf8'),
        git: async (...args) => (await native('git', args)).stdout.trim(),
        cli: async (...args) => JSON.parse((await native(process.execPath, [nativeCli, ...args, '--json'])).stdout) as unknown,
      });
    } finally {
      child.kill('SIGTERM');
      const forceClose = setTimeout(() => child.kill('SIGKILL'), 3000);
      await closed.catch(() => undefined);
      clearTimeout(forceClose);
      if (root) await rm(dirname(root), { recursive: true, force: true });
    }
  },
});
