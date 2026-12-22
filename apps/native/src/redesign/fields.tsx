import { corner, liveSearch, onPhoto, target } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { selection } from '@/ui/haptics';
import { Dots, Icon, Press, Text, spring, type RedesignIcon } from './base';
import { IconButton } from './button';
import { Row, RowList } from './rows';
import { Sheet } from './sheet';
import { useColors } from './theme';

interface FieldWords { label: string; hint?: string; error?: string; optional?: string }

/** Label on top, box, then one line of help or one error. Errors are read out as they appear. */
function Field({ label, hint, error, optional, children }: FieldWords & { children: ReactNode }) {
  const note = error ?? hint;
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <Text role="supporting" style={{ fontFamily: 'MonaSans-SemiBold' }}>{label}{optional ? <Text role="supporting" ink="textSecondary"> {optional}</Text> : null}</Text>
      {children}
      <View accessibilityLiveRegion="polite" style={note ? { flexDirection: 'row', gap: 6 } : undefined}>
        {error ? <Icon name="circle-alert" size={17} color={c.error} /> : null}
        {note ? <Text role="small" ink={error ? 'error' : 'textSecondary'} style={{ flex: 1, fontFamily: 'MonaSans-Regular' }}>{note}</Text> : null}
      </View>
    </View>
  );
}

function useBox({ focused, error, disabled }: { focused: boolean; error?: boolean; disabled?: boolean }): ViewStyle {
  const c = useColors();
  // The border grows inwards, so nothing beside it moves.
  const width = error ? (focused ? 3 : 2) : focused ? 2.5 : 1.3;
  return { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 14, borderRadius: corner.control, backgroundColor: disabled ? c.fill : c.surface, boxShadow: disabled ? undefined : `inset 0 0 0 ${width}px ${error ? c.error : focused ? c.text : c.control}` };
}

export type TextFieldProps = FieldWords & Omit<TextInputProps, 'style' | 'placeholderTextColor' | 'role'> & { icon?: RedesignIcon; showLabel?: string; hideLabel?: string; left?: (n: number) => string };

/** `secureTextEntry` gets a show and hide button by itself. `multiline` grows with the text; with `maxLength` it says how much room is left near the end. */
export function TextField({ label, hint, error, optional, icon, showLabel = 'Show password', hideLabel = 'Hide password', left, secureTextEntry, multiline, maxLength, value, editable = true, onFocus, onBlur, ...rest }: TextFieldProps) {
  const c = useColors();
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const box = useBox({ focused, error: !!error, disabled: !editable });
  const room = maxLength && left ? maxLength - (value?.length ?? 0) : Infinity;
  const help = room <= Math.max(20, (maxLength ?? 0) * 0.1) ? left!(room) : hint;
  return (
    <Field {...{ label, error, optional }} hint={help}>
      <View style={box}>
        {icon && <Icon name={icon} size={20} color={c.textSecondary} />}
        <TextInput accessibilityLabel={label} accessibilityHint={error ?? help} accessibilityState={{ disabled: !editable }} aria-invalid={!!error} placeholderTextColor={c.textHelper} selectionColor={c.accent} cursorColor={c.accent}
          {...rest} value={value} maxLength={maxLength} multiline={multiline} editable={editable} secureTextEntry={secureTextEntry && !shown}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }} onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          style={{ flex: 1, minWidth: 0, minHeight: multiline ? 98 : 50, paddingVertical: multiline ? 13 : 0, textAlignVertical: multiline ? 'top' : 'center', fontFamily: 'MonaSans-Regular', fontSize: 16, color: editable ? c.text : c.textSecondary, outlineWidth: 0 }} />
        {secureTextEntry && <IconButton icon={shown ? 'eye-off' : 'eye'} label={shown ? hideLabel : showLabel} onPress={() => setShown(!shown)} style={{ marginRight: -10 }} />}
      </View>
    </Field>
  );
}

/**
 * Search as you type. `onSearch` runs after a short pause, at once on the
 * keyboard's search key, and gets a signal that is aborted when a newer search starts.
 */
