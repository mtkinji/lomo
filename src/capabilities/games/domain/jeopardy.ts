import type { JeopardyEpisode } from './jeopardyBoards';

import { matchesJeopardyAnswer } from './jeopardyAnswers';

type Turn =
  | { phase: 'board' | 'finalChoice' | 'finished' }
  | { phase: 'double' | 'resolved'; tile: number }
  | { phase: 'judging'; tile: number; player: number; attempt: number; stake?: number };

export type JeopardyState = {
  episode: JeopardyEpisode;
  round: 'opening' | 'doubleJeopardy' | 'final';
  lastCorrectClueIndex: number[];
  used: number[];
  picker: number;
  scores: number[];
  verdict?: { player: number; change: number };
  turn: Turn;
};

type Action =
  | { type: 'pick'; tile: number }
  | { type: 'pass'; player: number }
  | { type: 'stake'; player: number; amount: number }
  | { type: 'answer'; player: number; text: string }
  | { type: 'next' | 'playFinal' | 'skipFinal' };

export function createJeopardy(players: number, episode: JeopardyEpisode): JeopardyState {
  return {
    episode, round: 'opening', lastCorrectClueIndex: Array(players).fill(-1), used: [], picker: 0, scores: Array(players).fill(0),
    turn: { phase: 'board' },
  };
}

export function winners(state: JeopardyState) {
  const high = Math.max(...state.scores);
  return state.scores.flatMap((score, player) => score === high ? [player] : []);
}

export const finalClueValue = 1600;

export function activeJeopardyBoard(state: JeopardyState) {
  const { episode } = state;
  if (state.round === 'final') return { clues: [{ ...episode.final, value: finalClueValue }], doubleTiles: [] as number[] };
  return episode[state.round];
}

export function doubleLimit(state: JeopardyState) {
  return Math.max(state.scores[state.picker], ...activeJeopardyBoard(state).clues.map(c => c.value));
}

function adjust(scores: number[], player: number, change: number) {
  return scores.map((score, index) => index === player ? score + change : score);
}

export function jeopardyReducer(state: JeopardyState, action: Action): JeopardyState {
  const { turn, scores, picker } = state;
  const board = activeJeopardyBoard(state);
  switch (action.type) {
    case 'pick': {
      const { tile } = action;
      if (turn.phase !== 'board' || !board.clues[tile] || state.used.includes(tile)) return state;
      return { ...state, verdict: undefined, turn: board.doubleTiles.includes(tile) ? { phase: 'double', tile } : { phase: 'judging', tile, player: picker, attempt: 1 } };
    }
    case 'pass':
    case 'answer': {
      if (turn.phase !== 'judging' || action.player !== turn.player) return state;
      if (action.type === 'answer' && !action.text.trim()) return state;
      const { player, stake, tile, attempt } = turn;
      const clue = board.clues[tile];
      const correct = action.type === 'answer' && matchesJeopardyAnswer(clue.response, action.text, clue.accepted);
      const value = stake ?? clue.value;
      const change = correct ? value : action.type === 'pass' ? -(stake ?? 0) : -value;
      const rebound = !correct && stake === undefined && attempt < scores.length;
      return {
        ...state, scores: change ? adjust(scores, player, change) : scores,
        verdict: change ? { player, change } : undefined,
        lastCorrectClueIndex: correct && state.round === 'opening'
          ? state.lastCorrectClueIndex.map((count, index) => index === player ? state.used.length : count)
          : state.lastCorrectClueIndex,
        picker: correct ? player : picker,
        turn: rebound
          ? { phase: 'judging', tile, player: (player + 1) % scores.length, attempt: attempt + 1 }
          : { phase: 'resolved', tile },
      };
    }
    case 'next': {
      if (turn.phase !== 'resolved') return state;
      if (state.round === 'final') return { ...state, turn: { phase: 'finished' } };
      const used = [...state.used, turn.tile];
      if (used.length < board.clues.length) return { ...state, used, turn: { phase: 'board' } };
      if (state.round === 'opening') {
        const lowest = Math.min(...scores);
        const first = scores.reduce((best, score, index) =>
          score === lowest && state.lastCorrectClueIndex[index] > state.lastCorrectClueIndex[best] ? index : best,
          scores.indexOf(lowest),
        );
        return { ...state, round: 'doubleJeopardy', picker: first, used: [], turn: { phase: 'board' } };
      }
      return { ...state, used, turn: { phase: 'finalChoice' } };
    }
    case 'stake': {
      const { player, amount } = action;
      if (!Number.isInteger(amount)) return state;
      if (turn.phase === 'double' && player === picker && amount >= 1 && amount <= doubleLimit(state)) {
        return { ...state, turn: { phase: 'judging', tile: turn.tile, player: picker, attempt: 1, stake: amount } };
      }
      return state;
    }
    case 'playFinal':
      return turn.phase === 'finalChoice'
        ? { ...state, round: 'final', used: [], verdict: undefined, turn: { phase: 'judging', tile: 0, player: picker, attempt: 1 } }
        : state;
    case 'skipFinal':
      return turn.phase === 'finalChoice' ? { ...state, turn: { phase: 'finished' } } : state;

  }
}
