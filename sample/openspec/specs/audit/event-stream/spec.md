# Audit Event Stream

## Purpose

Capture organization activity in a durable timeline that operators can inspect during incident reviews and compliance investigations.

## Requirements

### Requirement: Record operator actions

The system SHALL append an audit event for each privileged operator action, including the organization, actor, action, target, and UTC timestamp.

#### Scenario: Role assignment

- **WHEN** an administrator changes a member role
- **THEN** an event records the actor and affected member

### Requirement: Filter organization events

The system SHALL allow administrators to filter audit events by actor, action, and UTC time range.

#### Scenario: Investigate a role change

- **WHEN** an administrator filters by action and date range
- **THEN** the result contains only events from that organization matching both filters

## Related capabilities

- [Session Management](../../identity/session-management/spec.md) defines the origin of session events.
