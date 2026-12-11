# Add Session Revocation

## Why

Account owners can review their sessions today, but they cannot immediately end a session from a lost or shared device.

## What Changes

- Let users revoke a session directly from security settings.
- Record the revocation in the organization audit timeline.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `identity/session-management`
- `audit/event-stream`

## Impact

Session settings, authenticated request verification, and audit event consumers.
