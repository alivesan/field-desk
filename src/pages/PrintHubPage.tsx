import { useApp } from '../lib/db.ts';
import { storeDate } from '../lib/recce.ts';
import { cx, fmtDate, todayLocal } from '../lib/util.ts';
import { PageHead, Shell } from '../components/ui.tsx';
import { EmptyCard } from '../components/flair.tsx';
import { PrintImport } from '../components/PrintImport.tsx';
import '../styles/marketing.css'; // the campaign picker reuses Marketing's weekend picker (.mk-picker / .mk-pick)

/*
 * HQ's print files from the top bar (#/print, #/print/<campaign id>): the same section as on each campaign's page
 * (PrintImport — the week's Google Sheet, Refresh, Apply, which stores have their files, the print desk link), without
 * opening the campaign and scrolling to it. It opens on the campaign whose next event day is soonest.
 */
const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };

export function PrintHubPage({ eventId }: { eventId?: string }) {
  const events = useApp((s) => s.events);
  const allStores = useApp((s) => s.stores);
  const today = todayLocal();

  const campaigns = Object.values(events)
    .map((event) => {
      const stores = Object.values(allStores)
        .filter((s) => s.eventId === event.id)
        .sort((a, b) => a.name.localeCompare(b.name));
      const dates = stores.map((s) => storeDate(s, event)).sort();
      const next = dates.find((d) => d >= today) ?? null;
      const last = dates[dates.length - 1] ?? event.date;
      return { event, stores, next, last };
    })
    .filter((c) => c.stores.length)
    // coming ones first, soonest first; then past ones, most recent first
    .sort((a, b) => (a.next && b.next ? a.next.localeCompare(b.next) : a.next ? -1 : b.next ? 1 : b.last.localeCompare(a.last)));

  const shown = campaigns.find((c) => c.event.id === eventId) ?? campaigns[0];

  return (
    <Shell crumbs={[{ label: 'Campaigns', href: '#/' }, { label: 'Print' }]}>
      <PageHead kicker="HQ" title="Print." deck="Each campaign’s print files: paste or refresh the week’s Google Sheet, apply the files to the stores, and see who has them. The same section as on the campaign’s page." />
      {!shown ? (
        <EmptyCard mark="team" title="No campaigns with stores yet." hint="Add stores to a campaign and its print files show up here." />
      ) : (
        <>
          {campaigns.length > 1 && (
            <div className="mk-picker" role="group" aria-label="Which campaign">
              {campaigns.map((c) => (
                <a key={c.event.id} href={`#/print/${c.event.id}`} className={cx('mk-pick', c === shown && 'on')} aria-current={c === shown ? 'page' : undefined}>
                  <b>{c.event.name}</b>
                  <span>
                    {c.next ? `Next ${fmtDate(c.next, DAY)}` : `Last ${fmtDate(c.last, DAY)}`} · {c.stores.length} {c.stores.length === 1 ? 'store' : 'stores'}
                  </span>
                </a>
              ))}
            </div>
          )}
          <PrintImport key={shown.event.id} event={shown.event} stores={shown.stores} />
          <p className="hint">
            <a href={`#/event/${shown.event.id}`}>Open {shown.event.name}</a> for its stores, reports and winners.
          </p>
        </>
      )}
    </Shell>
  );
}
