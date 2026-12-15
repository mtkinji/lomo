import { useEffect, useReducer, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/src/ui/HapticPressable';
import { activeJeopardyBoard, finalClueValue, createJeopardy, doubleLimit, jeopardyReducer, winners } from '../../domain/jeopardy';
import type { JeopardyEpisode } from '../../domain/jeopardyBoards';
import { loadJeopardyPack, type JeopardyPack } from '../../domain/jeopardyPacks';
import { gamesTheme } from '../../theme/gamesTheme';
import { GameButton } from '../../ui/GameButton';
import { JeopardyCard, jeopardyColors } from './JeopardyCard';

import { JeopardyAnswerEntry } from './JeopardyAnswerEntry';

export function JeopardyGame({ players }: { players: string[] }) {
  const [pack, setPack] = useState<JeopardyPack | null>(null);
  const [request, setRequest] = useState<{ previous?: string }>({});
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    loadJeopardyPack(request.previous).then(next => { if (active) setPack(next); })
      .catch(() => { if (active) setError('Connect to download a Jeopardy game, then try again.'); });
    return () => { active = false; };
  }, [request]);
  if (!pack) return <View style={styles.table}>
    <Text accessibilityLiveRegion="polite" style={styles.hint}>{error || 'Opening your game…'}</Text>
    {Boolean(error) && <GameButton onPress={() => setRequest({ ...request })}>Try again</GameButton>}
  </View>;
  return <JeopardyTable players={players} episode={pack.episode} onReplay={() => {
    setPack(null);
    setRequest({ previous: pack.id });
  }} />;
}

