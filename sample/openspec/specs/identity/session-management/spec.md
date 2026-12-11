# Session Management

## Purpose

Manage authenticated sessions across devices and organizations while giving users visibility into their account activity.

## Requirements

### Requirement: Create authenticated sessions

The system SHALL issue a secure session after a user successfully authenticates. Each session MUST be scoped to the user and their active organization.

#### Scenario: Successful sign-in

- **WHEN** a user provides valid credentials and completes any required verification
- **THEN** the system creates an authenticated session for the selected organization

#### Scenario: Invalid credentials

- **WHEN** a user supplies invalid credentials
- **THEN** the system rejects sign-in and creates no session

### Requirement: Enforce session expiration

The system SHALL expire sessions after 30 minutes of inactivity and require re-authentication after 12 hours.

#### Scenario: Inactive session

- **WHEN** an idle session reaches its 30-minute inactivity limit
- **THEN** the next authenticated request returns an authentication challenge

#### Scenario: Maximum session duration

- **WHEN** a session reaches its 12-hour lifetime
- **THEN** the system requires the user to sign in again

### Requirement: List active sessions

The system SHALL show users their active sessions, including device, approximate location, and last activity.

#### Scenario: Review sessions

- **WHEN** a signed-in user opens their security settings
- **THEN** the system lists active sessions for that user and identifies the current device

## Related capabilities

- [Access Control](../access-control/spec.md) governs organization permissions.
- [Audit Event Stream](../../audit/event-stream/spec.md) records session lifecycle events.

<!-- Keep these links relative so they work in Git hosting previews. -->

## Verification references

- [Session expiration implementation](../../../../src/session-policy.mjs)
- [Session expiration scenarios](../../../../test/session-policy.test.mjs)
- [Session revocation tasks](../../../changes/add-session-revocation/tasks.md)
