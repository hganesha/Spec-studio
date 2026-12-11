# Billing Webhooks

## Purpose

Deliver invoice and payment changes to organization endpoints so downstream ledgers can stay synchronized.

## Requirements

### Requirement: Deliver billing events

The system SHALL deliver invoice lifecycle events to configured webhook endpoints and record the response to each attempt.

#### Scenario: Endpoint accepts delivery

- **WHEN** the webhook endpoint returns a successful HTTP status
- **THEN** the system records delivery as successful

### Requirement: Legacy webhook retry status

The system SHALL expose pending billing retries in the legacy delivery status field.

#### Scenario: Retry pending

- **WHEN** a delivery awaits its next attempt
- **THEN** the system leaves the legacy status field set to pending
