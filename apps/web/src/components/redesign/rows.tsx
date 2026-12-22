import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, cx, type RedesignIcon } from './base';

/** A titled group of rows. */
export function RowList({ title, label, children }: { title?: string; label?: string; children: ReactNode }) {
  return (
    <section className="en-rows" aria-label={title ? undefined : label}>
      {title && <h3>{title}</h3>}
      <ul role="list">{children}</ul>
    </section>
  );
}

export interface RowProps {
  title: string;
  detail?: string;
  icon?: RedesignIcon;
  /** An avatar or a small photo, instead of an icon. */
  lead?: ReactNode;
  /** A short answer on the right, such as "English". */
  value?: string;
  /** A button or a badge on the right. Never put it inside a row that is itself pressed. */
  end?: ReactNode;
  href?: string;
  onPress?: () => void;
  /** In a list of choices: a tick, and read out as chosen. */
  chosen?: boolean;
  danger?: boolean;
}

/** One line in a list: goes somewhere, does something, or just says something. */
export function Row({ title, detail, icon, lead, value, end, href, onPress, chosen, danger }: RowProps) {
  const inside = (
    <>
      {lead ?? (icon && <Icon name={icon} />)}
      <span className="en-row-words"><span>{title}</span>{detail && <small>{detail}</small>}</span>
      {value && <span className="en-row-value">{value}</span>}
      {chosen !== undefined ? <span className="en-row-tick">{chosen && <Icon name="check" size={20} />}</span> : (href || (onPress && !danger)) && <Icon name="chevron-right" size={18} className="en-row-go" />}
    </>
  );
  const style = cx('en-row', danger && 'en-row-danger');
  return (
    <li className="en-row-item">
      {href ? <Link href={href} className={style}>{inside}</Link>
        : onPress ? <button type="button" className={style} aria-pressed={chosen} onClick={onPress}>{inside}</button>
          : <div className={style}>{inside}</div>}
      {end && <span className="en-row-end">{end}</span>}
    </li>
  );
}
