type Entry = [prompt: string, response: string];

type Category = [name: string, entries: [Entry, Entry, Entry, Entry]];

function round(baseValue: number, doubleTiles: number[], categories: Category[]) {
  const clues = categories.flatMap(([category, entries]) =>
    entries.map(([prompt, response], index) => ({ category, value: baseValue * (index + 1), prompt, response })),
  );
  return { clues, doubleTiles };
}

export const jeopardyBoards = [
  {
    opening: round(200, [6], [
      ['Night sky', [
        ['This nearby star makes a shadow follow you on a sunny day.', 'What is the Sun?'],
        ['When this rocky neighbor slips between Earth and the Sun, we can see a solar eclipse.', 'What is the Moon?'],
        ['The Big Dipper forms part of this “Great Bear” constellation.', 'What is Ursa Major?'],
        ['This pole star appears almost still as the northern sky turns around it.', 'What is Polaris (the North Star)?'],
      ]],
      ['Animal tricks', [
        ['When danger comes close, this prickly little mammal can roll into a ball.', 'What is a hedgehog?'],
        ['This eight-armed sea animal can disappear behind a cloud of ink.', 'What is an octopus?'],
        ['A honeybee tells its sisters where food is by doing this back-and-forth dance.', 'What is the waggle dance?'],
        ['A tadpole grows legs and loses its tail in this kind of transformation.', 'What is metamorphosis?'],
      ]],
      ['Word play', [
        ['Swap the first letter in “cat” to name something worn on your head.', 'What is a hat?'],
        ['Read “stressed” backward and you get this sweet ending to a meal, in the plural.', 'What are desserts?'],
        ['Two words that sound alike, such as “flour” and “flower,” are called these.', 'What are homophones?'],
        ['“Listen” becomes “silent” when you rearrange its letters, making one of these.', 'What is an anagram?'],
      ]],
    ]),
    doubleJeopardy: round(400, [2, 10], [
      ['Deep blue', [
        ['A blue whale has to surface to breathe through these openings on top of its head.', 'What are blowholes?'],
        ['In its forests off the California coast, this giant brown seaweed grows toward the sunlight.', 'What is kelp?'],
        ['Reef-building colonies may look like stone, but each one is built by tiny animals called these.', 'What are coral polyps?'],
        ['Named for the islands just west of it, this Pacific trench contains Challenger Deep.', 'What is the Mariana Trench?'],
      ]],
      ['Shape up', [
        ['A stop sign has eight sides, making it one of these shapes.', 'What is an octagon?'],
        ['Cut a square along one diagonal. Each triangle has a 90-degree angle and two angles of this many degrees.', 'What is 45 degrees?'],
        ['This solid has six square faces and twelve edges. Many game dice are shaped like one.', 'What is a cube?'],
        ['Divide any circle’s circumference by its diameter and you get this number.', 'What is pi?'],
      ]],
      ['On stage', [
        ['When the lights go down, this fabric barrier may rise to reveal the actors.', 'What is the curtain?'],
        ['An actor waiting just offstage at either side of the set is waiting in these.', 'What are the wings?'],
        ['If the lead actor is ill, this performer has rehearsed the part and can step in.', 'Who is the understudy?'],
        ['In this kind of speech, a character alone onstage speaks their private thoughts aloud.', 'What is a soliloquy?'],
      ]],
    ]),
    final: {
      category: 'On the map',
      prompt: 'At the point marked 0 degrees latitude and 0 degrees longitude, you would be floating in this ocean.',
      response: 'What is the Atlantic Ocean?',
    },
  },
  {
    opening: round(200, [10], [
      ['Kitchen lab', [
        ['Pop a tray of water in the freezer and you get cubes of this.', 'What is ice?'],
        ['This gas makes the bubbles that puff up a loaf of yeast bread.', 'What is carbon dioxide?'],
        ['A whisk helps egg yolk hold oil and lemon juice together in this sandwich spread.', 'What is mayonnaise?'],
        ['Sugar heated until it melts and turns amber has undergone this browning process.', 'What is caramelization?'],
      ]],
      ['Music makers', [
        ['This keyboard instrument hides hammers that strike strings when you press its keys.', 'What is a piano?'],
        ['A sliding tube lets a player change the pitch of this brass instrument.', 'What is a trombone?'],
        ['Moving the tonic from one C to the next higher C takes you up this interval.', 'What is an octave?'],
        ['A composer writes this Italian word to ask musicians to get gradually louder.', 'What is crescendo?'],
      ]],
      ['Ancient worlds', [
        ['The Great Pyramid of Giza stands in this country.', 'What is Egypt?'],
        ['People in this ancient Italian city lived in the shadow of Vesuvius until its eruption in AD 79 buried their streets. Its name begins with P.', 'What is Pompeii?'],
        ['The Incas built Machu Picchu high in this South American mountain range.', 'What are the Andes?'],
        ['Ancient scribes pressed wedges into clay to make this writing system.', 'What is cuneiform?'],
      ]],
    ]),
    doubleJeopardy: round(400, [3, 6], [
      ['Wild weather', [
        ['You see lightning before you hear this sound because light travels faster than sound.', 'What is thunder?'],
        ['On cold mornings, water vapor can form these ice crystals on grass and windows.', 'What is frost?'],
        ['A falling reading on this air-pressure instrument can signal an approaching storm.', 'What is a barometer?'],
        ['This line on a weather map connects places with equal air pressure.', 'What is an isobar?'],
      ]],
      ['Paper trail', [
        ['Fold a square of paper into a crane and you have practiced this Japanese art.', 'What is origami?'],
        ['In a library book, this alphabetical list at the back tells you which pages mention a subject.', 'What is the index?'],
        ['On a map, a tiny picture of a tent might mean a campground. This guide explains the symbols.', 'What is the legend (or key)?'],
        ['A faint design formed by variations in a sheet of paper’s thickness appears when you hold it up to the light.', 'What is a watermark?'],
      ]],
      ['In motion', [
        ['A seesaw is this simple machine, with a board balanced on a support.', 'What is a lever?'],
        ['This force between a bike’s brake pads and its rim slows the spinning wheel.', 'What is friction?'],
        ['A speedometer shows speed. Add the direction of travel and you have this quantity.', 'What is velocity?'],
        ['This property, described in Newton’s first law, keeps a puck gliding until a net force changes its motion.', 'What is inertia?'],
      ]],
    ]),
    final: {
      category: 'Book friends',
      prompt: 'In a book by A. A. Milne, Christopher Robin plays with this honey-loving bear in the Hundred Acre Wood.',
      response: 'Who is Winnie-the-Pooh?',
    },
  },
];
