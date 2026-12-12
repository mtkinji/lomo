# Frame: Money that follows your intentions

Status: proposed design; November 17, 2026. No app or account changes.

## What the user said

“I want to live on 70% of my income.” Income means after taxes, before retirement. Retirement deducted through payroll and principal paid on either home count as saving. Tithing is 10%; fast offerings add giving. A monthly dollar allowance should be an alternative to a percentage. The current increase action failed with “Unable to update living target.”

## Restated in user voice

When I plan our month, I want the saving and giving already happening to count, so I can know what we can live on without reconstructing the same money in several places.

## Target audience and representative persona

`audience-aspirational-family-organizers`, Maya. The core need is a household plan that expresses values without requiring a finance hobby. Andrew supplies the concrete payroll, property, and giving case; these are not assumed universal Maya attributes. His 70/20/10 split is a chosen policy, not a recommended default for everyone.

Hero: `jtbd-move-the-few-things-that-matter`.

serves: [jtbd-review-budget-reality-before-spending, jtbd-carry-intentions-into-action, jtbd-trust-this-app-with-my-life]

The first anchor governs a clear spending answer, the second carries the household intention into the month, and the third requires honest sources, no double counting, and confirmed saves. No new taxonomy node is needed.

## Job flow step

[Maya Money flow](../../job-flows/maya-review-budget-reality-before-spending.md): establish plan and categories (documented score 4), understand evidence (4), trust and repeat (2). Those are historical document scores, not new runtime findings. Gap: the planning basis and percentage do not represent payroll saving, mixed mortgage payments, or tracked giving outside living. Preserve the daily whole-plan flexible-money answer and the distinction from cash safe until payday.

## System alignment

Constraint posture: **Bend the system**, narrowly. The accepted automatic-plan brief explicitly excludes meaning for the remainder; that constraint blocks this requested job. Preserve the current Money destinations, category identities, fixed amounts, user overrides, transaction evidence, and receipt architecture. Extend the allocation semantics rather than add a financial dashboard or another Kwilt planning object.

Current source facts, inspected on main at f10b420ef25d768be89dda93e7bc3fb28077d353:
- `MoneyLivingPlanScreen.tsx` presents a target and a monthly planning amount simultaneously. It saves target intent before separately reconciling the plan.
- `living-plan.ts` uses the manual amount as resource basis, then multiplies by the target percentage. It does not treat that amount as the final allowance.
- `living-target.ts` holds a percentage and provenance, with no giving or saving semantics.
- Existing category plans protect fixed amounts and overrides. A higher saving credit must not silently cut a mortgage payment or inflate spending.
- The reported increase error is unresolved. Generic alert wording does not establish its cause; design work is not a fix receipt.

## Aspirational design challenge

How might we give Maya one believable amount to live on that respects her household's giving and saving commitments, including what happens before payday and within a mortgage, without making her run a second budget?

## Out of scope

Investment advice, tax calculation, automatic transfers, property appreciation, net-worth dashboards, payoff optimization, and a new Goal or Arc requirement. This is a user-defined planning convention, not a claim about accounting or investment performance.

## Open question

Does Andrew want the rental included as a whole economic activity or only its household cash contribution plus explicitly credited principal? This exploration proposes a reconciled contribution model, to be confirmed before implementation.
