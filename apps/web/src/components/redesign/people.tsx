'use client';

import { compactCount, initials, namePeople, summarisePeople, type Person, type Viewer } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon, cx } from './base';

/** A person's photo, or their initials when there is none or it does not load. */
export function Avatar({ name, photo, size = 40, me, label }: { name: string; photo?: string | null; size?: number; me?: boolean; label?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const img = useRef<HTMLImageElement>(null);
  // A photo can fail before the page is ready to hear about it.
  useEffect(() => { if (photo && img.current?.complete && !img.current.naturalWidth) setBroken(photo); }, [photo]);
  const letters = initials(name);
  return (
    <span className={cx('en-face', me && 'en-face-me')} style={{ '--size': `${size}px` } as CSSProperties} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {photo && broken !== photo
        ? <img ref={img} src={photo} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(photo)} />
        : letters ? (size < 40 ? Array.from(letters)[0] : letters) : <Icon name="user" size={Math.round(size * 0.55)} />}
    </span>
  );
}

export interface AvatarStackProps {
  /** Who is looking. A signed-out visitor only ever sees the count. */
  viewer: Viewer;
  /** Only people the SERVER allows this viewer to see. Leave out when the server sent just a count. */
  people?: readonly Person[];
  /** The server's count. */
  total: number;
  /** What the count means: "going", "members". */
  noun: string;
  /** Said when nobody has joined: "Be the first to join". */
  empty: string;
  max?: number;
  size?: number;
  /** On a photo: white rings and words. */
  over?: boolean;
  /** Opens the list of people. Members only; a visitor's stack is never a button. */
  onOpen?: () => void;
}

/** "Who's going". Your own face slides in first when you join. */
export function AvatarStack({ viewer, people, total, noun, empty, max = 3, size = 28, over, onOpen }: AvatarStackProps) {
  const sum = summarisePeople({ people, total, viewer, max });
  const names = namePeople(sum);
  const count = `${compactCount(sum.total)} ${noun}`;
  const inner = sum.total === 0 ? <span className="en-stack-words">{empty}</span> : (
    <>
      {sum.faces.length > 0 && (
        <span className="en-stack-faces" aria-hidden="true">
          {sum.faces.map((p) => <Avatar key={p.id} name={p.name} photo={p.photo} me={p.me} size={size} />)}
          {sum.more > 0 && <span className="en-face en-face-more" style={{ '--size': `${size}px` } as CSSProperties}>+{compactCount(sum.more)}</span>}
        </span>
      )}
      <span className="en-stack-words" aria-hidden={names ? true : undefined}><b>{compactCount(sum.total)}</b> {noun}</span>
      {names && <span className="en-only-read">{`${count}: ${names}`}</span>}
    </>
  );
  const style = cx('en-stack', over && 'en-over');
  return onOpen && viewer === 'member' && sum.total > 0
    ? <button type="button" className={style} onClick={(e) => { e.stopPropagation(); onOpen(); }}>{inner}</button>
    : <span className={style}>{inner}</span>;
}
