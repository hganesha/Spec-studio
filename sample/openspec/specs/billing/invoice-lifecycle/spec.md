# Invoice Lifecycle

## Purpose

Represent billable usage as auditable invoices with clear payment states and predictable corrections for customers.

## Requirements

### Requirement: Finalize monthly invoices

The system SHALL finalize each organization invoice at the end of its billing period.

#### Scenario: Period closes

- **WHEN** the monthly billing period ends with billable usage
- **THEN** the system issues an invoice containing the period and itemized charges

### Requirement: Preserve paid invoices

The system SHALL issue a credit note to correct a paid invoice.

#### Scenario: Paid invoice is corrected

- **WHEN** billing support approves a correction to a paid invoice
- **THEN** the system records a linked credit note and retains the original invoice
