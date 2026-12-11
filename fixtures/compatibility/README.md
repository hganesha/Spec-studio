# Compatibility fixtures

- `crlf.spec.md` contains closing ATX hashes, a fake requirement and scenario heading in a fenced example, a comment, and Unicode. The file uses CRLF.
- `crlf.edited.spec.md` is the expected result of changing only the requirement body. Compare these files as bytes.
- `lossless-schema.yaml` contains comments, a folded scalar, single quotes, and flow sequence spacing.
- `../../sample/openspec/changes/billing-webhook-retry/specs/billing/webhook-delivery/spec.md` combines all four native delta operations against a published capability.
