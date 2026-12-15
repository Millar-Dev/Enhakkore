import type { ReactNode, SVGProps } from 'react';

/**
 * One icon family for the redesigned website: 24px grid, 1.75 stroke, round
 * caps and joins, no fills (except where a filled "active" state is asked
 * for). Every navigation and primitive icon comes from here so weights and
 * proportions match.
 */
export interface DsIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
  /** Filled variant for the active navigation state, where the glyph supports it. */
  filled?: boolean;
  title?: string;
}

function make(paths: (filled: boolean) => ReactNode) {
  function DsIcon({ size = 22, filled = false, title, strokeWidth = 1.75, className, ...rest }: DsIconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
        className={className ? `shrink-0 ${className}` : 'shrink-0'}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        {paths(filled)}
      </svg>
    );
  }
  return DsIcon;
}

const FILL = 'currentColor';

export const DsIcon = {
  /** Explore — a compass. */
  explore: make((f) => (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1z" fill={f ? FILL : 'none'} />
    </>
  )),
  /** Experiences — a map pin with a spark (places worth discovering). */
  experiences: make((f) => (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" fill={f ? FILL : 'none'} />
      <circle cx="12" cy="10" r="2.3" fill={f ? 'var(--ds-primary-soft)' : 'none'} stroke={f ? 'var(--ds-primary-soft)' : 'currentColor'} />
    </>
  )),
  chats: make((f) => (
    <>
      <path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.4A7.5 7.5 0 1 1 20 11.5Z" fill={f ? FILL : 'none'} />
      {!f && <path d="M9 11.5h.01M12.5 11.5h.01M16 11.5h.01" strokeWidth="2.4" />}
    </>
  )),
  travel: make((f) => (
    <>
      <path d="M4 15l6-1 7-9 2 .5-3.5 8.5 4.5-.5 1 2-14 3-3-3.5Z" fill={f ? FILL : 'none'} />
      <path d="M2.5 20h19" />
    </>
  )),
  impact: make((f) => (
    <path d="M12 20s-7.2-4.4-8.8-8.9C2 7.8 4.2 4.6 7.4 4.6c1.9 0 3.5 1.1 4.6 2.8 1.1-1.7 2.7-2.8 4.6-2.8 3.2 0 5.4 3.2 4.2 6.5C19.2 15.6 12 20 12 20Z" fill={f ? FILL : 'none'} />
  )),
  /** Predictions — a target. */
  predictions: make((f) => (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.4" fill={FILL} stroke="none" />
      {f && <circle cx="12" cy="12" r="5" fill={FILL} fillOpacity="0.22" stroke="none" />}
    </>
  )),
  search: make(() => (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.4-4.4" />
    </>
  )),
  bell: make(() => (
    <>
      <path d="M6 9a6 6 0 1 1 12 0c0 6.2 2.5 8 2.5 8h-17S6 15.2 6 9Z" />
      <path d="M10.3 20.5a1.9 1.9 0 0 0 3.4 0" />
    </>
  )),
  user: make(() => (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  )),
  menu: make(() => <path d="M4 7h16M4 12h16M4 17h10" />),
  close: make(() => <path d="M6 6l12 12M18 6 6 18" />),
  back: make(() => <path d="M15 18l-6-6 6-6" />),
  chevronRight: make(() => <path d="m9 6 6 6-6 6" />),
  chevronDown: make(() => <path d="m6 9 6 6 6-6" />),
  arrowRight: make(() => <path d="M5 12h14M13 6l6 6-6 6" />),
  check: make(() => <path d="m5 12.5 4.5 4.5L19 7.5" />),
  plus: make(() => <path d="M12 5v14M5 12h14" />),
  filter: make(() => <path d="M4 6h16M7 12h10M10 18h4" />),
  location: make(() => (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  )),
  calendar: make(() => (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  )),
  image: make(() => (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m20.5 16-4.8-4.8L7 19.5" />
    </>
  )),
  sun: make(() => (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
    </>
  )),
  moon: make(() => <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />),
  monitor: make(() => (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20h7M12 16.5V20" />
    </>
  )),
  // Category glyphs for image fallbacks.
  food: make(() => <path d="M5 3v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2V3M7.5 3v18M19 15V3a4 4 0 0 0-4 4v6a2 2 0 0 0 2 2h2v6" />),
  stay: make(() => <path d="M3 18V7m0 5h18v6M3 15h18M7 12V9.5h5V12" />),
  venue: make(() => <path d="M3 21h18M5 21V10l7-6 7 6v11M9.5 21v-5.5h5V21" />),
  attraction: make(() => <path d="m3 20 6.5-11 4 6 2.5-3.5L21 20ZM15.5 6.5a2 2 0 1 0 0-.01" />),
  people: make(() => (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 20a6 6 0 0 1 12 0M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 14.4A6 6 0 0 1 21 20" />
    </>
  )),
  ticket: make(() => <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4ZM14 6v12" />),
};

export type DsIconName = keyof typeof DsIcon;
