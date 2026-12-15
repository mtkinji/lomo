import { createJeopardy, jeopardyReducer as act, winners, type JeopardyState } from '../jeopardy';
import { jeopardyBoards } from '../jeopardyBoards';

const first = () => createJeopardy(2);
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

function lastClue(scores: number[], round: JeopardyState['round'] = 'opening') {
  const used = jeopardyBoards[0][round].clues.slice(1).map((_, i) => i + 1);
  const s = { ...createJeopardy(scores.length), scores, used, round };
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
  let s = next(judge(call(clue(createJeopardy(3)), 1), true));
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

it('locks eligible wagers before the final clue and judges each seat exactly once', () => {
  let s = lastClue([400, 200, -200], 'doubleJeopardy');
  expect(s.turn.phase).toBe('wagers');
  expect(act(s, { type: 'stake', player: 2, amount: 0 })).toBe(s);
  expect(act(s, { type: 'stake', player: 0, amount: 401 })).toBe(s);
  s = act(s, { type: 'stake', player: 0, amount: 200 });
  expect(act(s, { type: 'stake', player: 0, amount: 0 })).toBe(s);
  s = act(s, { type: 'stake', player: 1, amount: 0 });
  expect(s.turn.phase).toBe('final');
  s = act(s, { type: 'revealFinal' });
  s = act(s, { type: 'judgeFinal', player: 0, correct: false });
  expect(act(s, { type: 'judgeFinal', player: 0, correct: true })).toBe(s);
  s = act(s, { type: 'judgeFinal', player: 1, correct: true });
  expect(s.turn.phase).toBe('finished');
  expect(winners(s)).toEqual([0, 1]);
  expect(s.scores).toEqual([200, 200, -200]);
});

it('finishes with no eligible wagers and replays on a fresh board with zero scores', () => {
  const s = lastClue([0, -200], 'doubleJeopardy');
  expect(s.turn.phase).toBe('finished');
  expect(winners(s)).toEqual([0]);
  const replay = act(s, { type: 'replay' });
  expect(replay.board).not.toBe(s.board);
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