export function SearchField({ label, value, onChange, onSearch, busy, placeholder = label, autoFocus, testID }: { label: string; value: string; onChange: (text: string) => void; onSearch: (text: string, signal: AbortSignal) => void; busy?: boolean; placeholder?: string; autoFocus?: boolean; testID?: string }) {
  const c = useColors();
  const { t } = useTranslation();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const run = useRef(onSearch);
  run.current = onSearch;
  const [live] = useState(() => liveSearch((q, signal) => run.current(q, signal)));
  useEffect(() => () => live.stop(), [live]);
  const box = useBox({ focused });
  const change = (text: string) => { onChange(text); live.type(text); };
  return (
    <View accessibilityRole="search" style={[box, { borderRadius: 26, backgroundColor: c.quiet, paddingLeft: 16 }]}>
      <Icon name="search" size={20} color={c.textSecondary} />
      <TextInput ref={input} testID={testID} accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={c.textHelper} selectionColor={c.accent} cursorColor={c.accent} value={value} autoFocus={autoFocus} autoCorrect={false} returnKeyType="search"
        onChangeText={change} onSubmitEditing={() => live.now(value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ flex: 1, minWidth: 0, minHeight: 50, paddingVertical: 0, fontFamily: 'MonaSans-Regular', fontSize: 16, color: c.text, outlineWidth: 0 }} />
      {busy && <View accessible accessibilityLabel={t('common.loading')}><Dots color={c.textSecondary} /></View>}
      {!!value && <IconButton icon="circle-x" label={t('common.clear')} color={c.textSecondary} onPress={() => { change(''); input.current?.focus(); }} style={{ marginRight: -10 }} />}
    </View>
  );
}

const line: StyleProp<ViewStyle> = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingVertical: 8 };
function Words({ label, hint }: { label: string; hint?: string }) {
  return <View style={{ flex: 1 }}><Text style={{ fontFamily: 'MonaSans-Medium', lineHeight: 22 }}>{label}</Text>{hint ? <Text role="small" ink="textSecondary" style={{ fontFamily: 'MonaSans-Regular' }}>{hint}</Text> : null}</View>;
}

/** On or off, applied at once. The whole row is the target. */
export function Switch({ label, hint, on, onChange, disabled }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const c = useColors();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => { at.value = withSpring(on ? 1 : 0, spring.marker); }, [on, at]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: 20 * at.value }] }));
  const paint = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, at.value)) }));
  return (
    <Press shrink={1} accessibilityRole="switch" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ checked: on, disabled: !!disabled }} disabled={disabled} onPress={() => { selection(); onChange(!on); }} style={{ borderRadius: 8 }}>
      <View style={[line, { flex: 1 }]}>
        <Words label={label} hint={hint} />
        <View style={{ width: 52, height: 32, borderRadius: 16, padding: 3, backgroundColor: c.control, overflow: 'hidden', opacity: disabled ? 0.5 : 1 }}>
          <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: c.accent }, paint]} />
          <Animated.View style={[{ width: 26, height: 26, borderRadius: 13, backgroundColor: onPhoto.text }, knob]} />
        </View>
      </View>
    </Press>
  );
}

/** Small whole numbers, such as seats. A screen reader can also swipe up and down on it. */
export function Stepper({ label, hint, value, onChange, min = 0, max = 99, less, more }: { label: string; hint?: string; value: number; onChange: (n: number) => void; min?: number; max?: number; less: string; more: string }) {
  const go = (n: number) => { const v = Math.max(min, Math.min(max, n)); if (v !== value) { selection(); onChange(v); } };
  return (
    <View style={line}>
      <View style={{ flex: 1 }} accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityHint={hint} accessibilityValue={{ min, max, now: value, text: String(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={(e) => go(value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}><Words label={label} hint={hint} /></View>
      <IconButton quiet icon="minus" label={less} disabled={value <= min} onPress={() => go(value - 1)} />
      <Text role="cardTitle" accessibilityLiveRegion="polite" style={{ minWidth: 24, textAlign: 'center' }}>{value}</Text>
      <IconButton quiet icon="plus" label={more} disabled={value >= max} onPress={() => go(value + 1)} />
    </View>
  );
}

export interface Option<K extends string> { key: K; label: string; detail?: string; icon?: RedesignIcon }

/** One choice from a list, picked in a sheet. */
export function PickField<K extends string>({ label, hint, error, optional, value, options, onChange, placeholder, icon }: FieldWords & { value: K | null; options: readonly Option<K>[]; onChange: (key: K) => void; placeholder: string; icon?: RedesignIcon }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.key === value);
  const box = useBox({ focused: open, error: !!error });
  return (
    <Field {...{ label, hint, error, optional }}>
      <Press shrink={1} accessibilityLabel={`${label}: ${chosen?.label ?? placeholder}`} accessibilityHint={error} accessibilityState={{ expanded: open }} onPress={() => setOpen(true)} style={[box, { paddingHorizontal: 0 }]}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 }}>
          {icon && <Icon name={icon} size={20} color={c.textSecondary} />}
          <Text ink={chosen ? 'text' : 'textHelper'} style={{ flex: 1 }}>{chosen?.label ?? placeholder}</Text>
          <Icon name="chevron-down" size={18} color={c.textSecondary} />
        </View>
      </Press>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}>
        <RowList>{options.map((o) => <Row key={o.key} icon={o.icon} title={o.label} detail={o.detail} chosen={o.key === value} onPress={() => { onChange(o.key); setOpen(false); }} />)}</RowList>
      </Sheet>
    </Field>
  );
}
