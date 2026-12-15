import type { JeopardyEpisode } from './jeopardyBoards';

import { matchesJeopardyAnswer } from './jeopardyAnswers';

type OpenClue = { tile: number; tried: number[]; stake?: number };
type Turn =
  | { phase: 'board' | 'finalChoice' | 'finished' }
  | { phase: 'double' | 'resolved'; tile: number }
  | ({ phase: 'reading' } & OpenClue)
  | ({ phase: 'judging'; player: number } & OpenClue);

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
  | { type: 'call'; player: number }
  | { type: 'judge'; correct: boolean }
  | { type: 'stake'; player: number; amount: number }
  | { type: 'answer'; text: string }
  | { type: 'next' | 'pass' | 'playFinal' | 'skipFinal' };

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
      return { ...state, verdict: undefined, turn: board.doubleTiles.includes(tile) ? { phase: 'double', tile } : { phase: 'reading', tile, tried: [] } };
    }
    case 'call': {
      const { player } = action;
      if (turn.phase !== 'reading' || scores[player] === undefined || turn.tried.includes(player)) return state;
      if (turn.stake !== undefined && player !== picker) return state;
      return { ...state, turn: { ...turn, phase: 'judging', player } };
    }
    case 'answer': {
      if (turn.phase !== 'judging' || !action.text.trim()) return state;
      const clue = board.clues[turn.tile];
      return jeopardyReducer(state, { type: 'judge', correct: matchesJeopardyAnswer(clue.response, action.text, clue.accepted) });
    }
    case 'judge': {
      if (turn.phase !== 'judging') return state;
      const { player, tried, stake, tile } = turn;
      const value = stake ?? board.clues[tile].value;
      const rebound = !action.correct && stake === undefined && tried.length + 1 < scores.length;
      return {
        ...state, scores: adjust(scores, player, action.correct ? value : -value),
        verdict: { player, change: action.correct ? value : -value },
        lastCorrectClueIndex: action.correct && state.round === 'opening'
          ? state.lastCorrectClueIndex.map((count, index) => index === player ? state.used.length : count)
          : state.lastCorrectClueIndex,
        picker: action.correct ? player : picker,
        turn: rebound ? { phase: 'reading', tile, tried: [...tried, player] } : { phase: 'resolved', tile },
      };
    }
    case 'pass':
      if (turn.phase !== 'reading') return state;
      return { ...state, scores: adjust(scores, picker, -(turn.stake ?? 0)), verdict: turn.stake ? { player: picker, change: -turn.stake } : undefined, turn: { phase: 'resolved', tile: turn.tile } };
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
        return { ...state, turn: { phase: 'reading', tile: turn.tile, tried: [], stake: amount } };
      }
      return state;
    }
    case 'playFinal':
      return turn.phase === 'finalChoice'
        ? { ...state, round: 'final', used: [], verdict: undefined, turn: { phase: 'reading', tile: 0, tried: [] } }
        : state;
    case 'skipFinal':
      return turn.phase === 'finalChoice' ? { ...state, turn: { phase: 'finished' } } : state;

  }
}
