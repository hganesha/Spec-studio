import { readFile, readdir, copyFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('dist-sdk/', root);
const { version, dependencies, engines } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const publicModules = {
  '.': 'packages/sdk/index',
  './spec': 'packages/spec/index',
  './spec/browser': 'packages/spec/browser',
  './parser': 'packages/spec/parse',
  './ir': 'packages/spec/types',
  './compiler': 'packages/spec/edit',
  './commands': 'packages/spec/edit',
  './diff': 'packages/spec/diff',
  './merge': 'packages/sync/merge',
  './schema': 'packages/schema/index',
  './sync': 'packages/sync/index',
  './git': 'packages/integrations/index',
  './validation': 'packages/integrations/index',
  './traceability': 'packages/integrations/index',
  './mcp': 'packages/mcp/server',
  './ui': 'packages/sdk/ui',
  './ui/style.css': 'apps/web/src/style.css',
};
const exports = Object.fromEntries(Object.entries(publicModules).map(([key, entry]) => [key,
  entry.endsWith('.css') ? `./${entry}` : { types: `./${entry}.d.ts`, import: `./${entry}.js` },
]));
const { react, 'react-dom': reactDOM, '@fastify/static': _static, '@fastify/websocket': _websocket, fastify: _fastify, ...runtime } = dependencies;
const manifest = {
  name: '@openspec-studio/sdk', version, type: 'module', engines,
  description: 'Source-preserving OpenSpec editing, synchronization, and visual components',
  exports, dependencies: runtime, peerDependencies: { react, 'react-dom': reactDOM },
};
await writeFile(new URL('package.json', output), JSON.stringify(manifest, null, 2) + '\n');
await copyFile(new URL('docs/sdk.md', root), new URL('README.md', output));
const cssRoot = 'apps/web/src/';
for (const name of await readdir(new URL(cssRoot, root))) {
  if (name.endsWith('.css')) await copyFile(new URL(cssRoot + name, root), new URL(cssRoot + name, output));
}
