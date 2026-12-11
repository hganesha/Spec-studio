# OpenSpec Studio

- Use Node.js 24 and install with `npm ci --ignore-scripts`.
- Keep planning documents native. Edit selected source spans and preserve bytes outside them.
- Use the workspace transaction API for Studio writes. Carry branch and revision tokens end-to-end and surface 409 conflicts.
- Preserve local and external drafts until a confirmed write. Avoid normalizing legacy source on read.
- Use the pinned OpenSpec CLI for native compatibility and lifecycle operations. Use disposable copies when exercising archive or recovery.
- Run `npm run typecheck`, `npm test`, and `npm run test:e2e` before integration. `CHROMIUM_PATH` can select a system browser.
- Keep browser code free of Node-only modules. Use `packages/spec/browser.ts` for the editable source projection.
- Avoid changing the sample's canonical baseline to accommodate a test. Each test can modify a copy.
