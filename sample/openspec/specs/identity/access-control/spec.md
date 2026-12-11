# Access Control

## Purpose

Keep access to organization resources scoped to membership and role so teams can delegate work without crossing tenant boundaries.

## Requirements

### Requirement: Enforce organization membership

The system SHALL authorize an organization resource request only for an active member with the required role.

#### Scenario: Cross-organization request

- **WHEN** a member requests a resource from a different organization
- **THEN** the system denies the request without revealing resource details

### Requirement: Apply role changes promptly

The system SHALL apply membership and role changes before the next protected operation.

#### Scenario: Operator loses elevated access

- **WHEN** an administrator removes an operator role
- **THEN** the affected member can no longer perform privileged operations
