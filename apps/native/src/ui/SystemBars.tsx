import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';

/** Milliseconds after a change at which Android is told the clock's colour again. */
export const REPEATS = [400, 1200, 3000];

/**
 * The colour of the phone's clock and signs. When Android takes its launch
 * screen away it puts the launch theme's own colour back, at a moment the app is
 * not told about; a colour set before that is lost (white signs on a white
 * page). So on Android it is said again shortly after, and when the app returns
 * to the front. Saying it again when it is already right changes nothing.
 */
export function SystemBars({ style }: { style: 'light' | 'dark' }) {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const again = () => setTurn((n) => n + 1);
    const timers = REPEATS.map((ms) => setTimeout(again, ms));
    const front = AppState.addEventListener('change', (state) => {
      if (state === 'active') again();
    });
    return () => {
      timers.forEach(clearTimeout);
      front.remove();
    };
  }, [style]);
  // A new key mounts the component afresh, which is what sends the colour to the phone.
  return <StatusBar key={turn} style={style} />;
}
