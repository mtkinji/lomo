// The board response is also the answer key. Parentheses supply alternate names.
const numbers: Record<string, string> = {
  'one point six': '1.6', 'one hundred': '100', 'forty five': '45', 'twenty seven': '27',
  'twenty four': '24', 'twenty nine': '29', ninety: '90', eighty: '80', eleven: '11',
  one: '1', two: '2', four: '4', five: '5',
};
const spokenNumbers = new RegExp(`\\b(?:${Object.keys(numbers).join('|')})\\b`, 'g');

function normalize(text: string) {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '').replace(/[-–—]/g, ' ').replace(/\.(?!\d)|[^a-z0-9.\s]/g, ' ')
    .trim().replace(/\s+/g, ' ').replace(/^(?:(?:what|who|where) (?:is|are|was|were)|whats|whos|wheres)\s+/, '')
    .replace(/^(?:a|an|the)\s+/, '').replace(spokenNumbers, word => numbers[word]);
}

export function matchesJeopardyAnswer(response: string, transcript: string, accepted: string[] = []) {
  const heard = normalize(transcript);
  if (!heard) return false;
  if (accepted.some(alias => normalize(alias) === heard)) return true;
  return response.replace(/\?$/, '').split(/[()]/).map(part => normalize(part.trim().replace(/^or\s+/i, '')))
    .includes(heard);
}
