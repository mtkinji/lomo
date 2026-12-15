import { useReducer } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/src/ui/HapticPressable';
import { createJeopardy, doubleLimit, jeopardyReducer, winners } from '../../domain/jeopardy';
import { jeopardyBoards } from '../../domain/jeopardyBoards';
import { gamesTheme } from '../../theme/gamesTheme';
import { GameButton } from '../../ui/GameButton';
import { PlayCard } from './ConnectionGameFrame';

export function JeopardyGame({ players }: { players: string[] }) {
  const [game, dispatch] = useReducer(jeopardyReducer, players.length, createJeopardy);
  const { turn, scores, picker } = game;
  const episode = jeopardyBoards[game.board];
  const board = episode[game.round];
  const secondRound = game.round === 'doubleJeopardy';
  const lastTile = game.used.length + 1 === board.clues.length;
  const clue = 'tile' in turn ? board.clues[turn.tile] : null;

  function stage() {
    switch (turn.phase) {
      case 'board':
        return <>
          {secondRound && <Text accessibilityRole="header" style={styles.roundTitle}>Double Jeopardy</Text>}
          <Text accessibilityRole="header" style={styles.title}>{players[picker]} picks</Text>
          <View style={styles.board}>
            {[...new Set(board.clues.map(c => c.category))].map(category =>
              <View key={category} style={styles.column}>
                <View style={styles.category}><Text style={styles.categoryText}>{category}</Text></View>
                {board.clues.map((item, tile) => {
                  if (item.category !== category) return null;
                  const used = game.used.includes(tile);
                  return <Pressable
                    key={tile}
                    accessibilityRole="button"
                    accessibilityLabel={`${category}, ${item.value} points${used ? ', played' : ''}`}
                    accessibilityState={{ disabled: used }}
                    disabled={used}
                    onPress={() => dispatch({ type: 'pick', tile })}
                    style={({ pressed }) => [styles.tile, used && styles.played, pressed && styles.pressed]}
                  ><Text style={[styles.tileValue, used && styles.playedValue]}>{used ? '✓' : item.value}</Text></Pressable>;
                })}
              </View>)}
          </View>
          {game.used.length === 0 && <Text style={styles.hint}>{secondRound
            ? 'Clues are worth double. Two Daily Doubles are hidden on this board.'
            : 'One person hosts. Pick a category and value, then raise a hand to answer in the form of a question.'}</Text>}
        </>;
      case 'double':
      case 'wagers': {
        const daily = turn.phase === 'double';
        const player = daily ? picker : scores.findIndex((score, index) => score > 0 && game.wagers[index] === null);
        const limit = daily ? doubleLimit(game) : scores[player];
        const amounts = [...new Set([daily ? 100 : 0, Math.floor(limit / 2), limit])];
        return <>
          <PlayCard eyebrow={daily ? 'DAILY DOUBLE' : 'FINAL JEOPARDY'} title={daily ? clue?.category : episode.final.category}
            copy={daily ? 'Only the picker answers this one. Choose your wager before reading the clue.' : 'Players with positive scores each lock in a wager before the clue.'} />
          <Text style={styles.title}>{players[player]}’s wager</Text>
          <View style={styles.actions}>{amounts.map(amount =>
            <GameButton key={amount} tone="paper" accessibilityLabel={`Wager ${amount} points for ${players[player]}`}
              onPress={() => dispatch({ type: 'stake', amount, player })}>{amount}</GameButton>)}</View>
        </>;
      }
      case 'reading':
        return <>
          <PlayCard eyebrow={`${clue?.category} · ${turn.stake ?? clue?.value} points`} title={clue?.prompt} />
          <Text style={styles.hint}>{turn.stake !== undefined ? `Only ${players[picker]} answers.` : 'Call on a player.'} After they answer, face the phone toward you and tap their name to check.</Text>
          <View style={styles.actions}>{players.map((name, player) => {
            if (turn.tried.includes(player) || (turn.stake !== undefined && player !== picker)) return null;
            return <GameButton key={player} tone="paper" accessibilityLabel={`Call on ${name}`} onPress={() => dispatch({ type: 'call', player })}>{name}</GameButton>;
          })}</View>
          <GameButton tone="ghost" onPress={() => dispatch({ type: 'pass' })}>Nobody answers</GameButton>
        </>;
      case 'judging':
        return <>
          <PlayCard eyebrow="HOST’S ANSWER KEY" title={clue?.response} copy={`Did ${players[turn.player]} get it?`} />
          <Judgment onJudge={correct => dispatch({ type: 'judge', correct })} />
        </>;
      case 'resolved':
        return <>
          <PlayCard eyebrow={clue?.category} title={clue?.response} />
          <GameButton onPress={() => dispatch({ type: 'next' })}>{lastTile && !secondRound ? 'Start Double Jeopardy' : lastTile ? 'Finish board' : 'Back to board'}</GameButton>
        </>;
      case 'final':
        return <>
          <PlayCard eyebrow={`FINAL JEOPARDY · ${episode.final.category}`} title={episode.final.prompt}
            copy="Have each finalist write down an answer or quietly tell the host. Reveal once everyone has answered." />
          <GameButton onPress={() => dispatch({ type: 'revealFinal' })}>Reveal final response</GameButton>
        </>;
      case 'judgingFinal': {
        const player = game.wagers.findIndex(amount => amount !== null);
        return <>
          <PlayCard eyebrow="FINAL RESPONSE" title={episode.final.response} copy={`Did ${players[player]} get it? Wagered ${game.wagers[player]} points.`} />
          <Judgment onJudge={correct => dispatch({ type: 'judgeFinal', player, correct })} />
        </>;
      }
      case 'finished': {
        const leaders = winners(game);
        const names = leaders.map(index => players[index]).join(' & ');
        return <>
          <PlayCard eyebrow="FINAL SCORES" title={leaders.length === 1 ? `${names} wins!` : `${names} tie!`}
            copy={`${scores[leaders[0]]} points`} />
          <GameButton onPress={() => dispatch({ type: 'replay' })}>Play another board</GameButton>
        </>;
      }
    }
  }

  return <View style={styles.table}>
    {stage()}
    <View style={styles.scores}>{players.map((name, index) =>
      <View key={index} accessible accessibilityLabel={`${name}, ${scores[index]} points`} style={styles.score}>
        <Text style={styles.name}>{name}</Text><Text style={styles.total}>{scores[index]}</Text>
      </View>)}</View>
  </View>;
}

