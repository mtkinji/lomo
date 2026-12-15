import { createJeopardy, jeopardyReducer as act, winners, type JeopardyState } from '../jeopardy';
import fs from 'node:fs';
import path from 'node:path';
import { isJeopardyEpisode, type JeopardyEpisode } from '../jeopardyBoards';
import { nextPackIndex } from '../jeopardyPacks';

const root = path.resolve(__dirname, '../../../../../supabase/storage/game-content/jeopardy/v1');
const { packs }: { packs: string[] } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const jeopardyBoards = packs.map((id): JeopardyEpisode => {
  const pack: unknown = JSON.parse(fs.readFileSync(path.join(root, id + '.json'), 'utf8'));
  if (!isJeopardyEpisode(pack)) throw new Error('Invalid Jeopardy pack ' + id);
  return pack;
});

const first = () => createJeopardy(2, jeopardyBoards[0]);
const clue = (s: JeopardyState, tile = 0) => act(s, { type: 'pick', tile });
const call = (s: JeopardyState, player: number) => act(s, { type: 'call', player });
const judge = (s: JeopardyState, correct: boolean) => act(s, { type: 'judge', correct });
const next = (s: JeopardyState) => act(s, { type: 'next' });

it('deducts a miss once, permits a rebound, and gives the scorer board control', () => {
  let s = judge(call(clue(first()), 0), false);
  expect(s.scores).toEqual([-200, 0]);
  expect(call(s, 0)).toBe(s);
  expect(judge(s, false)).toBe(s);
  s = next(judge(call(s, 1), true));
  expect(s.scores).toEqual([-200, 200]);
  expect(s.picker).toBe(1);
  expect(clue(s)).toBe(s);
  expect(clue(s, -1)).toBe(s);
});

it('resolves a Daily Double exclusively for the picker, including a wager above their score', () => {
  const board = jeopardyBoards[0];
  const opened = clue(first(), board.opening.doubleTiles[0]);
  expect(opened.turn.phase).toBe('double');
  expect(act(opened, { type: 'stake', player: 1, amount: 200 })).toBe(opened);
  expect(act(opened, { type: 'stake', player: 0, amount: 10000 })).toBe(opened);
  const reading = act(opened, { type: 'stake', player: 0, amount: 800 });
  expect(call(reading, 1)).toBe(reading);
  const scored = judge(call(reading, 0), false);
  expect(scored.scores).toEqual([-800, 0]);
  expect(scored.turn.phase).toBe('resolved');
});

function lastClue(scores: number[], round: 'opening' | 'doubleJeopardy' = 'opening') {
  const used = jeopardyBoards[0][round].clues.slice(1).map((_, i) => i + 1);
  const s = { ...createJeopardy(scores.length, jeopardyBoards[0]), scores, used, round };
  return next(act(clue(s), { type: 'pass' }));
}

it('opens Double Jeopardy with carried scores, a clean board and control for the trailing seat', () => {
  const second = lastClue([600, -200]);
  expect(second.round).toBe('doubleJeopardy');
  expect(second.turn.phase).toBe('board');
  expect(second.scores).toEqual([600, -200]);
  expect(second.used).toEqual([]);
  expect(second.picker).toBe(1);
  expect(judge(call(clue(second), 1), true).scores).toEqual([600, 200]);
});

it('continues even when all players are below zero, breaking a last-place tie by seat order', () => {
  const second = lastClue([-200, -600, -600]);
  expect(second.picker).toBe(1);
  expect(second.turn.phase).toBe('board');
});

it('gives a tied trailing player the first pick if they answered more recently', () => {
  let s = next(judge(call(clue(createJeopardy(3, jeopardyBoards[0])), 1), true));
  s = next(judge(call(clue(s, 4), 2), true));
  s = next(judge(call(clue(s, 1), 0), true));
  for (const tile of [2, 3, 5, 6, 7, 8, 9, 10, 11]) {
    let reading = clue(s, tile);
    if (reading.turn.phase === 'double') {
      reading = act(reading, { type: 'stake', player: s.picker, amount: 100 });
    }
    s = next(act(reading, { type: 'pass' }));
  }
  expect(s.scores).toEqual([300, 200, 200]);
  expect(s.picker).toBe(2);
});

