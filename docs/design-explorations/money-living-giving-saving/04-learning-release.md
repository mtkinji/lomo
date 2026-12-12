# Learning release: a monthly plan that counts existing saving

## Concept To Build

An existing Budget settings flow that gives one living allowance and credits confirmed payroll retirement and mortgage principal toward optional saving goals.

## Capability Delta

Today the target multiplies an income basis and has no giving/saving interpretation. After this slice Andrew can set either a percentage or a final dollar allowance, record what already counts, and save a coherent plan with an honest conflict state. Automatic payroll imports, property books, transfers, investment returns, and safe-until-payday guarantees remain out of scope.

## User Experience

Open Budget → Monthly plan. Choose input mode; enter the amount or percentage. Review the resulting monthly allowance. Optionally expand giving/saving and what already counts. Confirm a single plan change. Reopen to the same confirmed state; inspect the receipt when desired. Keep ordinary transactions and category budgeting familiar.

## Creative Direction

See [reviewed concept and boundaries](03a-creative-direction.md) and [editable specimen](mockups/monthly-plan.html). Static concept values are illustrative. Native layout and interaction are not proven.

## Existing Product Relationship

Replace the ambiguous pair of settings, extend purpose classification and the existing plan projection, preserve category identities and protected amounts. Keep plan history in the existing receipt flow. This supersedes the old remainder-exclusion constraint only if the proposed brief is accepted.

## Buildable Slice

Must be real:
- Mutually exclusive authoritative input modes, dollar consequence, and explicit mode-switch conversion.
- User-confirmed income and payroll amounts with effective period/provenance; component-level mortgage principal, no duplicate cash outflow.
- Giving and saving purposes that remain tracked while excluded from living consumption.
- Planned vs actual separation; unknown/stale evidence; reversible corrections.
- A conflict state for giving/saving beyond capacity; fixed/override protection.
- Atomic save of the input authority and plan; repeat/retry idempotency, stale-write rejection, and confirmed projection on success.
- Migration preview that preserves the old effective living dollar allowance until an explicit edit.

Can be manual: monthly principal estimate and reconciled rental contribution. User confirmation does not become verified statement evidence. Refresh a material stale estimate through the existing review flow, not a mandatory monthly task.

Excluded: balance-transfer automation, amortization guessing, new wealth dashboard, simultaneous property-ledger implementation.

## Release Channel

Proposed first channel: **Local build**, Andrew-only. No backend deployment or financial mutations are authorized by this design request. TestFlight follows separate authorization and proof. Start with controlled fixtures, then approved account data.

## Brand-Goodwill Guardrails

The percentage is a ceiling for living, not a financial score. Explain gaps calmly. Unknowns never become zero. Saving credit does not become cash availability. Manual estimates remain labeled. Failed save leaves the prior confirmed plan intact and the draft available.

## Reversibility

Additive policy and component records; keep the old plan readable. Adoption creates a reversible version with source amounts and meaning recorded. Feature withdrawal restores the prior confirmed policy without deleting transaction evidence or reinterpreting old receipts.

## Permanent Product Threshold

Andrew can set, explain, save, relaunch, correct, and reverse the plan; repeated target up/down and return-to-prior-value saves pass; giving and saving don't inflate living room; actual mortgage cash and purpose totals reconcile; no regression in Summary/category math. Native, backend, and installed-device evidence remain separate.
