import { useEffect, useState } from 'react';
import { useApp } from '../lib/db.ts';
import { shortStoreName } from '../lib/teams.ts';
import { cx, fmtTime } from '../lib/util.ts';
import '../styles/phoneviews.css';

/*
 * HQ's log of Show number: every time an admin or store team looked up a player's full number (GET /api/phone-views,
 * the newest 1000, kept half a year). Who looked most comes first, then the list itself. Admins' phones never hold
 * full numbers, so this is every number they've seen — apart from walk-ins they typed in themselves.
 */

interface View {
  at: number;
  principal: string;
  actor: string;
  storeId: string;
  playerId: string;
  playerName: string;
}

const day = (t: number) => new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export function PhoneViews() {
  const stores = useApp((s) => s.stores);
  const [views, setViews] = useState<View[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    setError(null);
    fetch('/api/phone-views', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (r) => {
        const body = (await r.json().catch(() => null)) as { views?: View[]; error?: string } | null;
        if (!r.ok || !body?.views) throw new Error(body?.error ?? 'Couldn’t load the log.');
        if (!gone) setViews(body.views);
      })
      .catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : 'Couldn’t load the log — are you online?'));
    return () => {
      gone = true;
    };
  }, [open]);

  const storeName = (id: string) => (stores[id] ? shortStoreName(stores[id].name) : 'A deleted store');
  // People: each actor (a store team member, or a personal admin), with how many numbers, how many different players, where.
  const people = new Map<string, { actor: string; n: number; players: Set<string>; stores: Set<string>; last: number }>();
  for (const v of views ?? []) {
    const p = people.get(v.actor) ?? { actor: v.actor, n: 0, players: new Set(), stores: new Set(), last: 0 };
    p.n++;
    p.players.add(`${v.storeId}/${v.playerId}`);
    p.stores.add(v.storeId);
    p.last = Math.max(p.last, v.at);
    people.set(v.actor, p);
  }
  const ranked = [...people.values()].sort((a, b) => b.players.size - a.players.size || b.last - a.last);
  const list = (views ?? []).filter((v) => !who || v.actor === who);

  return (
    <section className="index">
      <details className="pv" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="index-head">
          <h2>Number lookups</h2>
          <span className="label">Who saw which player’s number</span>
        </summary>
        <p className="hint">
          Admins and store teams don’t get players’ full numbers. To call a checked-in player they tap <strong>Show number</strong>, and each lookup is listed here (up to 40 an hour each; kept for six months).
        </p>
        {error && <p className="hint warn">{error}</p>}
        {!views && !error && <p className="hint">Loading…</p>}
        {views && !views.length && <p className="hint">Nobody has looked up a number yet.</p>}
        {ranked.length > 0 && (
          <ul className="pv-people">
            {ranked.map((p) => (
              <li key={p.actor}>
                <button type="button" className={cx('pv-person', who === p.actor && 'on')} aria-pressed={who === p.actor} onClick={() => setWho(who === p.actor ? null : p.actor)}>
                  <strong>{p.actor}</strong>
                  <span>
                    {p.players.size} {p.players.size === 1 ? 'player' : 'players'} · {[...p.stores].map(storeName).join(', ')}
                  </span>
                  <span className="label">last {day(p.last)} {fmtTime(new Date(p.last).toISOString())}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {list.length > 0 && (
          <ol className="pv-list">
            {list.map((v, i) => (
              <li key={`${v.at}-${i}`}>
                <span className="pv-when">
                  {day(v.at)} · {fmtTime(new Date(v.at).toISOString())}
                </span>
                <span className="pv-what">
                  <strong>{v.actor}</strong> looked up <strong>{v.playerName}</strong>
                </span>
                <span className="pv-where">{storeName(v.storeId)}</span>
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}
