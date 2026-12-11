import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { archiveChange, createChange, search, traceability, validateNative, workPacket } from '../integrations/index.ts';
import { ConflictError, Workspace, mergeSpecification, mergeText } from '../sync/index.ts';
import { editSpec, parseSpec } from '../spec/index.ts';
import type { SpecCommand } from '../spec/index.ts';
import { archiveRevisions, archiveRevisionsMatch } from '../spec/archive-plan.ts';

const filePath = z.string().min(1).max(1024);
const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const branch = z.string().min(1).max(1024);
const text = z.string().max(2_000_000);

function result(value: unknown, isError = false) {
  return { isError, content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

async function report(action: () => unknown | Promise<unknown>) {
  try {
    const value = await action();
    return result(value, typeof value === 'object' && value !== null && 'ok' in value && value.ok === false);
  } catch (error) {
    const failure = error as Error & { statusCode?: number; current?: unknown; context?: unknown };
    return result({ message: failure.message, status: failure.statusCode, current: failure.current, context: failure.context }, true);
  }
}

export function createMcpServer(root: string, workspace: Workspace) {
  const server = new McpServer({ name: 'openspec-studio', version: '0.1.0' });
  server.registerTool('discover', {
    description: 'List native files and the branch, Git HEAD, and worktree required for revision-aware writes.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, () => report(async () => ({
    context: await workspace.context(),
    files: workspace.list().map(({ source: _, lastValid: _last, ...meta }) => meta),
  })));
  server.registerTool('search', {
    description: 'Search native OpenSpec files and return matching lines.',
    inputSchema: { query: z.string().min(1).max(400) }, annotations: { readOnlyHint: true },
  }, ({ query }) => report(() => search(workspace.list(), query)));
  server.registerTool('read', {
    description: 'Read native source, file revision and recoverable projection, plus parsed spec requirements.',
    inputSchema: { path: filePath }, annotations: { readOnlyHint: true },
  }, ({ path }) => report(async () => {
    const file = await workspace.read(path);
    if (!file) throw new Error('OpenSpec file is missing.');
    return { ...file, document: path.endsWith('/spec.md') ? parseSpec(file.source, path) : undefined };
  }));
  server.registerTool('create_change', {
    description: 'Create a change directory with the native OpenSpec CLI.',
    inputSchema: { name: z.string().min(1).max(120), branch, schema: z.string().max(120).optional() },
  }, ({ name, branch, schema }) => report(() => workspace.runExclusive(() => createChange(root, name, schema), branch)));
  server.registerTool('write_files', {
    description: 'Write native Markdown or YAML in a revision-checked transaction. A null revision creates a new file.',
    inputSchema: { branch, files: z.array(z.object({ path: filePath, revision: revision.nullable(), source: text })).min(1).max(50) },
  }, ({ branch, files }) => report(() => workspace.write(files, branch)));
  server.registerTool('edit_requirement', {
    description: 'Apply one source-aware requirement edit using the ID from the current parsed document.',
    inputSchema: {
      path: filePath, branch, revision,
      command: z.discriminatedUnion('type', [
        z.object({ type: z.literal('rename-requirement'), id: z.string(), name: z.string().min(1).max(250) }),
        z.object({ type: z.literal('set-requirement-body'), id: z.string(), text }),
        z.object({ type: z.literal('set-scenario-body'), id: z.string(), scenarioId: z.string(), text }),
      ]),
    },
  }, (input) => report(async () => {
    const file = await workspace.read(input.path);
    if (!file || file.revision !== input.revision) {
      throw Object.assign(new Error('The file revision changed before the edit.'), { statusCode: 409, current: file });
    }
    const document = parseSpec(file.source, file.path);
    return workspace.write([{ path: file.path, revision: file.revision, source: editSpec(document, input.command as SpecCommand) }], input.branch);
  }));
  server.registerTool('validate', {
    description: 'Run pinned native OpenSpec validation. Use strict mode to include warnings as failures.',
    inputSchema: { path: filePath.optional(), strict: z.boolean().optional() }, annotations: { readOnlyHint: true },
  }, ({ path, strict }) => report(() => workspace.runExclusive(() => validateNative(root, path, strict))));
  server.registerTool('merge', {
    description: 'Compute a three-way merge. Review overlaps and submit resolved source with the latest file revision.',
    inputSchema: { path: filePath.optional(), base: text, ours: text, theirs: text }, annotations: { readOnlyHint: true },
  }, ({ path, base, ours, theirs }) => report(() => path
    ? mergeSpecification(path, base, ours, theirs) : mergeText(base, ours, theirs)));
  server.registerTool('archive_plan', {
    description: 'Read the exact current branch and archive input revisions before approving an archive.',
    inputSchema: { name: z.string().min(1).max(120), branch }, annotations: { readOnlyHint: true },
  }, ({ name, branch }) => report(() => workspace.runExclusive(async (context, locked) => ({
    branch: context.branch, revisions: archiveRevisions(name, await locked.list()),
  }), branch)));
  server.registerTool('archive', {
    description: 'Archive a reviewed change and apply its deltas through native OpenSpec.',
    inputSchema: {
      name: z.string().min(1).max(120), branch,
      revisions: z.array(z.object({ path: filePath, revision })).min(1).max(5000),
    },
    annotations: { destructiveHint: true },
  }, ({ name, branch, revisions }) => report(() => workspace.runExclusive(async (context, locked) => {
    if (!archiveRevisionsMatch(name, await locked.list(), revisions)) {
      throw new ConflictError('The archive inputs changed. Review the latest change before archiving.', undefined, context);
    }
    return archiveChange(root, name);
  }, branch)));
  server.registerTool('traceability', {
    description: 'Extract native Markdown links and code or test file references from specifications and tasks.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, () => report(() => traceability(workspace.list())));
  server.registerTool('work_packet', {
    description: 'Capture immutable content-addressed specifications and the current Git HEAD for an agent handoff.',
    inputSchema: { paths: z.array(filePath).min(1).max(50), branch }, annotations: { readOnlyHint: true },
  }, ({ paths, branch }) => report(() => workspace.runExclusive(async (context, locked) => {
    const files = await locked.list();
    const indexed = new Map(files.map(file => [file.path, file]));
    return workPacket(context, [...new Set(paths)].map(path => {
      const file = indexed.get(path);
      if (!file?.valid) throw new Error(`A valid OpenSpec file could not be read: ${path}`);
      return file;
    }));
  }, branch)));
  return server;
}

async function serve() {
  if (!process.argv[2]) throw new Error('Pass the absolute worktree path to the Studio MCP server.');
  const root = await realpath(process.argv[2]);
  const workspace = await Workspace.open(root);
  const server = createMcpServer(root, workspace);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    process.stdin.pause();
    try { await server.close(); } finally { await workspace.close(); }
  };
  server.server.onclose = () => void close();
  process.stdin.once('end', () => void close());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void close());
  await server.connect(new StdioServerTransport());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serve().catch(error => { console.error(error.message); process.exitCode = 1; });
}
