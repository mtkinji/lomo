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
  const opened = clue(first(), board.doubleTile);
  expect(opened.turn.phase).toBe('double');
  expect(act(opened, { type: 'stake', player: 1, amount: 200 })).toBe(opened);
  expect(act(opened, { type: 'stake', player: 0, amount: 10000 })).toBe(opened);
  const reading = act(opened, { type: 'stake', player: 0, amount: 800 });
  expect(call(reading, 1)).toBe(reading);
  const scored = judge(call(reading, 0), false);
  expect(scored.scores).toEqual([-800, 0]);
  expect(scored.turn.phase).toBe('resolved');
});

function lastClue(scores: number[]) {
  const s = { ...first(), scores, used: jeopardyBoards[0].clues.slice(1).map((_, i) => i + 1) };
  return next(act(clue(s), { type: 'pass' }));
}

it('locks eligible wagers before the final clue and judges each seat exactly once', () => {
  let s = lastClue([400, 200, -200]);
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
  const s = lastClue([0, -200]);
  expect(s.turn.phase).toBe('finished');
  expect(winners(s)).toEqual([0]);
  const replay = act(s, { type: 'replay' });
  expect(replay.board).not.toBe(s.board);
  expect(replay.scores).toEqual([0, 0]);
  expect(replay.used).toEqual([]);
});

it('provides twelve distinct clues and a different final for each board', () => {
  const prompts = jeopardyBoards.flatMap(b => [b.final.prompt, ...b.clues.map(c => c.prompt)]);
  expect(new Set(prompts).size).toBe(prompts.length);
  for (const b of jeopardyBoards) {
    expect(b.clues).toHaveLength(12);
    expect(b.clues[b.doubleTile]).toBeDefined();
    for (const category of new Set(b.clues.map(c => c.category))) {
      expect(b.clues.filter(c => c.category === category).map(c => c.value)).toEqual([200, 400, 600, 800]);
    }
  }
});
