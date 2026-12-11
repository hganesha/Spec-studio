import { access, realpath } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { z, ZodError } from 'zod';
import { ConflictError, Workspace, mergeSpecification, mergeText } from '../../packages/sync/index.ts';
import type { Activity } from '../../packages/sync/index.ts';
import { archiveChange, createChange, deltaOverlaps, history, nativeSchemas, readEvidence, search, traceability, validateNative, workPacket } from '../../packages/integrations/index.ts';
import { makeDemo } from './demo.ts';
import { archiveRevisionsMatch } from '../../packages/spec/archive-plan.ts';

const source = z.string().max(2_000_000);
const path = z.string().min(1).max(1024);
const branch = z.string().min(1).max(1024);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const fileEdit = z.object({ path, source, revision: hash.nullable() });
const dist = fileURLToPath(new URL('../../dist/', import.meta.url));

function canUseOrigin(origin: string | undefined, host: string | undefined, site: string | undefined): boolean {
  if (site === 'cross-site') return false;
  if (!origin) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

function allowedHost(host: string | undefined): boolean {
  if (!host || /[\/\\@\s]/u.test(host)) return false;
  try {
    const { hostname } = new URL(`http://${host}`);
    const allowed = (process.env.STUDIO_ALLOWED_HOSTS ?? '').split(',').map(value => value.trim().toLowerCase());
    return ['localhost', '127.0.0.1', '[::1]', ...allowed].includes(hostname);
  } catch { return false; }
}

export async function createServer(root: string, options: { demo?: boolean; logger?: boolean } = {}) {
  const directory = await realpath(root);
  await access(resolve(directory, 'openspec'));
  const workspace = await Workspace.open(directory);
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 8 * 1024 * 1024 });
  await app.register(websocket, { options: { maxPayload: 1024 } });
  const activity: Activity[] = workspace.recentActivity();
  const clients = new Set<{ readyState: number; send(value: string): void; close(): void }>();

  const publish = (event: Activity) => {
    activity.unshift(event);
    if (activity.length > 100) activity.pop();
    const payload = JSON.stringify(event);
    for (const socket of clients) if (socket.readyState === 1) socket.send(payload);
  };
  workspace.on('activity', publish);

  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host;
    const site = request.headers['sec-fetch-site'];
    if (!allowedHost(host) || !canUseOrigin(request.headers.origin, host, typeof site === 'string' ? site : undefined)) {
      return reply.code(403).send({ message: 'Open this repository from the Studio origin.' });
    }
    reply.header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'same-origin')
      .header('X-Frame-Options', 'DENY')
      .header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((error, _request, reply) => {
    const failure = error as Error & { statusCode?: number; current?: unknown; context?: unknown };
    const code = error instanceof ZodError ? 400 : failure.statusCode ?? 400;
    if (code >= 500) app.log.error(error);
    void reply.code(code).send({ message: error instanceof ZodError
      ? error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      : failure.message, current: failure.current, context: failure.context });
  });

  app.get('/api/workspace', async () => {
    const context = await workspace.context();
    const files = workspace.list();
    return {
      name: basename(directory), ...context, demo: options.demo === true, cliVersion: '2.3.0',
      files: files.map(({ source: _source, lastValid: _lastValid, ...file }) => file),
      overlaps: deltaOverlaps(files),
      activity,
    };
  });
  app.get('/api/file', async (request, reply) => {
    const query = z.object({ path }).parse(request.query);
    const file = await workspace.read(query.path);
    return file ?? reply.code(404).send({ message: 'This file no longer exists in the worktree.' });
  });
  app.post('/api/save', async (request) => {
    const edit = fileEdit.extend({ branch }).parse(request.body);
    const [saved] = await workspace.write([edit], edit.branch);
    return saved;
  });
  app.post('/api/transaction', async (request) => {
    const transaction = z.object({ branch, edits: z.array(fileEdit).min(1).max(50) }).parse(request.body);
    return { files: await workspace.write(transaction.edits, transaction.branch) };
  });
  app.post('/api/merge', async (request) => {
    const merge = z.object({ path: path.optional(), base: source, ours: source, theirs: source }).parse(request.body);
    return merge.path ? mergeSpecification(merge.path, merge.base, merge.ours, merge.theirs)
      : mergeText(merge.base, merge.ours, merge.theirs);
  });
  app.get('/api/history', () => history(directory));
  app.get('/api/traceability', () => ({ links: traceability(workspace.list()) }));
  app.get('/api/evidence', async (request) => {
    const query = z.object({ path }).parse(request.query);
    return readEvidence(directory, query.path);
  });
  app.get('/api/search', async (request) => {
    const { q } = z.object({ q: z.string().max(400) }).parse(request.query);
    return { results: search(workspace.list(), q) };
  });
  app.get('/api/schemas', () => nativeSchemas(directory));
  app.post('/api/validate', async (request) => {
    const query = z.object({ path: path.optional(), strict: z.boolean().optional() }).parse(request.body ?? {});
    return workspace.runExclusive(() => validateNative(directory, query.path, query.strict));
  });
  app.post('/api/change', async (request) => {
    const change = z.object({ name: z.string().max(120), branch, schema: z.string().optional() }).parse(request.body);
    return workspace.runExclusive(() => createChange(directory, change.name, change.schema), change.branch);
  });
  app.post('/api/archive', async (request) => {
    const change = z.object({ change: z.string().max(120), branch, revisions: z.array(z.object({ path, revision: hash })).min(1).max(5000) }).parse(request.body);
    return workspace.runExclusive(async (context, locked) => {
      if (!archiveRevisionsMatch(change.change, await locked.list(), change.revisions)) {
        throw new ConflictError('The archive inputs changed. Review the latest change before archiving.', undefined, context);
      }
      return archiveChange(directory, change.change);
    }, change.branch);
  });
  app.post('/api/work-packet', async (request) => {
    const { paths, branch: expected } = z.object({ branch, paths: z.array(path).min(1).max(50) }).parse(request.body);
    return workspace.runExclusive(async (context, locked) => {
      const files = await locked.list();
      const indexed = new Map(files.map(file => [file.path, file]));
      return workPacket(context, [...new Set(paths)].map(requested => {
        const file = indexed.get(requested);
        if (!file?.valid) throw new Error(`A valid OpenSpec file could not be read: ${requested}`);
        return file;
      }));
    }, expected);
  });
  app.get('/api/events', { websocket: true }, (socket) => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
  });

  const built = await access(resolve(dist, 'index.html')).then(() => true, () => false);
  if (built) await app.register(fastifyStatic, { root: dist, index: ['index.html'] });
  app.addHook('preClose', async () => {
    for (const socket of clients) socket.close();
  });
  app.addHook('onClose', () => workspace.close());
  return app;
}

async function main() {
  const args = process.argv.slice(2);
  const demo = args.includes('--demo');
  const input = args.find(arg => !arg.startsWith('--'));
  if (!demo && !input) throw new Error('Usage: npm start -- /path/to/repository or npm run dev to open the sample.');
  const root = demo ? await makeDemo() : resolve(input!);
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.STUDIO_HOST ?? '127.0.0.1';
  const app = await createServer(root, { demo });
  const address = await app.listen({ port, host });
  console.log(`OpenSpec Studio listening at ${address}\nWorktree: ${root}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
