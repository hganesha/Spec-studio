# Architecture

Studio has a React client, a repository-scoped Fastify service, browser-safe Markdown and YAML projections, and a Node workspace SDK. HTTP and stdio MCP share the workspace engine and native CLI adapter. The macOS development app loads the same UI and runs the service on a dedicated loopback port.

## Source and identity

A snapshot binds a native relative path, source string, branch context, and the SHA-256 hash of the underlying file bytes. The Markdown projection retains the original source and half-open UTF-16 spans. Semantic commands compile into local string replacements and copies. Requirement IDs are valid within the document revision. Renaming a requirement changes its native identity. A delta preview applies native operations to a current capability in memory.

Workflow edits locate YAML syntax and source ranges, preserving unrelated comments, structure and quoting. Graph dependencies are derived from native `requires` lists. Native validation remains the authority for lifecycle compatibility.

## Synchronization

Watchers maintain an incremental projection and publish worktree events over WebSocket. A read refreshes the requested path from disk. Invalid external documents retain the prior valid in-memory projection while exposing their raw source and diagnostics. Browser drafts are keyed by worktree, branch and path. A conflict exposes the latest repository snapshot while the draft retains its original base.

Writes serialize through a worktree lease, check the branch and expected hash, stage transaction state and atomically replace each file. Recovery runs when a workspace opens. The journal lives in the worktree's Git metadata or external temporary storage. If external edits or a branch switch block safe rollback, recovery reports the journal for review. The Git worktree and native CLI do not share Studio's lease. Worktree context and source are rechecked near publication, and crash recovery preserves files that no longer match a recorded transaction revision. There is an unavoidable check-to-rename race against arbitrary writers using ordinary filesystem tools. Native archive uses the upstream process and its own lifecycle implementation.

## Service API

| Method and path | Purpose |
| --- | --- |
| GET `/api/workspace` | Context, file revisions, diagnostics and recent activity. |
| GET `/api/file?path=…` | Read native source. |
| POST `/api/save` | Save `{path, source, revision, branch}`. A null revision creates a file. |
| POST `/api/transaction` | Save `{branch, edits}` in one recoverable transaction. |
| POST `/api/merge` | Preview the merged source and conflicts from `{path?, base, ours, theirs}`. |
| POST `/api/validate` | Run native validation with optional `path` and `strict` properties. |
| POST `/api/change` | Create a native change using `{name, branch, schema?}`. |
| POST `/api/archive` | Ask OpenSpec to archive a reviewed change using `{change, branch, revisions}`. |
| POST `/api/work-packet` | Return an immutable snapshot from `{paths, branch}`. |
| GET `/api/history`, `/api/schemas`, `/api/traceability` | Inspect Git history, workflow discovery and source references. |
| GET `/api/search?q=…` | Search cached native source. |
| WS `/api/events` | Broadcast file, context and recovery activity. |

Studio runs as a single-user application and binds to loopback by default. The service is intended for trusted worktrees. Cloud preview access uses the environment's authenticated portal. YAML and Markdown editing are scoped to native OpenSpec files. External code and tests are referenced through trace links.

## Implementation scope

The desktop shell uses WKWebView. The web client uses React, React Flow, and a structured Markdown editor with source text areas. This implementation uses in-memory search and projection, and keeps recent activity per process. It indexes explicit trace references. The three-way merge combines independently added requirements at a shared insertion point and checks the result for native identity collisions. Conflicting edits open a manual resolution editor. Registered planning stores can be opened as their own workspace when using a native directory layout.
