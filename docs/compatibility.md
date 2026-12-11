# OpenSpec compatibility

## Tested versions and repository shapes

| Upstream | Native surface | Studio compatibility |
| --- | --- | --- |
| **2.3.0 npm release** | Repository-local specs, changes, archives, schemas, and JSON lifecycle operations | Pinned baseline. The sample's eight capabilities and three active changes pass `validate --all --strict`. The native CLI validates the custom schema and reports its artifact graph. Archive verified in a disposable copy. |
| **2.3.0 npm release, beta stores** | Registered standalone stores, config-only root pointers, global defaults, and reference stores | Open a standalone store checkout directly as a workspace if it has local specs and changes. Automatic store selection and multi-store links are outside the repository-local compatibility baseline. |
| **2.x releases other than 2.3.0** | Recognizable repository-local Markdown and YAML can be inspected using Studio's source projection | Use the pinned CLI for lifecycle operations. Other versions' JSON contracts and version-specific behavior are unverified. |
| **1.x releases** | Standard spec and delta Markdown may carry forward unchanged | Compatibility is unverified. Legacy project files and proposal-embedded formats require native migration or manual review. |
| **Repository HEAD e6dd0c8** | Official source, tests, bundled schemas, and agent contract | Inspected for architecture and behavior. The npm release validated all 53 planning items at this commit in normal mode. Strict validation flagged seven upstream specifications for descriptions over 500 characters. Both runs used Node 24.22.3. |

The selected workspace had no existing application checkout or reusable editor, graph, or orchestration code. Development uses a dedicated `openspec-studio` repository and isolated implementation worktrees.

The npm CLI requires Node 22.20.0 or newer. Studio's launch requirement is Node 24. The next native upgrade should rerun both CLI contract checks and Studio's round-trip, archive, and conflict suites.

## Reuse boundaries

| Concern | Upstream surface | Studio use |
| --- | --- | --- |
| Root resolution | Published root exports include planning-home, store, reference, and OpenSpec-root helpers. CLI JSON includes root resolution. | Resolve each Studio workspace against its selected repository checkout. Compare native commands' resolved roots when investigating store or nested-root mismatches. |
| Discovery | `list --json`, `list --specs --json`, `show --type spec --json` | Useful native confirmation of capability IDs, active changes, and parsed content. Nested capability IDs are paths, while active change IDs are first-level directory names. |
| Lifecycle | `new change <id> --json`, `status --all --json`, `instructions <artifact> --change <id> --json`, `archive <id> --yes --json` | Use the native process for creation, validation, and archival. A failed archive can still have filesystem effects in recovery cases, so refresh from disk and inspect diagnostics. |
| Validation | `validate --all --strict --json`, `validate --archived --json`, `schema validate <name>` | Native CLI is the acceptance authority. Local diagnostics can protect the visual projection immediately while source remains available. Strict validation treats warnings as failures. |
| Workflows | Native package schemas, project overrides, `schemas --json`, `templates --schema <name> --json`, and `status --change <id> --json` | Discover the real artifact dependencies. Persist edits to the native project schema, preserving unrelated YAML. Native schema lookup checks project, user data, then the bundled package. |
| Parser and deltas | Private Markdown, change parser, validator and spec rebuild modules | The public package does not export these. The normalized CLI JSON lacks raw source ranges and unknown content. The Studio SDK projects source with exact spans and retains native bytes for edits. |

The official parser normalizes line endings and recognizes section, requirement and scenario headers by level. Closing ATX hashes preceded by space or tab are heading syntax. Native requirement identity trims the name and removes closing heading syntax, preserving case and interior spacing. A case/space fold detects possible typos. Fenced example headings are not requirement blocks. The native spec validator also checks that requirements occur inside the main specification's Requirements section.

Native delta headers use ADDED, MODIFIED, REMOVED and RENAMED. MODIFIED contains the full replacement requirement, including scenarios. REMOVED can carry reason and migration guidance. RENAMED uses consecutive `FROM:` and `TO:` entries. Archive applies rename, removal, modification, then addition. A modification accompanying a rename addresses the new name. New capabilities can carry a Purpose section with their added requirements. A change with no spec impact declares `skip_specs: true`; retiring a capability through its final requirement requires `retire_capabilities: true`.

Each project schema lives in `openspec/schemas/<name>/schema.yaml` with templates under `templates/`. Artifacts have IDs, native output paths or globs, templates, and direct dependencies. Validation checks the graph for duplicate IDs, missing references and cycles, and checks that apply dependencies name declared artifacts. Artifact declaration order breaks ties in native planning order.

## Verified fixtures

- `sample/` is the OpenOps Platform planning repository. All eleven active artifacts checked by native bulk validation passed without warnings. The archived fixture passed native completion validation.
- Session revocation and expanded audit events independently modify the same published audit requirement. Their overlap is intentional and demonstrates competing proposed behavior.
- The billing change uses a project-local custom workflow and exercises all four native requirement operations. Native archive reported one addition, one modification, one removal, and one rename. The resulting eight capabilities passed strict native validation.
- Both CRLF specification fixtures in `fixtures/compatibility/` passed strict CLI validation as a named capability in a temporary planning root. They differ only in the selected requirement body.
- The custom schema and source fixture include YAML comments, scalar styles, and flow sequences for verifying narrowly scoped patches.

Official references include the [CLI manual](https://github.com/Fission-AI/OpenSpec/blob/e6dd0c847fca55c3569f7c95a814fc7933ea4c0d/docs/cli.md), [agent JSON contract](https://github.com/Fission-AI/OpenSpec/blob/e6dd0c847fca55c3569f7c95a814fc7933ea4c0d/docs/agent-contract.md), [published exports](https://github.com/Fission-AI/OpenSpec/blob/e6dd0c847fca55c3569f7c95a814fc7933ea4c0d/src/core/index.ts), and [native delta application](https://github.com/Fission-AI/OpenSpec/blob/e6dd0c847fca55c3569f7c95a814fc7933ea4c0d/src/core/specs-apply.ts).
