# Audit Retention

## Purpose

Keep audit evidence available for the configured retention period and expose scheduled deletion to account administrators.

## Requirements

### Requirement: Enforce retention policy

The system SHALL retain audit events for 365 days by default and purge older events unless a legal hold applies.

#### Scenario: Retention period passes

- **WHEN** an audit event becomes older than the configured retention period
- **THEN** the system removes it from the organization event index if it is not held
