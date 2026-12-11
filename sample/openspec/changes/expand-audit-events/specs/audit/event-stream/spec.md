# Audit Event Stream Delta

## MODIFIED Requirements

### Requirement: Record operator actions

The system SHALL append an audit event for each privileged operator action, including the organization, actor, action, target, and UTC timestamp. If a request correlation identifier exists, the event MUST include it.

#### Scenario: Role assignment

- **WHEN** an administrator changes a member role
- **THEN** an event records the actor and affected member

#### Scenario: Request-correlated action

- **WHEN** an operator action runs inside a request that has a correlation identifier
- **THEN** the audit event includes the same correlation identifier
