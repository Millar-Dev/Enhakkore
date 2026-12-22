'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, cx, type RedesignIcon } from './base';

/** A photo that fades in. Missing or broken: a calm panel with the subject's icon, never a broken picture. */
export function Photo({ src, alt = '', icon = 'image', eager }: { src?: string | null; alt?: string; icon?: RedesignIcon; eager?: boolean }) {
  const [state, setState] = useState<{ src?: string | null; is: 'waiting' | 'ready' | 'broken' }>({ src, is: 'waiting' });
  const is = state.src === src ? state.is : 'waiting';
  const img = useRef<HTMLImageElement>(null);
  // The photo may have arrived, or failed, before the page was ready to hear about it.
  useEffect(() => {
    const el = img.current;
    if (el?.complete) setState({ src, is: el.naturalWidth ? 'ready' : 'broken' });
  }, [src]);
  const none = !src || is === 'broken';
  return (
    <span className="en-photo" data-is={none ? 'none' : is} role={none && alt ? 'img' : undefined} aria-label={none && alt ? alt : undefined}>
      {none ? <Icon name={icon} size={34} /> : <img ref={img} src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onLoad={() => setState({ src, is: 'ready' })} onError={() => setState({ src, is: 'broken' })} />}
    </span>
  );
}

export type Tone = 'plain' | 'good' | 'warn' | 'bad' | 'info';
/** A short status: "Confirmed", "3 places left". Always words, never colour alone. */
export function Tag({ tone = 'plain', icon, children }: { tone?: Tone; icon?: RedesignIcon; children: ReactNode }) {
  return <span className={`en-tag en-tag-${tone}`}>{icon && <Icon name={icon} size={15} />}{children}</span>;
}

export interface CardProps {
  title: string;
  href: string;
  photo?: string | null;
  icon?: RedesignIcon;
  /** Short facts under the title: when, where, price. Leave out what is not known. */
  facts?: readonly (string | null | undefined)[];
  tag?: ReactNode;
  /** An AvatarStack. */
  people?: ReactNode;
  /** A ToggleButton for saving, or similar. */
  action?: ReactNode;
  /** tall: in a rail or grid. side: photo beside the words, in a list. feature: words on a large photo. */
  shape?: 'tall' | 'side' | 'feature';
  heading?: 'h2' | 'h3' | 'h4';
  eager?: boolean;
}

/** An activity, event, community, place or trip. One link covers the card; the buttons on it still work by themselves. */
export function Card({ title, href, photo, icon, facts = [], tag, people, action, shape = 'tall', heading: H = 'h3', eager }: CardProps) {
  return (
    <article className={cx('en-card', `en-card-${shape}`)}>
      <div className="en-card-photo"><Photo src={photo} icon={icon} eager={eager} /></div>
      <div className="en-card-words">
        {tag && <div className="en-card-tag">{tag}</div>}
        <H><Link href={href}>{title}</Link></H>
        {facts.filter(Boolean).map((f) => <p key={f}>{f}</p>)}
        {people && <div className="en-card-people">{people}</div>}
      </div>
      {action && <div className="en-card-action">{action}</div>}
    </article>
  );
}

/** Groups content that belongs together. Not for every block: space usually separates well enough. */
export function Surface({ children, quiet }: { children: ReactNode; quiet?: boolean }) {
  return <div className={cx('en-surface', quiet && 'en-surface-quiet')}>{children}</div>;
}
