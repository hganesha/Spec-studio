# Billing Webhooks Delta

## RENAMED Requirements

- FROM: `### Requirement: Deliver billing events`
- TO: `### Requirement: Deliver invoice lifecycle events`

## MODIFIED Requirements

### Requirement: Deliver invoice lifecycle events

The system SHALL deliver invoice lifecycle events to configured webhook endpoints and record the response to each attempt. Delivery attempts MUST also expose their recorded completion status.

#### Scenario: Endpoint accepts delivery

- **WHEN** the webhook endpoint returns a successful HTTP status
- **THEN** the system records delivery as successful

## REMOVED Requirements

### Requirement: Legacy webhook retry status

**Reason**: Delivery attempts now expose their own status.

**Migration**: Read the current attempt state instead of the legacy delivery status field.

## ADDED Requirements

### Requirement: Retry transient failures

The system SHALL retry billing webhook deliveries after HTTP 429 and 5xx responses. It MUST stop after five failed attempts.

#### Scenario: Temporarily unavailable receiver

- **WHEN** a billing endpoint returns HTTP 503
- **THEN** the system schedules the next attempt and retains the event identifier

#### Scenario: Retry budget exhausted

- **WHEN** the fifth delivery attempt fails
- **THEN** the system records a terminal failure and stops automatic retries
