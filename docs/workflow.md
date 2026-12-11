# Workflow and capability graphs

Open **Workflows** to edit a repository schema under `openspec/schemas/<name>/schema.yaml`. Select an artifact on the canvas for its output glob, template, description and instructions. An edge goes from the required artifact to the dependent artifact. Add edges with the handles or the prerequisite form and remove them in the selected artifact's prerequisite list. Apply changes stages a browser draft. Save persists it with the same path, content revision and worktree checks as the specification editor.

A workflow validates artifact references, apply references, version, path containment syntax and cycles. Use native `openspec schema validate <name>` to verify template files and full CLI compatibility. The workflow designer can open existing schema templates. Use Source mode for apply settings, aliased structures and YAML layouts that lack an unambiguous editable span. The designer preserves untouched source ranges and keeps most existing scalar delimiters and adjacent comments.

The capability canvas groups files by their directories below `openspec/specs`. Select a capability to open its baseline or one of its active change deltas. Related deltas are matched by their complete capability path, including every parent directory. Proposed capabilities with delta files and no baseline also appear on the canvas.

## SDK

`packages/schema/index.ts` runs in browsers or Node. Its entry points are `parseWorkflowSchema(source)`, `editWorkflowSchema(source, command)` and `artifactStates(schema, completed)`. Parse returns a schema, diagnostics and declaration-order build sequence. Edit returns native YAML. It throws when a command would introduce a structural error, an unknown reference or a cycle, or when its target requires a source edit. Use the synchronization SDK to commit a verified revision.
