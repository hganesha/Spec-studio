# API Credentials

## Purpose

Provide revocable workspace credentials for trusted integrations while recording the lifecycle of each credential.

## Requirements

### Requirement: Issue scoped credentials

The system SHALL allow administrators to generate an API credential with explicitly selected permissions.

#### Scenario: Integration makes an out-of-scope request

- **WHEN** a credential attempts an action outside its assigned scopes
- **THEN** the system rejects the action

### Requirement: Support credential revocation

The system SHALL reject requests made with revoked credentials.

#### Scenario: Revoked credential reused

- **WHEN** an integration retries a request with a revoked credential
- **THEN** the system returns an authentication error
