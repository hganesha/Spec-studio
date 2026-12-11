# OpenOps Platform

OpenOps Platform is a fictional operations workspace for managing teams and their infrastructure. This repository contains its native OpenSpec source, with identity, audit, billing, integrations, and workspace capabilities.

The three active changes can be inspected independently. Session revocation and expanded audit events both modify **Record operator actions** in `audit/event-stream`. The two edits target the same published requirement and each validates against the baseline. After one archives, review the other against the new behavior before applying it.

```sh
openspec list --specs
openspec list
openspec validate --all --strict
openspec status --change billing-webhook-retry --json
openspec schema validate release-gated
```

Run archive experiments in a disposable copy. A copy initialized with Git can also be used to exercise revision checks, branch switching, and external file watching.

The session management specification links to an executable example of the expiration policy. Run `node --test test/session-policy.test.mjs` from this directory to verify the inactivity and maximum-lifetime thresholds.
