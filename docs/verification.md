# Integration review and verification

Studio was exercised with the published OpenSpec 2.3.0 CLI, Node 24.22.3, Git and system Chromium on Linux. The web build, TypeScript check, SDK emit, npm package creation and package import smoke test passed. Vitest passed 42 cases, the sample implementation passed two Node tests, and Playwright passed all 11 desktop and mobile cases.

| Acceptance check | Verification |
| --- | --- |
| Unchanged source remains identical | Sync tests check original bytes and inode. The browser test compares full native file output after a structured edit. |
| Requirement edit preserves surrounding source | Markdown and CRLF fixtures cover source spans, unknown syntax and adjacent requirements. |
| Outside changes appear automatically | WebSocket integration and Chromium check mutations made by a native CLI process and an external file writer. |
| Stale edits fail safely | Integration and browser tests verify revision rejection, preserved drafts and explicit conflict resolution. |
| Invalid source remains recoverable | Tests inspect malformed YAML or Markdown and confirm access to the prior valid projection and current bytes. |
| Native CLI accepts generated artifacts | Strict validation and all four delta operations run against an isolated native repository. Preview semantics are compared with native archive output. |
| Workflows can be edited | Chromium saves native schema fields and dependencies, then invokes native schema validation. |
| Journal survives interruption | A test interrupts the writer after a partial publication and verifies recovery. Tests also confirm recovery preserves later external edits. |
| Branch transitions retain drafts | Worktree tests and Chromium switch actual Git branches, verify draft isolation and return to the original draft. |
| Native OpenSpec repository stands alone | Fixtures and disposable Git copies pass the CLI with no Studio metadata in the tracked tree. |
| Agent packets refer to immutable revisions | API tests verify the SHA-256 packet ID, file revisions and reproducible identity. MCP integration exercises typed read and revision-checked edits. |
| Archive uses reviewed revisions | API and Chromium change an archive input after review, confirm a conflict, then review the current input and exercise native archive. |

An independent integration review identified request-origin handling, stale archive inputs, work-packet freshness, stale writer leases, stdio cleanup and macOS draft origin persistence. The fixes are in the integration history. Review also confirmed that native file writers can bypass Studio's lease. See [synchronization](synchronization.md) for the remaining filesystem race and batch visibility details.

The macOS shell, ad-hoc bundle script and macOS CI job are present. The shell script syntax and bundle metadata were checked on Linux. Compiling and launching the app require a macOS runner with the Xcode SDK.

See the [upstream compatibility matrix](compatibility.md) and [walkthrough](demo.md) for tested versions and screenshots.
