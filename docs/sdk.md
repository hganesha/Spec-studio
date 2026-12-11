# OpenSpec Studio SDK

```sh
npm run build:sdk
npm pack ./dist-sdk
```

Install the resulting tarball in a Node 24 project. An editor client can import the browser projection from `@openspec-studio/sdk/spec/browser` and the React components from `@openspec-studio/sdk/ui`.

```ts
import { Workspace } from '@openspec-studio/sdk/sync';
import { editSpec, parseSpec } from '@openspec-studio/sdk/spec';

const workspace = await Workspace.open('/code/platform');
try {
  const path = 'openspec/specs/identity/session-management/spec.md';
  const file = await workspace.read(path);
  if (!file?.valid) throw new Error('Repair the source before applying a semantic edit.');
  const document = parseSpec(file.source, path);
  const [requirement] = document.requirements;
  if (!requirement) throw new Error('No requirement was found.');
  const { branch } = await workspace.context();
  const source = editSpec(document, {
    type: 'rename-requirement', id: requirement.id, name: 'Authenticated sessions',
  });
  await workspace.write([{ path, revision: file.revision, source }], branch);
} finally {
  await workspace.close();
}
```

| Export | Contract |
| --- | --- |
| `/spec`, `/parser`, `/ir` | Parse native Markdown with original source, UTF-16 spans, notes, identity and SHA-256 revision. |
| `/compiler`, `/commands` | Apply bounded source patches and typed commands against a single document revision. |
| `/diff`, `/merge` | Compare projected behavior and merge independent source hunks. Overlapping edits produce unresolved conflicts. |
| `/schema` | Parse a native workflow DAG, compute artifact states, and edit YAML through source spans. |
| `/sync` | Watch a worktree, inspect the last valid projection, transact with revision checks, and subscribe to activity. |
| `/git`, `/validation`, `/traceability` | Read Git history and explicit trace links, validate through native OpenSpec, and create immutable work packets. |
| `/mcp` | Create a typed MCP service for a workspace. |
| `/ui` | Embed the editor and capability or workflow canvases with a controlled file, source and navigation contract. |

The structured editor's cross-file effective preview currently reads the Studio HTTP API. To embed that view, serve the documented file endpoint at the same origin. Import `@openspec-studio/sdk/ui/style.css` when embedding the components.
