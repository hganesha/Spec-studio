# Expand Audit Events Design

## Context

Incident responders cannot reliably connect an operator event to the request that triggered it.

## Decisions

Carry the request correlation identifier through the audit producer boundary. Leave it optional for background operations.

## Verification

Check the delta against the current capability and exercise each affected scenario.
