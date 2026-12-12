# OpenSpec Studio

A Git-native visual IDE for system behavior. Open a repository to explore capabilities, edit requirements and scenarios, propose deltas, review effective specifications, and design an artifact workflow. Studio works on the native Markdown and YAML in your worktree.

## Launch

Node.js 24 and Git are required.

```sh
npm ci --ignore-scripts
npm run dev
```

Open http://127.0.0.1:3000. The demo starts a disposable OpenOps Platform Git repository and prints the worktree path for external editing. The sample includes eight capabilities, a project-local workflow, and two active changes that modify the same published requirement.

To open an existing checkout, click **Open Folder** in the Studio sidebar and browse to the project or enter its absolute path. The **Workspace** dropdown shows connected projects and remembers previously opened folders in your browser. You can also launch from the terminal:

```sh
scripts/studio /absolute/path/to/repository
```

Studio binds to loopback by default. Set `PORT` if 3000 is occupied. The worktree must contain an `openspec/` directory. Studio runs with the permissions of its local user.

In **Git history**, select a commit to see its OpenSpec diff. Use **View document history** in the document toolbar to see commits affecting that file. Downloaded projects with archived changes show those entries in **Git history**.

## Checks

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run build:sdk
```

Browser tests launch isolated native Git repositories. Set `CHROMIUM_PATH` to use an installed Chromium. The [compatibility matrix](docs/compatibility.md) records the native CLI and real upstream checks.

## SDK and agents

Build and pack `@openspec-studio/sdk` with `npm run build:sdk && npm pack ./dist-sdk`. The package has browser-safe parser and UI entry points, plus Node workspace, Git, validation, and MCP modules. See the [SDK API](docs/sdk.md).

For an MCP client, configure a stdio command with `node` and the absolute paths to `packages/mcp/server.ts` and the planning worktree. See the [agent skill](skills/openspec-studio/SKILL.md).

## macOS development app

Run `scripts/build-macos.sh` on macOS with the Xcode Command Line Tools. It creates `dist-macos/OpenSpec Studio.app`, an ad-hoc-signed WKWebView app that starts the same local Studio service. It uses Node 24 from your system. To open a checkout, run the bundle executable with the checkout path as its argument. The macOS CI job builds and stores the development bundle.

Read the [architecture](docs/architecture.md) and [demonstration walkthrough](docs/demo.md) for working details.
