import { useEffect, useRef, useState } from 'react';
import { requireOptionalNativeModule } from 'expo';
import { AppState, StyleSheet, Text, View } from 'react-native';
import type { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { Input } from '@/src/ui/Input';
import { GameButton } from '../../ui/GameButton';
import { gamesTheme } from '../../theme/gamesTheme';

type Phase = 'ready' | 'opening' | 'listening' | 'review' | 'typing';
type Recognizer = typeof ExpoSpeechRecognitionModule;

export function JeopardyAnswerEntry({ player, onAnswer }: { player: string; onAnswer: (text: string) => void }) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const session = useRef<(() => void) | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'background' && session.current) {
        session.current();
        setPhase('ready');
        setText('');
      }
    });
    return () => { sub.remove(); session.current?.(); };
  }, []);

  const start = async () => {
    if (session.current) return;
    setText('');
    setMessage('');
    const speech = requireOptionalNativeModule<Recognizer>('ExpoSpeechRecognition');
    if (!speech?.supportsOnDeviceRecognition()) {
      setMessage('On-device English speech recognition is unavailable. Type your answer to play.');
      setPhase('typing');
      return;
    }
    let started = false;
    let received = '';
    const subs: { remove(): void }[] = [];
    const release = () => {
      if (session.current !== cancel) return;
      session.current = null;
      subs.forEach(sub => sub.remove());
    };
    const cancel = () => { release(); if (started) speech.abort(); };
    session.current = cancel;
    setPhase('opening');
    try {
      const permission = await speech.requestMicrophonePermissionsAsync();
      if (session.current !== cancel) return;
      if (!permission.granted) throw new Error('Microphone access is off. Enable it in Settings or type your answer.');
      subs.push(speech.addListener('result', event => {
        received = event.results[0]?.transcript.trim() || received;
        setText(received);
      }));
      subs.push(speech.addListener('error', () => {
        release();
        setText('');
        setMessage('Couldn’t hear a complete answer. Try speaking again or type it.');
        setPhase('ready');
      }));
      subs.push(speech.addListener('end', () => {
        release();
        if (!received) setMessage('No answer heard. Try again or type it.');
        setPhase(received ? 'review' : 'ready');
      }));
      started = true;
      speech.start({ lang: 'en-US', requiresOnDeviceRecognition: true, interimResults: true, continuous: false });
      setPhase('listening');
    } catch (error) {
      cancel();
      setMessage(error instanceof Error ? error.message : 'Speech recognition is unavailable.');
      setPhase('ready');
    }
  };

  return <View style={styles.entry}>
    <Text accessibilityRole="header" style={styles.title}>{player}’s answer</Text>
    {message ? <Text accessibilityLiveRegion="polite" style={styles.note}>{message}</Text> : null}
    {phase === 'listening' || phase === 'review' ? <Text style={styles.heard}>{text || 'Listening…'}</Text> : null}
    {phase === 'typing' && <Input label="Your answer" accessibilityLabel="Your answer" value={text}
      onChangeText={setText} maxLength={200} autoCorrect={false} returnKeyType="done" />}
    {phase === 'review' || phase === 'typing' ? <GameButton disabled={!text.trim()} onPress={() => onAnswer(text)}>Lock in answer</GameButton> : null}
    {phase === 'listening' ? <GameButton onPress={() => requireOptionalNativeModule<Recognizer>('ExpoSpeechRecognition')?.stop()}>Done speaking</GameButton>
      : phase !== 'typing' && <GameButton tone="turmeric" disabled={phase === 'opening'} onPress={() => void start()}>
        {phase === 'opening' ? 'Opening microphone…' : phase === 'review' ? 'Record again' : 'Speak answer'}
      </GameButton>}
    {phase !== 'typing' && <GameButton tone="ghost" onPress={() => { session.current?.(); setMessage(''); setPhase('typing'); }}>Type answer</GameButton>}
    {phase === 'typing' && <GameButton tone="ghost" onPress={() => void start()}>Speak answer</GameButton>}
  </View>;
}

const styles = StyleSheet.create({
  entry: { gap: 10 }, title: { fontFamily: gamesTheme.type.display, fontSize: 20, textAlign: 'center' },
  note: { fontFamily: gamesTheme.type.body, fontSize: 15, textAlign: 'center' },
  heard: { fontFamily: gamesTheme.type.display, fontSize: 22, textAlign: 'center' },
});
