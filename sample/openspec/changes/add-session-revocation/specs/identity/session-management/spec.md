# Session Management Delta

## ADDED Requirements

### Requirement: Revoke active sessions

The system SHALL allow an authenticated user to revoke any of their active sessions. The next request made with a revoked session MUST require authentication.

#### Scenario: Revoke another device

- **WHEN** a user revokes another device from security settings
- **THEN** the next request made by that device is rejected and the current session remains active

#### Scenario: Revoke the current device

- **WHEN** a user revokes their current session
- **THEN** the system ends the session and returns them to the sign-in screen