export function JeopardyTable({ players, episode, onReplay }: { players: string[]; episode: JeopardyEpisode; onReplay: () => void }) {
  const [game, dispatch] = useReducer(jeopardyReducer, players.length, count => createJeopardy(count, episode));
  const { turn, scores, picker } = game;
  const board = activeJeopardyBoard(game);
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
      case 'double': {
        const limit = doubleLimit(game);
        const amounts = [...new Set([100, Math.floor(limit / 2), limit])];
        return <>
          <JeopardyCard key="double" flipFrom={String(clue?.value)} eyebrow="DAILY DOUBLE" title={clue?.category}
            copy="Only the picker answers. Choose a wager before reading the clue." />
          <Text style={styles.title}>{players[picker]}’s wager</Text>
          <View style={styles.actions}>{amounts.map(amount =>
            <GameButton key={amount} tone="paper" accessibilityLabel={`Wager ${amount} points for ${players[picker]}`}
              onPress={() => dispatch({ type: 'stake', amount, player: picker })}>{amount}</GameButton>)}</View>
        </>;
      }
      case 'reading':
        return <>
          <JeopardyCard key={`clue-${turn.tile}`} flipFrom={!turn.tried.length ? String(turn.stake ?? clue?.value) : undefined} eyebrow={`${clue?.category} · ${turn.stake ?? clue?.value} points`} title={clue?.prompt} />
          {game.verdict && <Text accessibilityLiveRegion="polite" style={styles.title}>{players[game.verdict.player]} · {game.verdict.change} points</Text>}
          <Text style={styles.hint}>{turn.stake !== undefined ? `Only ${players[picker]} answers.` : 'Who’s answering?'} Select a player, then tap Speak answer.</Text>
          <View style={styles.actions}>{players.map((name, player) => {
            if (turn.tried.includes(player) || (turn.stake !== undefined && player !== picker)) return null;
            return <GameButton key={player} tone="paper" accessibilityLabel={`Call on ${name}`} onPress={() => dispatch({ type: 'call', player })}>{name}</GameButton>;
          })}</View>
          <GameButton tone="ghost" onPress={() => dispatch({ type: 'pass' })}>Nobody answers</GameButton>
        </>;
      case 'judging':
        return <>
          <JeopardyCard key="answering" eyebrow={clue?.category} title={clue?.prompt} />
          <JeopardyAnswerEntry key={turn.player} player={players[turn.player]} onAnswer={text => dispatch({ type: 'answer', text })} />
        </>;
      case 'resolved':
        return <>
          <JeopardyCard key="resolved" flipFrom={clue?.prompt} eyebrow={clue?.category} title={clue?.response}
            copy={game.verdict ? `${players[game.verdict.player]} · ${game.verdict.change > 0 ? '+' : ''}${game.verdict.change} points` : undefined} />
          <GameButton onPress={() => dispatch({ type: 'next' })}>{game.round === 'final' ? 'See final scores'
            : lastTile ? (secondRound ? 'Finish board' : 'Start Double Jeopardy') : 'Back to board'}</GameButton>
        </>;
      case 'finalChoice':
        return <>
          <JeopardyCard eyebrow="FINAL JEOPARDY" title={episode.final.category}
            copy={`One shared clue for ${finalClueValue.toLocaleString()} points. Anyone can answer. A miss costs the same and opens the clue to the others.`} />
          <GameButton tone="turmeric" onPress={() => dispatch({ type: 'playFinal' })}>Play final clue</GameButton>
          <GameButton tone="ghost" onPress={() => dispatch({ type: 'skipFinal' })}>Finish with current scores</GameButton>
        </>;
      case 'finished': {
        const leaders = winners(game);
        const names = leaders.map(index => players[index]).join(' & ');
        return <>
          <JeopardyCard eyebrow="FINAL SCORES" title={leaders.length === 1 ? `${names} wins!` : `${names} tie!`}
            copy={`${scores[leaders[0]]} points`} />
          <GameButton onPress={onReplay}>Play another board</GameButton>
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

const { colors, type } = gamesTheme;
const styles = StyleSheet.create({
  table: { width: '100%', maxWidth: 820, alignSelf: 'center', gap: 14 },
  roundTitle: { textAlign: 'center', fontFamily: type.display, color: jeopardyColors.header, fontSize: 20 },
  title: { textAlign: 'center', fontFamily: type.display, color: colors.ink, fontSize: 25 },
  hint: { textAlign: 'center', fontFamily: type.body, color: colors.ink, fontSize: 16 },
  board: { flexDirection: 'row', gap: 3, padding: 4, borderRadius: 5, backgroundColor: jeopardyColors.frame },
  column: { flex: 1, gap: 3 },
  category: { flexGrow: 1, minHeight: 56, justifyContent: 'center', paddingHorizontal: 4, backgroundColor: jeopardyColors.header, borderTopWidth: 2, borderColor: jeopardyColors.edge },
  categoryText: { fontFamily: type.display, color: jeopardyColors.white, textTransform: 'uppercase', fontSize: 15, textAlign: 'center' },
  tile: { minHeight: 54, justifyContent: 'center', borderTopWidth: 1, borderColor: jeopardyColors.edge, backgroundColor: jeopardyColors.face, paddingVertical: 6 },
  tileValue: { textAlign: 'center', fontFamily: type.display, color: jeopardyColors.gold, fontSize: 29, textShadowColor: jeopardyColors.frame, textShadowOffset: { width: 1, height: 2 }, textShadowRadius: 1, fontVariant: ['tabular-nums'] },
  played: { backgroundColor: jeopardyColors.spent, borderColor: jeopardyColors.spent },
  playedValue: { color: jeopardyColors.silver, fontSize: 18 },
  pressed: { opacity: 0.75 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' },
  scores: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  score: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 9, borderRadius: 4, borderBottomWidth: 3, borderColor: jeopardyColors.edge, backgroundColor: jeopardyColors.frame, paddingHorizontal: 13, paddingVertical: 8 },
  name: { flexShrink: 1, color: jeopardyColors.white, fontFamily: type.body, fontSize: 14 },
  total: { color: jeopardyColors.gold, fontFamily: type.display, fontSize: 19, fontVariant: ['tabular-nums'] },
});
