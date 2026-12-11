# Member Invitations

## Purpose

Let organization administrators add colleagues while controlling the role, scope, and expiration of membership invitations.

## Requirements

### Requirement: Invite a member

The system SHALL allow an administrator to invite a user by email and specify the role granted on acceptance.

#### Scenario: Valid invitation accepted

- **WHEN** the recipient accepts an unexpired invitation
- **THEN** the system adds membership with the specified role

### Requirement: Expire invitations

The system SHALL reject invitations that have remained unaccepted for more than seven days.

#### Scenario: Expired token submitted

- **WHEN** the recipient attempts to accept an expired invitation
- **THEN** the system denies acceptance and preserves the organization membership list
