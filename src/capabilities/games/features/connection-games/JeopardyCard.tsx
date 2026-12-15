import { useEffect } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { gamesTheme } from '../../theme/gamesTheme';

export const jeopardyColors = {
  frame: '#10152E', face: '#183DB7', header: '#132D85', edge: '#5279ED',
  spent: '#182659', gold: '#FFD16A', silver: '#C5D4FF', white: '#FFFFFF',
};

type Props = {
  eyebrow?: string;
  title?: string;
  copy?: string;
  flipFrom?: string;
};

export function JeopardyCard({ eyebrow, title, copy, flipFrom }: Props) {
  const reduced = useReducedMotion();
  const flip = Boolean(flipFrom) && !reduced;
  const progress = useSharedValue(flip ? 0 : 1);
  useEffect(() => {
    if (!flip) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, {
      duration: 440, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.System,
    });
    return () => cancelAnimation(progress);
  }, [flip, progress]);
  const front = useAnimatedStyle(() => ({
    opacity: progress.value < 0.5 ? 1 : 0,
    transform: [{ perspective: 900 }, { rotateY: `${progress.value * 180}deg` }],
  }));
  const back = useAnimatedStyle(() => ({
    opacity: progress.value < 0.5 ? 0 : 1,
    transform: [{ perspective: 900 }, { rotateY: `${(progress.value - 1) * 180}deg` }],
  }));
  return <View style={styles.shell}>
    <Animated.View style={[styles.card, flip && back]}>
      <Text style={styles.label}>{eyebrow}</Text>
      <Text accessibilityRole="header" style={styles.clue}>{title}</Text>
      {copy && <Text style={styles.note}>{copy}</Text>}
    </Animated.View>
    {flip && <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.card, front]}>
      <Text style={styles.reverse}>{flipFrom}</Text>
    </Animated.View>}
  </View>;
}

const c = jeopardyColors;
const styles = StyleSheet.create({
  shell: { backgroundColor: c.frame, borderWidth: 4, borderColor: c.frame, borderRadius: 5 },
  card: { minHeight: 236, padding: 22, gap: 16, justifyContent: 'center', alignItems: 'center',
    backgroundColor: c.face, borderTopWidth: 2, borderColor: c.edge, backfaceVisibility: 'hidden' },
  label: { color: c.gold, textTransform: 'uppercase', letterSpacing: 1.1, fontSize: 13, textAlign: 'center', fontFamily: gamesTheme.type.utility },
  clue: { color: c.white, fontFamily: Platform.select({ ios: 'Georgia', default: 'serif' }), fontSize: 27, lineHeight: 35, textAlign: 'center' },
  reverse: { color: c.gold, fontFamily: gamesTheme.type.display, fontSize: 33, textAlign: 'center' },
  note: { color: c.white, fontFamily: gamesTheme.type.body, fontSize: 16, lineHeight: 21, textAlign: 'center' },
});
