# Billing Webhook Retry

## Why

Transient receiver failures currently leave accounting integrations out of sync until an operator manually retries delivery.

## What Changes

- Add bounded automatic retries for transient errors.
- Rename the delivery requirement and retire the legacy status field.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `billing/webhook-delivery`

## Impact

Billing delivery workers, endpoint integrations, and support diagnostics.
