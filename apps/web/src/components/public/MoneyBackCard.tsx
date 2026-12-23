import { moneyBackLines, moneyBackOpen, type MoneyBack } from '@enhakkore/shared';

/** What a traveller is told about money coming back to them: owed, being checked, returned. Nothing when none ever was. */
export function MoneyBackCard({ back }: { back?: MoneyBack | null }) {
  const lines = back ? moneyBackLines(back) : [];
  if (!back || lines.length === 0) return null;
  return (
    <section className="rounded-xl border border-line bg-white p-5" aria-labelledby="money-back" data-testid="money-back">
      <h2 id="money-back" className="text-sm font-bold text-ink">Money back to you</h2>
      <ul className="mt-2 grid gap-1 text-sm text-ink">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
      {moneyBackOpen(back) && <p className="mt-2 text-xs text-ink-muted">The team sends the money and a second person checks it. You are told when that is done.</p>}
    </section>
  );
}