it('offers both second-round Daily Doubles at the current board maximum or the picker’s score', () => {
  const second = lastClue([3200, -100]);
  for (const tile of jeopardyBoards[0].doubleJeopardy.doubleTiles) {
    const opened = clue(second, tile);
    expect(opened.turn.phase).toBe('double');
    expect(act(opened, { type: 'stake', player: 1, amount: 1601 })).toBe(opened);
    const wagered = act(opened, { type: 'stake', player: 1, amount: 1600 });
    expect(judge(call(wagered, 1), true).scores).toEqual([3200, 1500]);
    const leader = clue({ ...second, picker: 0 }, tile);
    expect(act(leader, { type: 'stake', player: 0, amount: 3200 }).turn.phase).toBe('reading');
  }
});

it('offers a single shared final clue and scores one spoken attempt per player', () => {
  let s = lastClue([400, 200, -200], 'doubleJeopardy');
  expect(s.turn.phase).toBe('finalChoice');
  s = act(s, { type: 'playFinal' });
  expect(s.turn.phase).toBe('reading');
  s = act(call(s, 0), { type: 'answer', text: 'Pacific Ocean' });
  expect(s.scores).toEqual([-1200, 200, -200]);
  expect(call(s, 0)).toBe(s);
  s = act(call(s, 2), { type: 'answer', text: 'What is the Atlantic Ocean?' });
  expect(s.scores).toEqual([-1200, 200, 1400]);
  expect(act(s, { type: 'answer', text: 'Atlantic Ocean' })).toBe(s);
  expect(next(s).turn.phase).toBe('finished');
});

it('can skip the public final even with no positive scores and replay from zero', () => {
  const s = act(lastClue([0, -200], 'doubleJeopardy'), { type: 'skipFinal' });
  expect(s.turn.phase).toBe('finished');
  expect(winners(s)).toEqual([0]);
  const replay = createJeopardy(s.scores.length, jeopardyBoards[1]);
  expect(replay.episode).not.toBe(s.episode);
  expect(replay.round).toBe('opening');
  expect(replay.scores).toEqual([0, 0]);
  expect(replay.used).toEqual([]);
});

it('gives each game two distinct boards with fresh categories, doubled values and a separate final', () => {
  const prompts: string[] = [];
  for (const game of jeopardyBoards) {
    const categories = new Set<string>();
    for (const round of ['opening', 'doubleJeopardy'] as const) {
      const { clues, doubleTiles } = game[round];
      const values = round === 'opening' ? [200, 400, 600, 800] : [400, 800, 1200, 1600];
      expect(clues).toHaveLength(12);
      expect(new Set(doubleTiles).size).toBe(round === 'opening' ? 1 : 2);
      for (const tile of doubleTiles) expect(clues[tile]).toBeDefined();
      for (const category of new Set(clues.map(c => c.category))) {
        expect(categories.has(category)).toBe(false);
        categories.add(category);
        expect(clues.filter(c => c.category === category).map(c => c.value)).toEqual(values);
      }
      prompts.push(...clues.map(c => c.prompt));
    }
    prompts.push(game.final.prompt);
  }
  expect(new Set(prompts).size).toBe(prompts.length);
});

it('offers eight full games before a rematch repeats a category or final clue', () => {
  let index = 3;
  const seen = new Set<string>();
  for (let replay = 0; replay < 8; replay++) {
    const episode = jeopardyBoards[index];
    const categories = new Set([...episode.opening.clues, ...episode.doubleJeopardy.clues].map(clue => clue.category));
    expect(categories.size).toBe(6);
    for (const name of [...categories, episode.final.category]) {
      expect(seen.has(name)).toBe(false);
      seen.add(name);
    }
    index = nextPackIndex(packs, packs[index]);
  }
  expect(seen.size).toBe(56);
});
