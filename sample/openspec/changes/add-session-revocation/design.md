# Add Session Revocation Design

## Context

Account owners can review their sessions today, but they cannot immediately end a session from a lost or shared device.

## Decisions

Invalidate the server-side session before acknowledging the action. Publish one audit event for the revoked session.

## Verification

Check the delta against the current capability and exercise each affected scenario.
