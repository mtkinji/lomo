import { matchesJeopardyAnswer as matches } from '../jeopardyAnswers';

it.each([
  ['What is the Sun?', 'the sun'],
  ['What is the Sun?', "What's the SUN?"],
  ['What is Polaris (the North Star)?', 'what is the north star'],
  ['What is a hind foot (or hind leg)?', 'hind leg'],
  ['Who is Winnie-the-Pooh?', 'Winnie the Pooh'],
  ['What is 45 degrees?', 'forty-five degrees'],
  ['What is eighty?', '80'],
  ['What is a cube?', 'a cube'],

])('accepts %s spoken as %s', (answer, transcript) => expect(matches(answer, transcript)).toBe(true));

it('accepts alternative responses curated in the downloaded pack', () => {
  expect(matches('What is the Atlantic Ocean?', 'Atlantic', ['Atlantic'])).toBe(true);
});

it.each(['Sunday', 'sun or moon', '', 'what is', 'not the sun'])('declines an unrelated or empty transcript %s', text => {
  expect(matches('What is the Sun?', text)).toBe(false);
});
