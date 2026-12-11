# Implementation contracts

Pin the native CLI to the published OpenSpec 2.3.0. Use it for native lifecycle operations and validation. The root upstream package has a restricted exports map. Studio's source projection is independent from private upstream internals.

## Dependencies

Discovery governs compatibility and fixtures. The parser, source patches, delta application and semantic editing feed the synchronizer. The synchronizer owns repository reads, revisions, events and transactions. The HTTP and MCP adapters share operations. The app shell composes editors, workflow and capability views. Integration tests verify against isolated real Git repositories and the CLI.

## SDK boundaries

`packages/spec/index.ts` exports `parseSpec(source: string, path: string): SpecDocument`, `patchSource(source: string, patches: Patch[]): string`, `editSpec(document: SpecDocument, command: SpecCommand): string`, `applyDelta(base: SpecDocument | null, delta: SpecDocument): EffectiveSpec`, and `semanticDiff(before: SpecDocument, after: SpecDocument): DiffItem[]`. Spans are UTF-16 half-open offsets. Hashes are SHA-256 of UTF-8 source. Documents retain the source and expose path, revision, title, purpose, requirements, diagnostics and renames. Requirements expose id, name, operation, span, nameSpan, bodySpan, text, and scenarios. Diagnostics have severity, message and optional line. Minimum commands are rename/body/scenario body by stable-in-revision requirement ID, with typed forms defined by the package.

`packages/sync/index.ts` exports `Workspace` with `Workspace.open(root, options?)`, `list()`, `read(path)`, `write(edits, branch?)`, `context()`, `on('activity', callback)` and `close()`. Read and list snapshots include path, source, revision and optional lastValid. Edits are {path, source, revision} with null for creation. Conflicts carry current state. Context includes branch, head and worktree. Managed paths are native Markdown and YAML below openspec. Recovery storage lives outside tracked source. `mergeText(base, ours, theirs)` returns {source, conflicts}. Library calls are repository scoped.

`packages/integrations/index.ts` exports CLI and Git operations with root as first argument, and pure schema and traceability helpers. MCP uses the same Workspace and SDK. Agent packets carry immutable Git HEAD or content address.
 
## Transport and UI

Server endpoints are GET /api/workspace, GET /api/file?path=, POST /api/save, POST /api/merge, GET /api/history, POST /api/validate and WS /api/events. Workspace response is {name, branch, head, files, activity}; file metadata is {path, revision, valid, diagnostics?}. File response is {path, source, revision, lastValid?}. Save request is {path, source, revision, branch}. Errors return {message, current?} including HTTP 409 for revision or branch conflicts. Merge request is {base, ours, theirs}. History returns {commits, archived}. Operations use browser-safe types in apps/web/src/contracts.ts.

`apps/web/src/App.tsx` owns navigation, refresh, selected file, draft and save. `Editor.tsx` handles structured/source/mutation views and accepts {file, source, onChange, mode, onOpen, files}. `Graph.tsx` exports WorkflowView with the same props and CapabilityCanvas with {files, onOpen}. `style.css` owns shell and shared design tokens. Editor and graph may provide their own scoped CSS.
