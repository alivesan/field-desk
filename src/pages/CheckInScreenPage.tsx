import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckInQr } from '../components/CheckInQr.tsx';
import { checkInUrl } from '../lib/checkin.ts';
import { cx, fmtDate } from '../lib/util.ts';
import { PublicBracketPage } from './PublicBracketPage.tsx';
import '../styles/screen.css';

/*
 * The venue check-in screen (/s/<check-in token>) — for a TV or a laptop at the venue, no sign-in.
 * While players arrive: the store, a big QR to the check-in page, three steps and "14 of 21 here".
 * The moment the desk releases the bracket it becomes the live bracket for the room (the public
 * bracket in its screen form) — no clock: the desk decides when. Counts only, never a name.
 * Talks only to /api/public/checkin/:token (and the bracket's own public answer); no sync engine.
 */

interface Info {
  store: string;
  campaign: string;
  date: string;
  open: boolean;
  here: number;
  total: number;
  bracketOut: boolean;
  bracketToken: string; // '' while the store's public bracket link is off
}

type Load = { kind: 'loading' } | { kind: 'ready'; info: Info } | { kind: 'gone' } | { kind: 'offline' };

const POLL_MS = 5000;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export function CheckInScreenPage({ token }: { token: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const busy = useRef(false);

  const fetchInfo = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await fetch(`/api/public/checkin/${encodeURIComponent(token)}`, { cache: 'no-store', credentials: 'omit' });
      if (res.status === 404) return setLoad({ kind: 'gone' });
      const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !b) throw new Error('unreadable');
      const path = str(b.bracketPath).match(/^\/b\/([A-Za-z0-9_-]{16,64})$/)?.[1] ?? '';
      const info: Info = { store: str(b.store), campaign: str(b.campaign), date: str(b.date), open: b.open === true, here: num(b.here), total: num(b.total), bracketOut: b.bracketOut === true, bracketToken: path };
      setLoad((prev) => (prev.kind === 'ready' && JSON.stringify(prev.info) === JSON.stringify(info) ? prev : { kind: 'ready', info }));
    } catch {
      setLoad((prev) => (prev.kind === 'loading' ? { kind: 'offline' } : prev)); // keep the screen up through a blip
    } finally {
      busy.current = false;
    }
  }, [token]);

  // The TV is always the dark broadcast look, whatever this browser chose for the staff pages (not saved).
  useEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="theme-color"]');
    const was = [root.dataset.theme, meta?.getAttribute('content')] as const;
    root.dataset.theme = 'dark';
    meta?.setAttribute('content', '#18191b');
    return () => {
      if (was[0]) root.dataset.theme = was[0];
      if (was[1]) meta?.setAttribute('content', was[1]);
    };
  }, []);

  useEffect(() => {
    void fetchInfo();
    const t = setInterval(() => void fetchInfo(), POLL_MS);
    return () => clearInterval(t);
  }, [fetchInfo]);

  // A screen left up all morning: ask the device not to sleep (where the browser allows it).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const ask = async () => {
      try {
        lock = (await (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen')) ?? null;
      } catch {
        /* not allowed here — the screen may dim */
      }
    };
    void ask();
    const again = () => document.visibilityState === 'visible' && void ask();
    document.addEventListener('visibilitychange', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      void lock?.release().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const m = document.createElement('meta');
    m.name = 'robots';
    m.content = 'noindex, nofollow';
    document.head.appendChild(m);
    return () => void m.remove();
  }, []);

  const info = load.kind === 'ready' ? load.info : null;
  useEffect(() => {
    document.title = info?.store ? `Check in · ${info.store}` : 'Check-in screen';
  }, [info?.store]);

  // The bracket is out: this screen becomes the room's live bracket.
  if (info?.bracketOut && info.bracketToken) return <PublicBracketPage token={info.bracketToken} screen />;

  if (load.kind === 'gone')
    return (
      <div className="scr scr-plain">
        <h1>This screen’s link isn’t valid any more.</h1>
        <p>The desk made a new QR. Open the new screen link from match day → Player QR check-in.</p>
      </div>
    );
  if (!info)
    return (
      <div className="scr scr-plain">
        <p className="scr-wait">{load.kind === 'offline' ? 'No connection — trying again…' : 'Loading…'}</p>
      </div>
    );
  return <Screen info={info} url={checkInUrl(location.origin, token)} />;
}

function Screen({ info, url }: { info: Info; url: string }) {
  const kicker = [info.campaign, info.date && fmtDate(info.date, { weekday: 'long', day: 'numeric', month: 'long' })].filter(Boolean).join(' · ');
  // The count pulses when someone new checks in.
  const prev = useRef(info.here);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (info.here > prev.current) setBump((b) => b + 1);
    prev.current = info.here;
  }, [info.here]);
  const pct = info.total ? Math.min(100, Math.round((info.here / info.total) * 100)) : 0;
  const shown = url.replace(/^https?:\/\//, '');

  return (
    <div className={cx('scr', !info.open && 'closed')}>
      <main className="scr-grid">
        <section className="scr-left">
          {kicker && <div className="scr-kicker">{kicker}</div>}
          <h1 className="scr-store">{info.store}</h1>
          {info.open ? (
            <>
              <p className="scr-call">Scan to check in</p>
              <ol className="scr-steps">
                <li>
                  <b>1</b> Point your phone camera at the QR
                </li>
                <li>
                  <b>2</b> Type the number you registered with
                </li>
                <li>
                  <b>3</b> You’re in — wait for your name to be called
                </li>
              </ol>
            </>
          ) : (
            <>
              <p className="scr-call">Check-in isn’t open yet</p>
              <p className="scr-note">The desk opens it shortly. The QR appears here the moment it’s open — then scan it with your phone.</p>
            </>
          )}
          <div className="scr-count" aria-live="polite">
            <div className="scr-count-row">
              <span key={bump} className={cx('scr-here', bump > 0 && 'bump')}>
                {info.here}
              </span>
              <span className="scr-of">of {info.total} players here</span>
            </div>
            <div className="scr-bar" role="progressbar" aria-valuemin={0} aria-valuemax={info.total} aria-valuenow={info.here} aria-label={`${info.here} of ${info.total} players here`}>
              <span style={{ transform: `scaleX(${pct / 100})` }} />
            </div>
            <p className="scr-sub">The bracket appears on this screen once everyone’s in.</p>
          </div>
        </section>
        <section className="scr-right" aria-label="Check-in QR code">
          {info.open ? (
            <figure className="scr-qr">
              <CheckInQr value={url} title="Scan to check in" />
              <figcaption>{shown}</figcaption>
            </figure>
          ) : (
            <div className="scr-qr off" aria-hidden>
              <span>QR</span>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
