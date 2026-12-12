import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../apps/server/server.ts';
import { makeDemo } from '../apps/server/demo.ts';
import { history, validateNative, workPacket } from '../packages/integrations/index.ts';
import { createMcpServer } from '../packages/mcp/server.ts';
import { Workspace } from '../packages/sync/index.ts';
import { archiveRevisions } from '../packages/spec/archive-plan.ts';

const exec = promisify(execFile);
const target = 'openspec/specs/identity/session-management/spec.md';
let root: string;
let app: Awaited<ReturnType<typeof createServer>> | undefined;

beforeEach(async () => { root = await makeDemo(); });
afterEach(async () => {
  await app?.close();
  app = undefined;
  if (root) await rm(dirname(root), { recursive: true, force: true });
});

describe('Studio repository service', () => {
  it('broadcasts an external change and rejects a stale HTTP save', async () => {
    app = await createServer(root);
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const uri = new URL('/api/events', address);
    uri.protocol = 'ws:';
    const socket = new WebSocket(uri);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    try {
      const initial = (await app.inject({ url: '/api/file?path=' + encodeURIComponent(target) })).json();
      const activity = new Promise<{ path: string }>((resolve) => socket.addEventListener('message', message => {
        const event = JSON.parse(String(message.data));
        if (event.path === target) resolve(event);
      }));
      const external = initial.source + '\n<!-- external agent edit -->\n';
      await writeFile(join(root, target), external);
      expect(await activity).toMatchObject({ path: target });
      const rejected = await app.inject({
        method: 'POST', url: '/api/save',
        payload: { path: target, source: initial.source + '\n<!-- studio -->\n', revision: initial.revision, branch: 'main' },
      });
      expect(rejected.statusCode).toBe(409);
      expect(await readFile(join(root, target), 'utf8')).toBe(external);
    } finally { socket.close(); }
  }, 12_000);

  it('persists a valid file revision and preserves an invalid external source and prior projection', async () => {
    app = await createServer(root);
    const workflow = 'openspec/schemas/release-gated/schema.yaml';
    const get = () => app!.inject({ url: '/api/file?path=' + encodeURIComponent(workflow) });
    const file = (await get()).json();
    const saved = await app.inject({
      method: 'POST', url: '/api/save',
      payload: { path: workflow, source: file.source + '\n# Reviewed in Studio\n', revision: file.revision, branch: 'main' },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const latest = saved.json();
    expect(latest.revision).not.toBe(file.revision);
    const invalid = 'name: [invalid';
    await writeFile(join(root, workflow), invalid);
    expect((await get()).json()).toMatchObject({
      valid: false, source: invalid, lastValid: { source: latest.source, revision: latest.revision },
    });
    expect(await readFile(join(root, workflow), 'utf8')).toBe(invalid);
  });

  it('keeps packets immutable and detects a branch switch before a save', async () => {
    app = await createServer(root);
    const packetResponse = await app.inject({ method: 'POST', url: '/api/work-packet', payload: { branch: 'main', paths: [target] } });
    expect(packetResponse.statusCode, packetResponse.body).toBe(200);
    const reference = packetResponse.json();
    expect(reference.id).toMatch(/^sha256:[a-f0-9]{64}$/);
    const [file] = reference.files;
    expect(workPacket({ branch: 'main', head: null }, [file]).id).toBe(reference.id);
    await exec('git', ['checkout', '-b', 'another-branch'], { cwd: root });
    const rejected = await app.inject({ method: 'POST', url: '/api/save',
      payload: { branch: 'main', path: target, source: file.source + '\n<!-- main draft -->\n', revision: file.revision } });
    expect(rejected.statusCode).toBe(409);
    expect(await readFile(join(root, target), 'utf8')).toBe(file.source);
    expect((await history(root)).commits.length).toBeGreaterThan(0);
  });

  it('lists MCP tools and applies a revision-aware semantic edit', async () => {
    const workspace = await Workspace.open(root, { watch: false });
    const server = createMcpServer(root, workspace);
    const client = new Client({ name: 'studio-integration-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      const items = response.content as { text: string }[];
      return { failed: response.isError, value: JSON.parse(items[0].text) };
    };
    try {
      expect((await client.listTools()).tools.map(tool => tool.name)).toContain('edit_requirement');
      const { value: file } = await call('read', { path: target });
      const original = file.document.requirements[0];
      const edit = {
        path: target, branch: 'main', revision: file.revision,
        command: { type: 'rename-requirement', id: original.id, name: original.name + ' contract' },
      };
      expect(await call('edit_requirement', edit)).toMatchObject({ failed: false });
      expect(await call('edit_requirement', edit)).toMatchObject({ failed: true, value: { status: 409 } });
    } finally {
      await client.close();
      await server.close();
      await workspace.close();
    }
  });

  it('reuses native validation and archives a complete custom-workflow change', async () => {
    const checked = await validateNative(root, undefined, true);
    expect(checked.ok, checked.output).toBe(true);
    expect(checked.data).toMatchObject({ items: expect.any(Array) });
    app = await createServer(root);
    const change = 'billing-webhook-retry';
    const review = async () => archiveRevisions(change, (await app!.inject({ url: '/api/workspace' })).json().files);
    const archive = (revisions: Awaited<ReturnType<typeof review>>) => app!.inject({
      method: 'POST', url: '/api/archive', payload: { change, branch: 'main', revisions },
    });
    const oldRevisions = await review();
    const tasksPath = join(root, 'openspec/changes/billing-webhook-retry/tasks.md');
    const tasks = await readFile(tasksPath, 'utf8');
    await writeFile(tasksPath, tasks + '\n<!-- External review -->\n');
    expect((await archive(oldRevisions)).statusCode).toBe(409);
    const result = (await archive(await review())).json();
    expect(result.ok, result.output).toBe(true);
    expect((await history(root)).archived.some(change => change.id.endsWith('billing-webhook-retry'))).toBe(true);
    expect((await validateNative(root, undefined, true)).ok).toBe(true);
  }, 15_000);

  it('rejects cross-site calls and paths beyond the native workspace', async () => {
    app = await createServer(root);
    const headers = { origin: 'https://another.example', 'sec-fetch-site': 'cross-site' };
    expect((await app.inject({ url: '/api/workspace', headers })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/workspace/folders', headers })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/workspace/open', headers, payload: { folder: root } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/workspace', headers: { host: 'untrusted.example' } })).statusCode).toBe(403);
    const unsafe = await app.inject({ url: '/api/file?path=' + encodeURIComponent('openspec/../../.git/config') });
    expect(unsafe.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('reserves folder browsing and opening for the loopback origin', async () => {
    vi.stubEnv('STUDIO_ALLOWED_HOSTS', 'studio.example');
    try {
      app = await createServer(root);
      const headers = { host: 'studio.example', origin: 'https://studio.example' };
      expect((await app.inject({ url: '/api/workspace', headers })).statusCode).toBe(200);
      expect((await app.inject({ url: '/api/workspaces', headers })).statusCode).toBe(403);
      expect((await app.inject({ url: '/api/workspace/folders', headers })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/workspace/open', headers, payload: { folder: root } })).statusCode).toBe(403);
    } finally { vi.unstubAllEnvs(); }
  });
});
