import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Taps back from the phone. Each is safe to call anywhere: on the web, or on a
 * phone without haptics, nothing happens and nothing throws.
 */
function feel(effect: () => Promise<void> | undefined) {
  if (Platform.OS === 'web') return;
  try {
    void effect()?.catch?.(() => undefined);
  } catch {
    /* no haptics on this phone */
  }
}

/** A choice changed: a tab, a chip, a segment, a toggle. */
export function selection() {
  feel(() => Haptics.selectionAsync());
}

/** A light knock for a committed press (a main button, a saved heart). */
export function impactLight() {
  feel(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

/** Something worked: joined, booked, sent. */
export function success() {
  feel(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

/** Something needs attention before going on. */
export function warning() {
  feel(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}
