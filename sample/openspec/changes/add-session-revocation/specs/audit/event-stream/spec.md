# Audit Event Stream Delta

## MODIFIED Requirements

### Requirement: Record operator actions

The system SHALL append an audit event for each privileged operator action, including the organization, actor, action, target, and UTC timestamp. User-initiated session revocations MUST also be recorded.

#### Scenario: Role assignment

- **WHEN** an administrator changes a member role
- **THEN** an event records the actor and affected member

#### Scenario: Session revoked

- **WHEN** a user ends an active session
- **THEN** the audit event identifies the user and revoked session
