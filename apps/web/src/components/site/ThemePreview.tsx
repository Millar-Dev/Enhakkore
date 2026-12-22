import { colourThemes } from '@enhakkore/design-tokens/themes';
import type { ThemeId, ThemeMode } from '@enhakkore/shared';

/**
 * A small drawing of a page in one colour theme, from the theme's real colours.
 * A theme with a light and a dark mode shows both, side by side.
 */
export function ThemePreview({ theme, className = '' }: { theme: ThemeId; className?: string }) {
  const modes = colourThemes[theme] as Partial<Record<ThemeMode, (typeof colourThemes)['monochrome']['light']>>;
  const shown = (['light', 'dark'] as const).filter((m) => modes[m]);
  return (
    <span aria-hidden className={`flex overflow-hidden ${className}`}>
      {shown.map((m) => {
        const c = modes[m]!;
        return (
          <span key={m} className="min-w-0 flex-1 [container-type:size]" style={{ background: c.background }}>
            {/* Sizes follow the height, so a wide preview keeps its shape. */}
            <span className="flex h-full flex-col gap-[6cqh] p-[9cqh]">
                          <span className="h-[8cqh] w-3/5 rounded-full" style={{ background: c.text }} />
            <span className="flex flex-1 flex-col justify-end gap-[6cqh] rounded-[0.6rem] p-[9cqh]" style={{ background: c.surfaceRaised, boxShadow: `inset 0 0 0 1px ${c.border}` }}>
              <span className="h-[6cqh] w-full rounded-full" style={{ background: c.textMuted, opacity: 0.6 }} />
              <span className="h-[6cqh] w-2/3 rounded-full" style={{ background: c.textMuted, opacity: 0.6 }} />
              <span className="h-[13cqh] w-4/5 rounded-full" style={{ background: c.gold }} />
            </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}
