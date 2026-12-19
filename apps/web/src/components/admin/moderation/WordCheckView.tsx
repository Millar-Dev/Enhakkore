'use client';

import type { WordCheck } from '@enhakkore/shared';
import { Marked } from './common';

/**
 * Matched-word highlights for the existing human review queues (community
 * stories and place reviews). Read only: these mark words for the moderator
 * and never change what the approve / publish / hide buttons do.
 */

/** The field's text with any detected words marked. Plain text when there is nothing to mark. */
export function MarkedField({ text, check, field, testId }: { text: string; check: WordCheck | null | undefined; field: string; testId?: string }) {
  const ranges = (check?.matches ?? []).filter((m) => m.field === field).map((m) => ({ start: m.start, end: m.end, label: m.categoryLabel }));
  return <Marked text={text} ranges={ranges} testId={testId} />;
}

const FIELD_NAME: Record<string, string> = { title: 'title', excerpt: 'summary', body: 'text' };

/** The words found and their categories, one line each (same word in two places shows once, with both places). */
export function DetectedWords({ check, compact = false, testId = 'detected-words' }: { check: WordCheck | null | undefined; compact?: boolean; testId?: string }) {
  if (!check?.on || !check.matches.length) return null;
  const byWord = new Map<string, { term: string; label: string; fields: Set<string> }>();
  for (const m of check.matches) {
    const key = `${m.term}|${m.category}`;
    const row = byWord.get(key) ?? { term: m.term, label: m.categoryLabel, fields: new Set<string>() };
    row.fields.add(FIELD_NAME[m.field] ?? m.field);
    byWord.set(key, row);
  }
  const rows = [...byWord.values()];
  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5" data-testid={testId}>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#fde8e4] px-2.5 py-1 text-[0.72rem] font-bold text-[#9f1d10]">
          ⚠️ {rows.length} flagged word{rows.length === 1 ? '' : 's'}
        </span>
        {check.categories.map((c) => (
          <span key={c.key} className="rounded-full bg-[#f6ecd6] px-2 py-0.5 text-[0.7rem] font-semibold text-[#6b4f24]" data-testid="detected-category">{c.label}</span>
        ))}
      </span>
    );
  }
  return (
    <div className="rounded-2xl bg-[#fff5f3] p-3 ring-1 ring-[#f4c7bf]" data-testid={testId}>
      <p className="text-[0.7rem] font-bold uppercase tracking-[0.12em] text-[#9f1d10]">Detected words</p>
      <ul className="mt-2 grid gap-1.5">
        {rows.map((r) => (
          <li key={`${r.term}|${r.label}`} className="flex flex-wrap items-center gap-2 text-[0.84rem]" data-testid="detected-word">
            <span className="font-bold text-[#9f1d10]">“{r.term}”</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[0.72rem] font-semibold text-[#6b4f24] ring-1 ring-[#e8d6b3]" data-testid="detected-category">{r.label}</span>
            <span className="ml-auto text-[0.72rem] text-[#5d6474]">in {listWords([...r.fields])}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[0.72rem] text-[#5d6474]">Marked for your review only. Nothing was hidden or rejected automatically. You decide as usual.</p>
    </div>
  );
}

/** “title”, “title and text”, “title, summary and text”. */
function listWords(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A quiet line for when Abusive-Word Moderation is off, so a missing highlight is not mistaken for “clean”. */
export function HighlightsPaused({ testId = 'highlights-paused' }: { testId?: string }) {
  return (
    <p className="rounded-2xl bg-[#f4efe6] px-3.5 py-2.5 text-[0.8rem] text-[#5d6474]" data-testid={testId}>
      Word highlights are paused because Abusive-Word Moderation is off. Turn it on in Content moderation to see detected words here.
    </p>
  );
}
