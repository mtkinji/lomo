---
id: brief-jeopardy
title: Jeopardy at the family table
status: draft
audiences: [audience-aspirational-family-organizers]
personas: [Maya]
hero_jtbd: jtbd-help-us-enjoy-being-together
job_flow: job-flow-maya-start-playing-together
serves: [jtbd-help-us-enjoy-being-together]
related_briefs: [brief-kwilt-games-capability-integration]
owner: andrew
last_updated: 2026-12-14
---

# Jeopardy at the family table

## Context and target audience

Maya has family around the table and one phone. She wants to read clues aloud and call on players while Kwilt remembers which clues are left and who has control. Andrew selected this format from shared-phone, phone-per-player, and solo play.

## Representative persona and hero JTBD

Maya wants an easy way to enjoy being together. In her words, “Let me host too, without having to keep the score in my head.”

## Aspirational design challenge and job flow step

How might one host keep a fast-moving trivia game fair while everyone can still see what they can pick? The shared-play step in Maya’s job flow is scored 3/5. The first observation is whether a host can score a miss, call on another player, and resume the board unaided.

## Design and spec refinement

The Games Workshop opens the usual guest setup for two to six players or teams. The host operates the phone. Three category columns with four increasing values fit a small screen. The picker names a tile. Players raise hands and respond in the form of a question. The host selects the speaker, checks the response privately and judges. A miss subtracts points and gives each remaining player one chance. A correct responder chooses next. If everyone passes or misses, control stays with the picker.

Each game has two 12-clue boards. The opening round has one Daily Double. Double Jeopardy introduces three fresh categories, values of 400, 800, 1,200 and 1,600 points, and two hidden Daily Doubles for the picker alone. Scores carry over. The lowest-scoring seat picks first. Ties go to the tied player who most recently answered correctly, with seating order deciding if none did. A Daily Double permits a wager up to the greater of the picker’s score and the highest value on the current board.

Final Jeopardy follows the second board. The final clue starts with its category and individual wagers from players with positive scores. For quick entry the host chooses from preset stakes. Players commit answers before the host reveals the response and judges each player. If nobody qualifies, the board scores decide the result. Shared high scores produce a tie. A rematch switches to another original board with the same seats.

Use the existing Games frame, guest seats, PlayCard, GameButton, type and felt palette. The board leads with who picks, category and available points. The answer stays behind a host action. Completed tiles keep their place. Scores follow the active task. All clues and session state live on the device.

## Success signal and open questions

Watch one family get from guest setup to a rematch. Ask whether the host could protect an answer during a rebound and whether the category mix let several ages contribute. Use those observations before promoting the game beyond Workshop.
