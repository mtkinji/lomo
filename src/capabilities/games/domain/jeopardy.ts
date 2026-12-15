import { jeopardyBoards } from './jeopardyBoards';

type OpenClue = { tile: number; tried: number[]; stake?: number };
type Turn =
  | { phase: 'board' | 'wagers' | 'final' | 'judgingFinal' | 'finished' }
  | { phase: 'double' | 'resolved'; tile: number }
  | ({ phase: 'reading' } & OpenClue)
  | ({ phase: 'judging'; player: number } & OpenClue);

export type JeopardyState = {
  board: number;
  round: 'opening' | 'doubleJeopardy';
  lastCorrectClueIndex: number[];
  used: number[];
  picker: number;
  scores: number[];
  wagers: (number | null)[];
  turn: Turn;
};

type Action =
  | { type: 'pick'; tile: number }
  | { type: 'call'; player: number }
  | { type: 'judge'; correct: boolean }
  | { type: 'stake'; player: number; amount: number }
  | { type: 'judgeFinal'; player: number; correct: boolean }
  | { type: 'next' | 'pass' | 'revealFinal' | 'replay' };

export function createJeopardy(players: number, board = 0): JeopardyState {
  return {
    board, round: 'opening', lastCorrectClueIndex: Array(players).fill(-1), used: [], picker: 0, scores: Array(players).fill(0),
    wagers: Array(players).fill(null), turn: { phase: 'board' },
  };
}

export function winners(state: JeopardyState) {
  const high = Math.max(...state.scores);
  return state.scores.flatMap((score, player) => score === high ? [player] : []);
}

export function doubleLimit(state: JeopardyState) {
  return Math.max(state.scores[state.picker], ...jeopardyBoards[state.board][state.round].clues.map(c => c.value));
}

function adjust(scores: number[], player: number, change: number) {
  return scores.map((score, index) => index === player ? score + change : score);
}

export function jeopardyReducer(state: JeopardyState, action: Action): JeopardyState {
  const { turn, scores, wagers, picker } = state;
  const board = jeopardyBoards[state.board][state.round];
  switch (action.type) {
    case 'pick': {
      const { tile } = action;
      if (turn.phase !== 'board' || !board.clues[tile] || state.used.includes(tile)) return state;
      return { ...state, turn: board.doubleTiles.includes(tile) ? { phase: 'double', tile } : { phase: 'reading', tile, tried: [] } };
    }
    case 'call': {
      const { player } = action;
      if (turn.phase !== 'reading' || scores[player] === undefined || turn.tried.includes(player)) return state;
      if (turn.stake !== undefined && player !== picker) return state;
      return { ...state, turn: { ...turn, phase: 'judging', player } };
    }
    case 'judge': {
      if (turn.phase !== 'judging') return state;
      const { player, tried, stake, tile } = turn;
      const value = stake ?? board.clues[tile].value;
      const rebound = !action.correct && stake === undefined && tried.length + 1 < scores.length;
      return {
        ...state, scores: adjust(scores, player, action.correct ? value : -value),
        lastCorrectClueIndex: action.correct && state.round === 'opening'
          ? state.lastCorrectClueIndex.map((count, index) => index === player ? state.used.length : count)
          : state.lastCorrectClueIndex,
        picker: action.correct ? player : picker,
        turn: rebound ? { phase: 'reading', tile, tried: [...tried, player] } : { phase: 'resolved', tile },
      };
    }
    case 'pass':
      if (turn.phase !== 'reading') return state;
      return { ...state, scores: adjust(scores, picker, -(turn.stake ?? 0)), turn: { phase: 'resolved', tile: turn.tile } };
    case 'next': {
      if (turn.phase !== 'resolved') return state;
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
      return { ...state, used, turn: { phase: scores.some(s => s > 0) ? 'wagers' : 'finished' } };
    }
    case 'stake': {
      const { player, amount } = action;
      if (!Number.isInteger(amount)) return state;
      if (turn.phase === 'double' && player === picker && amount >= 1 && amount <= doubleLimit(state)) {
        return { ...state, turn: { phase: 'reading', tile: turn.tile, tried: [], stake: amount } };
      }
      if (turn.phase !== 'wagers' || !(scores[player] > 0) || wagers[player] !== null || amount < 0 || amount > scores[player]) return state;
      const locked = wagers.map((wager, index) => index === player ? amount : wager);
      const waiting = scores.some((score, index) => score > 0 && locked[index] === null);
      return { ...state, wagers: locked, turn: { phase: waiting ? 'wagers' : 'final' } };
    }
    case 'revealFinal':
      return turn.phase === 'final' ? { ...state, turn: { phase: 'judgingFinal' } } : state;
    case 'judgeFinal': {
      const { player, correct } = action;
      const wager = wagers[player];
      if (turn.phase !== 'judgingFinal' || wager == null) return state;
      const remaining = wagers.map((amount, index) => index === player ? null : amount);
      return {
        ...state, scores: adjust(scores, player, correct ? wager : -wager), wagers: remaining,
        turn: { phase: remaining.some(amount => amount !== null) ? 'judgingFinal' : 'finished' },
      };
    }
    case 'replay':
      return turn.phase === 'finished' ? createJeopardy(scores.length, (state.board + 1) % jeopardyBoards.length) : state;
  }
}
