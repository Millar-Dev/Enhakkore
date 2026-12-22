'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, cx, type RedesignIcon } from './base';
import { Button } from './button';
import type { Tone } from './cards';

/** One grey block, shaped like what is coming. */
export function Skeleton({ width = '100%', height = 16, round }: { width?: number | string; height?: number; round?: boolean }) {
  return <span className="en-skeleton" style={{ width, height, borderRadius: round ? height : undefined } as CSSProperties} aria-hidden="true" />;
}

/**
 * The same shape as the list or cards that will replace it, so nothing jumps.
 * Shows only after a short wait: a quick answer never flashes grey.
 * On a return visit keep the saved content up instead and use <Refreshing>.
 */
export function Loading({ label, shape = 'rows', count = 3, wait = 150 }: { label: string; shape?: 'rows' | 'cards' | 'side'; count?: number; wait?: number }) {
  const [show, setShow] = useState(wait <= 0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setShow(true), wait);
    return () => clearTimeout(t);
  }, [wait]);
  return (
    <div className={cx('en-loading', `en-loading-${shape}`)} data-show={show} role="status">
      <span className="en-only-read">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} aria-hidden="true">
          {shape === 'rows' ? <Skeleton width={44} height={44} round /> : <span className="en-skeleton en-skeleton-photo" />}
          <span><Skeleton width="72%" /><Skeleton width="46%" height={13} /></span>
        </div>
      ))}
    </div>
  );
}

/** A thin line at the top while saved content is being brought up to date. Never blocks anything. */
export function Refreshing({ on, label }: { on: boolean; label: string }) {
  return <div className="en-refreshing" data-on={on} role="status">{on && <span className="en-only-read">{label}</span>}</div>;
}

interface Doing { label: string; onPress: () => void; busy?: boolean }
function Message({ icon, title, body, action, second, alert }: { icon: RedesignIcon; title: string; body?: string; action?: Doing; second?: Doing; alert?: boolean }) {
  return (
    <div className="en-message" role={alert ? 'alert' : undefined}>
      <span className="en-message-icon"><Icon name={icon} size={30} /></span>
      <p className="en-message-title">{title}</p>
      {body && <p>{body}</p>}
      {(action || second) && (
        <div className="en-message-do">
          {action && <Button busy={action.busy} onClick={action.onPress}>{action.label}</Button>}
          {second && <Button kind="quiet" busy={second.busy} onClick={second.onPress}>{second.label}</Button>}
        </div>
      )}
    </div>
  );
}

/** Nothing here yet: say why, and offer the one useful next step. */
export function EmptyState(props: { icon: RedesignIcon; title: string; body?: string; action?: Doing; second?: Doing }) {
  return <Message {...props} />;
}

const ERROR_ICON = { offline: 'wifi-off', failed: 'circle-alert', missing: 'search', locked: 'lock' } as const satisfies Record<string, RedesignIcon>;
/** Could not load. `offline` and `failed` should offer to try again; `missing` and `locked` a way back. */
export function ErrorState({ kind = 'failed', ...rest }: { kind?: keyof typeof ERROR_ICON; title: string; body?: string; action?: Doing; second?: Doing }) {
  return <Message alert icon={ERROR_ICON[kind]} {...rest} />;
}

const NOTICE_ICON: Record<Tone, RedesignIcon> = { plain: 'info', info: 'info', good: 'circle-check', warn: 'triangle-alert', bad: 'circle-alert' };
/** A line inside a page, beside what it is about: a save that failed, a payment still being checked. */
export function Notice({ tone = 'plain', children, action }: { tone?: Tone; children: ReactNode; action?: Doing }) {
  return (
    <div className={`en-notice en-notice-${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      <Icon name={NOTICE_ICON[tone]} size={20} />
      <span>{children}</span>
      {action && <button type="button" aria-busy={action.busy || undefined} onClick={() => !action.busy && action.onPress()}>{action.label}</button>}
    </div>
  );
}
