# Creative direction: one allowance, then its explanation

Creative review: **reviewed (static self-review)**. User approval: **pending**. Native/runtime/accessibility acceptance: **unverified**.

## Brief and direction

For Maya editing her monthly plan, put the resulting living dollars first, then the input that controls them, then optional intentions and their consequence. Calm, familiar Kwilt settings with aligned money values, quiet explanatory text, and one explicit save. Keep the existing settings visual grammar; this task develops one direction rather than reopening branding.

## Evidence and translation

- User-supplied Budget screenshot, viewed in this conversation, November 17: pale neutral canvas, white grouped rows, plain header, filled amount field, dark pill action. Preserve grouped settings and field material; translate the hierarchy to one authoritative dollar outcome; replace competing target/monthly-amount sections and ambiguous immediate changes. The screenshot is symptom evidence, not blanket design approval.
- `docs/design-system/ui-constitution.md` and `input-guidance.md`, text inspected: use owned primitives, one primary action, no feature-local appearance overrides. The HTML uses illustrative CSS solely for editable concept rendering; production must map to the owned components.
- No external exemplar is claimed. Andrew's existing screen supplies sufficient visual context for this focused proposal.

## Artifact

[Editable HTML](mockups/monthly-plan.html) · [Rendered concept](mockups/monthly-plan.png)

Three 360px-wide content studies: percentage allowance; expanded contribution explanation; fixed-dollar allowance with an extra-giving conflict. All numbers are fictional. Navigation and controls are illustrative static elements, not functional app UI. Sequence: open editor → inspect “What already counts” → Done returns to draft → Save applies. Third frame is an alternative conflict state, not a completed save.

## Visual decisions

The first focal point is the dollar allowance, second the selected mode and its sole input, third the remaining-saving consequence. The contribution detail uses the same dollar hierarchy with two source groups (“Before payday,” “Within your mortgage payments”). Preserve full payment meaning in the adjacent explanation. The conflict state uses a quiet neutral warning with an exact amount and concrete review action; no red badge or moral judgment.

Typography uses system sans and tabular-feeling aligned amounts, with a large monetary result and ordinary form text. Group boundaries correspond to related tasks, not decorative metric cards. Filled fields and a single dark action follow the supplied settings pattern. Pale green consequence fill is a task-scoped proposal, not a new global semantic token.

## Critique and revisions

Inspected rendered desktop board at three mobile-width columns. The primary dollar amount wins attention; rows remain legible, the estimated principal sources are identified, and saving goal vs remaining contribution are distinguishable. The first capture clipped the second phone's lower boundary slightly; increased the export canvas height and inspected again. Long conflict-action wording fits at this concept size. No manufactured independent review is claimed.

Remaining limitations: long editor requires scrolling on an actual phone; native keyboard clearance, Dynamic Type, screen reader semantics, larger amounts, validation, unknown-income/rental input, failed-save recovery, and persisted success are not rendered/verified here. These remain required implementation states. The edit and conflict concepts establish direction, not build-ready coverage.

## Component handoff

Use `SettingsPage`, `SettingsGroup`, `SettingsRow`, `Input`, and `Button`. Reuse the owned small-choice control for mode selection after inventory verification. No raw feature-local inputs or visual overrides. Return from contribution detail updates the parent draft only; one Save persists the plan. Define native mode-switch precision and consequence preview in the refined spec.
