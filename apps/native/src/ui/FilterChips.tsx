import { useState } from 'react';
import { Chip, type ChipSize, type ChipTone } from './Chip';
import { selection } from './haptics';
import { HRail, useItemLayouts } from './HRail';
import type { IconName } from './Icon';

export interface FilterChipItem<K extends string> {
  key: K;
  /** The words, translated by the caller. */
  label: string;
  /** How many results; never made up, so leave it out when the server gives none. */
  count?: number;
  icon?: IconName;
  /** This chip's selected fill (a category's colour, say). Default: the row's tone. */
  tone?: ChipTone;
  /** This chip's own testID (keeps an existing one); otherwise `${testID}-${key}`. */
  testID?: string;
}

export interface FilterChipsProps<K extends string> {
  /** Names the row for screen readers ("Categories"). */
  label: string;
  items: readonly FilterChipItem<K>[];
  /** The chosen key, or the chosen keys when `multi`. */
  selected: K | readonly K[];
  /** Called with the pressed key, even when it is already chosen (the caller decides whether that clears it). */
  onSelect: (key: K) => void;
  /** Several can be on at once: each chip is a checkbox. Default: one at a time, as tabs. */
  multi?: boolean;
  /** The selected fill for every chip. Default 'gold'. */
  tone?: ChipTone;
  size?: ChipSize;
  /** On the row; each chip gets `${testID}-${key}` (`${testID}-all` for an empty key). */
  testID?: string;
}

/**
 * A row of filter chips that runs edge to edge (HRail), so the first and last chips
 * are never cut off, and keeps the chosen chip in view. One at a time it is a tab
 * list; with `multi` each chip is a checkbox.
 */
export function FilterChips<K extends string>({ label, items, selected, onSelect, multi = false, tone = 'gold', size = 'md', testID }: FilterChipsProps<K>) {
  const chosen: readonly K[] = typeof selected === 'string' ? [selected] : selected;
  const { layouts, onItemLayout } = useItemLayouts<K>();
  // With several on, follow the one turned on last (at first, the first chosen).
  const [lastOn, setLastOn] = useState<K | undefined>(chosen[0]);
  const keep = multi ? lastOn : chosen[0];

  return (
    <HRail
      testID={testID}
      accessibilityRole={multi ? undefined : 'tablist'}
      accessibilityLabel={label}
      keepInView={keep === undefined ? undefined : layouts[keep]}
    >
      {items.map((item) => {
        const on = chosen.includes(item.key);
        return (
          <Chip
            key={`chip-${item.key}`}
            label={item.label}
            count={item.count}
            icon={item.icon}
            tone={item.tone ?? tone}
            size={size}
            selected={on}
            accessibilityRole={multi ? 'checkbox' : 'tab'}
            onLayout={onItemLayout(item.key)}
            testID={item.testID ?? (testID ? `${testID}-${item.key || 'all'}` : undefined)}
            onPress={() => {
              // A tap back only when something changes: a toggle, or a new choice.
              if (multi || !on) selection();
              if (multi && !on) setLastOn(item.key);
              onSelect(item.key);
            }}
          />
        );
      })}
    </HRail>
  );
}
