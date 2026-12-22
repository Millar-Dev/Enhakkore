import { ICON_GRID, filledIcons, icons, type RedesignIcon } from '@enhakkore/design-tokens/redesign';
import './parts.css';

export type { RedesignIcon };

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** An icon beside words is decoration. An icon on its own needs a labelled button around it. */
export function Icon({ name, filled = false, size = 22, className }: { name: RedesignIcon; filled?: boolean; size?: number; className?: string }) {
  const d = (filled && (filledIcons as Partial<Record<RedesignIcon, string>>)[name]) || icons[name];
  return (
    <svg className={cx('en-icon', className)} width={size} height={size} viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`} fill="currentColor" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** Three drops: something is on its way. Say what in `label`; without it the dots are decoration. */
export function Dots({ label }: { label?: string }) {
  return (
    <span className="en-dots" role={label ? 'status' : undefined} aria-hidden={label ? undefined : true}>
      <i /><i /><i />
      {label && <span className="en-only-read">{label}</span>}
    </span>
  );
}
