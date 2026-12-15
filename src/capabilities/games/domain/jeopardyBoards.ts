type ResponseCard = { category: string; prompt: string; response: string; accepted?: string[] };
type Clue = ResponseCard & { value: number };
type Round = { clues: Clue[]; doubleTiles: number[] };
export type JeopardyEpisode = { opening: Round; doubleJeopardy: Round; final: ResponseCard };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function card(value: unknown): value is ResponseCard {
  return record(value) && ['category', 'prompt', 'response'].every(key => typeof value[key] === 'string' && value[key].trim().length > 0)
    && (value.accepted === undefined || (Array.isArray(value.accepted) && value.accepted.every(alias => typeof alias === 'string')));
}

function round(value: unknown, base: number, doubles: number): value is Round {
  if (!record(value) || !Array.isArray(value.clues) || value.clues.length !== 12 || !Array.isArray(value.doubleTiles)) return false;
  if (value.doubleTiles.length !== doubles || new Set(value.doubleTiles).size !== doubles
    || !value.doubleTiles.every(tile => Number.isInteger(tile) && tile >= 0 && tile < 12)) return false;
  const categories = new Map<string, Set<number>>();
  for (const clue of value.clues) {
    if (!card(clue) || !('value' in clue) || typeof clue.value !== 'number' || ![base, base * 2, base * 3, base * 4].includes(clue.value)) return false;
    const values = categories.get(clue.category) ?? new Set();
    values.add(clue.value);
    categories.set(clue.category, values);
  }
  return categories.size === 3 && [...categories.values()].every(values => values.size === 4);
}

export function isJeopardyEpisode(value: unknown): value is JeopardyEpisode {
  return record(value) && round(value.opening, 200, 1) && round(value.doubleJeopardy, 400, 2) && card(value.final);
}
