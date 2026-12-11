# Expand Audit Events

## Why

Incident responders cannot reliably connect an operator event to the request that triggered it.

## What Changes

- Record a request correlation identifier when available.
- Keep the existing operator fields and role-change event.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `audit/event-stream`

## Impact

Audit producers and event export consumers.
