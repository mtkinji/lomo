---
id: brief-money-living-giving-saving
title: One Monthly Plan for Living, Giving, and Saving
status: draft
audiences: [audience-aspirational-family-organizers]
personas: [Maya]
hero_jtbd: jtbd-move-the-few-things-that-matter
job_flow: job-flow-maya-review-budget-reality-before-spending
serves: [jtbd-review-budget-reality-before-spending, jtbd-carry-intentions-into-action, jtbd-trust-this-app-with-my-life]
related_briefs: [brief-auto-budget-from-living-target, brief-governed-household-money-plan, brief-money-living-limit-answer]
owner: andrew
last_updated: 2026-11-17
---

# One monthly plan

## Context

Andrew wants a 70% living allowance based on income after taxes but before retirement contributions, with 10% tithing and 20% saving. His saving includes payroll retirement and principal paid on his home and rental. Fast offerings introduce additional giving. Current settings multiply a manual income basis by a target percentage; the UI makes that basis look like a competing final allowance. A reported increase failure remains undiagnosed. This draft proposes semantics and an experience; it changes no live account or app behavior.

## Target audience

Aspirational family organizers who want their household intentions reflected in a reliable monthly spending plan without learning a finance system. Ratios are user choices; Andrew's are not product-wide defaults.

## Representative persona

Maya wants to know the amount her household can plan to live on, with optional detail when an existing contribution changes the answer. Andrew supplies the concrete test case; property ownership and religious giving are not assumed persona traits.

## Aspirational design challenge

How might we give Maya one believable living allowance that honors giving and saving already happening, while preserving a simple daily spending experience?

## Hero JTBD

`jtbd-move-the-few-things-that-matter`: carry a household's important intentions into ordinary decisions.

## Job flow step

[Maya's Money flow](../job-flows/maya-review-budget-reality-before-spending.md): establish the plan, understand evidence, trust and repeat. Documented scores are 4, 4, and 2 respectively; these are not updated by design artifacts. The specific gap is accounting for pre-payday and mixed-payment purposes without duplicating cash or forcing manual budget translation.

## JTBD framing

When planning the month, I want the giving and saving already happening to count so that I can trust the amount left for living. This serves `jtbd-review-budget-reality-before-spending`, `jtbd-carry-intentions-into-action`, and `jtbd-trust-this-app-with-my-life` beneath the hero job.

## Design

Choose a single allowance authority: **Percent of income** or **Monthly amount**. Show the resulting dollar living allowance. Optional giving and saving intentions live in the same editor; “What already counts” explains confirmed payroll retirement and mortgage principal. Show additional saving to plan, and surface conflicts before applying a change. Preserve the existing daily flexible-living answer, categories, full cash payments, transaction evidence, and receipts.

[Converged contract](../design-explorations/money-living-giving-saving/03-converge.md) owns the worked arithmetic, rental bridge, evidence distinctions, and tradeoffs. [Creative direction](../design-explorations/money-living-giving-saving/03a-creative-direction.md) owns the specimen and proof boundaries. [Learning release](../design-explorations/money-living-giving-saving/04-learning-release.md) specifies the coherent local slice.

### Authority and arithmetic

- Percentage mode: living allowance = confirmed monthly income basis × chosen percentage. Fixed mode: living allowance = chosen dollars, with no second percentage applied.
- Mode switch preserves the current dollar allowance in the draft; conversion to a percentage requires a known positive income basis and an explicit preview. Do not silently round to the old five-point steps or change the amount. Exact percentage precision is a build-spec decision.
- Additional saving to plan = max(0, saving goal − eligible planned saving already counted). Credit above the goal does not expand living automatically; full committed cash uses still count in feasibility.
- Giving and saving may exceed their goals, but feasibility uses actual planned commitments, including any excess. Never force percentages to total 100 by silently changing another intention.
- Mortgage components sum exactly to the original full payment. Payroll withholding is excluded from bank cash needs once, but included in the income basis and saving purpose once.
- Rental income and principal must be paired through a reconciled contribution model. Net cash after principal cannot be used as the sole income basis while principal is also counted toward that same income's allocation. Unknown rental economics cannot be turned into zero or inferred from an internal transfer.
- Income/goals/available bank cash/planned contributions/completed saving are distinct. Plans do not claim actual saving or cash safety. Bank transfers, mortgage balance changes, and appreciation do not independently prove saving contributions.

### Saving a plan

Use one explicit Save for the entire draft. The intended contract is one atomic authoritative input-and-plan change with a receipt, expected-version precondition, and idempotency. Preserve drafts after errors; show the last confirmed plan and whether a retry is needed. Retrying or returning to a previously chosen target must work. The reported “Use 5% more” issue needs a regression reproduction before a fix; this brief does not assert a root cause.

### Migration

Existing overrides mean income basis, not final allowance. Preserve each user's existing effective living dollars and show a conversion preview before adoption. Do not multiply old limits twice or reinterpret old receipts. Give/saving semantics are additive; do not globally relabel historical transfers or user categories. The earlier brief's exclusion of remainder semantics is a specifically proposed change, not an already accepted replacement.

## Success signal

Andrew can explain where each dollar goes—including full mortgage payments—without rebuilding the arithmetic elsewhere. He can switch modes, understand an extra-giving conflict, save, reopen, and reverse without losing the confirmed plan. See [learning criteria](../design-explorations/money-living-giving-saving/05-evaluate-learning.md).

## Open questions

1. Should extra fast offerings reduce living first to preserve 20% saving, or should Andrew choose the tradeoff each time? Proposed default: show the tradeoff; never apply silently.
2. What rental contribution should govern the household percentage, and which rental cash is retained/unavailable? Proposed bridge requires confirmation against the user's intended scope and one reconciled month.
3. Are saving and giving floors and living a ceiling? Proposed yes, with explicit conflict handling; the exact goal policy remains unapproved.

## Spec refinement

Status: **design proposal, not build-ready**. Static creative review is separate from approval. Before implementation settle the questions above, specify percentage precision, source-effective dates, component identities, negative/withdrawal semantics, stale-estimate handling, and period/currency constraints. Confirm the same semantics across Summary, categories, widgets, and Screen Time so a saving split cannot inflate living room. Define migration previews and atomic command ownership in detail. Follow the repository's Supabase skill/grant rules when implementation reaches database work.

Regression-first acceptance cases: target increase/decrease/revisit and failed-save retry; fixed-dollar mode not multiplied; unknown income; payroll withheld once; mortgage split exactly reconciled; rental loss/owner injection; rental retained cash; extra giving; saving over goal; withdrawal reversal; no automatic living inflation; preserved fixed/override amounts; stale/concurrent update; migration retaining dollars; relaunch and safe reversal. Pure logic and backend work require red/green tests; native/save evidence remains separate from automated passes.

## Delivery boundary

Design artifacts only. No app code, deployed backend, financial data, or job-flow scores changed. Local visual concepts cannot establish device, assistive-technology, persistence, or financial correctness evidence. Implementation and post-ship reflection are future phases.
