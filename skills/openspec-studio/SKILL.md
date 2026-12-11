---
name: openspec-studio
description: Read, validate, and safely edit a native OpenSpec Git worktree using Studio MCP or OpenSpec CLI.
---

# Work with OpenSpec Studio

Call `discover` to get the branch, Git HEAD, and list of native paths. Use `search` to find behavior and `read` to get the source, revision, and parsed requirement IDs.

Use `create_change` with a kebab-case name and the current branch. Follow the active workflow schema and native OpenSpec instructions to write proposal, design, delta specifications, and tasks.

Use `edit_requirement` for local body, name, or scenario edits. Requirement IDs are scoped to the read revision. Use `write_files` for complete native Markdown or YAML files and provide the revision of every existing file. A null revision is appropriate for a new path.

On conflict, fetch the current branch and source. Pass the source previously read, the intended edit, and the current source to `merge`. Review conflict details and write the resolved source using the new revision. Keep the original draft until the write succeeds and re-read after a branch change.

Use `validate` with strict mode for native release validation. For a reviewed change, use `archive_plan` to collect the reviewed revisions. Pass those revisions to `archive` after explicit approval. This updates main specifications and moves the change into native history. Read the CLI result and review the Git diff.

Call `work_packet` when delegating. Pass along its ID, Git HEAD, paths, document revisions, and source snapshots. Agents can read the captured source even if the branch has moved.

Agents may also edit native files directly using the OpenSpec CLI and source control tools. Review the latest files before saving and verify the diff. Studio watches the worktree and reports external changes.
