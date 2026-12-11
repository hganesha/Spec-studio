# Demonstration

1. Run `npm run dev` and open the local URL. The service prints the demonstration worktree path.
2. Open **Session Management** under **Identity**. Edit a requirement or scenario, inspect **Source**, save, and confirm that `git diff -- openspec` shows the scoped patch.
3. Open **Add session revocation** and its session spec. Compare its effective behavior with the published capability. Review the change's tasks and toggle a checkbox.
4. Open the **Release gated** workflow. Inspect the artifact dependency graph, select an artifact, and adjust its dependencies. Use native validation after saving.
5. Make a Studio draft. In a terminal, edit the same requirement in the printed worktree. Studio receives the change and exposes conflict actions while retaining the draft. Review the repository and draft revisions before resolving.
6. Open **Git history** to inspect the demo commits and archived change. Use **Traceability** to follow explicit evidence links.
7. Connect the MCP server and run `discover`, `read`, and `work_packet` to capture immutable source for an agent.

## Screenshots

- [Specification editor](screenshots/specification-editor.png) shows the native Session Management specification, active changes, validation, and agent handoff.
- [Workflow designer](screenshots/workflow-designer.png) shows the Release Gated schema with an artifact selected for editing.
- [Capability map in dark appearance](screenshots/capability-map-dark.png) shows how the sample repository organizes its specifications.
- [Mobile specification editor](screenshots/mobile-specification-editor.png) shows the same worktree in the compact layout.