function Judgment({ onJudge }: { onJudge: (correct: boolean) => void }) {
  return <View style={styles.actions}>
    <GameButton tone="turmeric" onPress={() => onJudge(true)}>Correct</GameButton>
    <GameButton tone="paper" onPress={() => onJudge(false)}>Incorrect</GameButton>
  </View>;
}

const { colors, type } = gamesTheme;
const styles = StyleSheet.create({
  table: { width: '100%', maxWidth: 820, alignSelf: 'center', gap: 14 },
  roundTitle: { textAlign: 'center', fontFamily: type.display, color: colors.felt, fontSize: 20 },
  title: { textAlign: 'center', fontFamily: type.display, color: colors.ink, fontSize: 25 },
  hint: { textAlign: 'center', fontFamily: type.body, color: colors.ink, fontSize: 16 },
  board: { flexDirection: 'row', gap: 5, padding: 6, borderRadius: 18, backgroundColor: colors.feltDark },
  column: { flex: 1, gap: 5 },
  category: { flexGrow: 1, minHeight: 52, justifyContent: 'center', paddingHorizontal: 3 },
  categoryText: { fontFamily: type.display, color: colors.paper, fontSize: 16, textAlign: 'center' },
  tile: { minHeight: 48, justifyContent: 'center', borderRadius: 9, backgroundColor: colors.feltLight, paddingVertical: 6 },
  tileValue: { textAlign: 'center', fontFamily: type.display, color: colors.turmeric, fontSize: 25, fontVariant: ['tabular-nums'] },
  played: { backgroundColor: colors.felt },
  playedValue: { color: colors.paper, fontSize: 18 },
  pressed: { opacity: 0.75 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' },
  scores: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  score: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 7, borderRadius: 14, backgroundColor: colors.paper, paddingHorizontal: 12, paddingVertical: 6 },
  name: { flexShrink: 1, color: colors.ink, fontFamily: type.body, fontSize: 14 },
  total: { color: colors.felt, fontFamily: type.display, fontSize: 19, fontVariant: ['tabular-nums'] },
});
