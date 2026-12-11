# Billing Webhook Retry Design

## Context

Transient receiver failures currently leave accounting integrations out of sync until an operator manually retries delivery.

## Decisions

Treat HTTP 429 and 5xx as transient. Store the next-attempt time and expose a terminal delivery state after exhaustion.

## Verification

Check the delta against the current capability and exercise each affected scenario.
