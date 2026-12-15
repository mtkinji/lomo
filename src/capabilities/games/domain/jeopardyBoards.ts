type Entry = [prompt: string, response: string];

function category(category: string, entries: [Entry, Entry, Entry, Entry]) {
  return entries.map(([prompt, response], index) => ({ category, value: 200 * (index + 1), prompt, response }));
}

export const jeopardyBoards = [
  {
    clues: [
      ...category('Night sky', [
        ['This nearby star makes a shadow follow you on a sunny day.', 'What is the Sun?'],
        ['When this rocky neighbor slips between Earth and the Sun, we can see a solar eclipse.', 'What is the Moon?'],
        ['The Big Dipper forms part of this “Great Bear” constellation.', 'What is Ursa Major?'],
        ['This pole star appears almost still as the northern sky turns around it.', 'What is Polaris (the North Star)?'],
      ]),
      ...category('Animal tricks', [
        ['When danger comes close, this prickly little mammal can roll into a ball.', 'What is a hedgehog?'],
        ['This eight-armed sea animal can disappear behind a cloud of ink.', 'What is an octopus?'],
        ['A honeybee tells its sisters where food is by doing this back-and-forth dance.', 'What is the waggle dance?'],
        ['A tadpole grows legs and loses its tail in this kind of transformation.', 'What is metamorphosis?'],
      ]),
      ...category('Word play', [
        ['Swap the first letter in “cat” to name something worn on your head.', 'What is a hat?'],
        ['Read “stressed” backward and you get this sweet ending to a meal, in the plural.', 'What are desserts?'],
        ['Two words that sound alike, such as “flour” and “flower,” are called these.', 'What are homophones?'],
        ['“Listen” becomes “silent” when you rearrange its letters, making one of these.', 'What is an anagram?'],
      ]),
    ],
    doubleTile: 6,
    final: {
      category: 'On the map',
      prompt: 'At the point marked 0 degrees latitude and 0 degrees longitude, you would be floating in this ocean.',
      response: 'What is the Atlantic Ocean?',
    },
  },
  {
    clues: [
      ...category('Kitchen lab', [
        ['Pop a tray of water in the freezer and you get cubes of this.', 'What is ice?'],
        ['This gas makes the bubbles that puff up a loaf of yeast bread.', 'What is carbon dioxide?'],
        ['A whisk helps egg yolk hold oil and lemon juice together in this sandwich spread.', 'What is mayonnaise?'],
        ['Sugar heated until it melts and turns amber has undergone this browning process.', 'What is caramelization?'],
      ]),
      ...category('Music makers', [
        ['This keyboard instrument hides hammers that strike strings when you press its keys.', 'What is a piano?'],
        ['A sliding tube lets a player change the pitch of this brass instrument.', 'What is a trombone?'],
        ['Moving the tonic from one C to the next higher C takes you up this interval.', 'What is an octave?'],
        ['A composer writes this Italian word to ask musicians to get gradually louder.', 'What is crescendo?'],
      ]),
      ...category('Ancient worlds', [
        ['The Great Pyramid of Giza stands in this country.', 'What is Egypt?'],
        ['People in this ancient Italian city lived in the shadow of Vesuvius until its eruption in AD 79 buried their streets. Its name begins with P.', 'What is Pompeii?'],
        ['The Incas built Machu Picchu high in this South American mountain range.', 'What are the Andes?'],
        ['Ancient scribes pressed wedges into clay to make this writing system.', 'What is cuneiform?'],
      ]),
    ],
    doubleTile: 10,
    final: {
      category: 'Book friends',
      prompt: 'In a book by A. A. Milne, Christopher Robin plays with this honey-loving bear in the Hundred Acre Wood.',
      response: 'Who is Winnie-the-Pooh?',
    },
  },
];
