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

Maya has family around the table and one phone. She wants to read clues aloud while Kwilt tracks turns, scores and the remaining clues. Andrew selected this format from shared-phone, phone-per-player, and solo play.

## Representative persona and hero JTBD

Maya wants an easy way to enjoy being together. In her words, “Let me host too, without having to keep the score in my head.”

## Aspirational design challenge and job flow step

How might one host keep a fast-moving trivia game fair while everyone can still see what they can pick? The shared-play step in Maya’s job flow is scored 3/5. The first observation is whether the next player knows when to answer after a miss and who picks the next clue.

## Design and spec refinement

The Games Workshop opens the standard saved-player and guest picker for two to six players or teams. This is the only player selection in a game. The host operates the phone. Three category columns with four increasing values fit a small screen. The player with board control chooses a tile and answers first. Kwilt shows whose turn it is. The player taps Speak answer, checks what the phone heard, and locks it in. Kwilt compares the response against the clue’s accepted answers. An accessible text field supports corrections and phones without an English on-device speech model. A miss subtracts points. A miss or pass automatically moves to the next seat, with one attempt per player. Passing is free on an ordinary clue and forfeits the wager on a Daily Double. A correct responder chooses next. If everyone passes or misses, control stays with the picker.

Each game has two 12-clue boards. The opening round has one Daily Double. Double Jeopardy introduces three fresh categories, values of 400, 800, 1,200 and 1,600 points, and two hidden Daily Doubles for the picker alone. Scores carry over. The lowest-scoring seat picks first. Ties go to the tied player who most recently answered correctly, with seating order deciding if none did. A Daily Double permits a wager up to the greater of the picker’s score and the highest value on the current board.

After the second board, the host can finish at the current scores or play one public 1,600-point clue. The player with board control goes first. Each remaining seat gets one turn in order after a miss or pass. A miss costs 1,600 points and leaves the clue open to the remaining players. Screen sharing works throughout the round. Tied top scores share the win.

A blue board, gold values and a two-sided flip distinguish the selected clue and the scored response. Reduce Motion shows the card face immediately. An incorrect response stays hidden during rebounds.

## Clue packs

The public Supabase Storage bucket `game-content` serves a manifest and immutable, content-named JSON packs under `jeopardy/v1`. Each pack contains a full game with two boards and a finale. The eight initial packs include 48 board categories and eight finale categories. Only the manifest and one selected pack download on game entry. Rematches advance through the catalog. A cached pack can be replayed offline. A first-time player needs a connection. Voice audio, transcripts and table scores stay on the device.

The content source lives in `supabase/storage/game-content`. Ship changed packs under new names, then publish the manifest. The storage bucket is readable by guests. Client writes are unnecessary.

## Success signal and open questions

Watch one family get from guest setup to a rematch. Ask whether the host could protect an answer during a rebound and whether the category mix let several ages contribute. Use those observations before promoting the game beyond Workshop.
