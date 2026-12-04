import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Confetti } from '../components/Confetti.tsx';
import { CheckInQr } from '../components/CheckInQr.tsx';
import { reducedMotion } from '../lib/day-fx.ts';
import { roundInPlay, wireTone, type WireTone } from '../lib/day-ui.ts';
import { agoText, feederMatch, followPath, matchLabel, ME_KEY, myPath, myState, openingNote, playerRoundName, playerRoundShort, readPublicBracket, upNextIds, type MyState, type PathStep, type PublicBracketView, type PublicInfo, type PublicMatch, type PublicMe } from '../lib/publicBracket.ts';
import { cx, fmtDate } from '../lib/util.ts';
import '../styles/day.css';
import '../styles/public-bracket.css';

/*
 * The player page (/b/<token>) — what a player opens from the night-before message, the venue QR check-in,
 * or a link at the venue: one store's bracket, no sign-in. Talks only to /api/public/bracket/:token and must not
 * import db.ts (no sync engine). Kept on the device: the Fit switch, the view (rounds / full bracket) and the
 * player's own "me" key for this link. It polls while the page is visible.
 *
 *   Before the bracket is out: where and when to report, the rules, and "it appears here when the desk releases
 *   it" — no countdown, the desk decides when.
 *   Me: only the QR check-in opens this page with ?me=<key> (the player proved their number at the venue);
 *   there is no "this is me" on the bracket, so nobody can take someone else's card. Their card shows their
 *   next match, opponent and station, and the phone buzzes when they're called.
 *   The bracket: on a phone, one round at a time as compact cards; the full tree (with Fit) is one tap away,
 *   and is where a big screen starts.
 */

type Load = { kind: 'loading' } | { kind: 'ready'; view: PublicBracketView } | { kind: 'gone' } | { kind: 'offline' };
type Mode = 'rounds' | 'tree' | 'split'; // 'split' (two halves meeting at the final) is the TV's only

const POLL_MS = 15000;
const TIMEOUT_MS = 15000;
const FIT_KEY = 'fd.bracketFit';
const MODE_KEY = 'fd.bracketView';
// The venue TV keeps its own choice, apart from a player's phone. `?view=bracket` (or `rounds`) in the screen link wins,
// so a link sent to the laptop by the desk opens in the view the admin picked.
const SCREEN_MODE_KEY = 'fd.screenView';
const screenModeFromUrl = (): Mode | null => {
  const v = new URLSearchParams(location.search).get('view');
  return v === 'split' ? 'split' : v === 'bracket' || v === 'tree' ? 'tree' : v === 'rounds' ? 'rounds' : null;
};
const meStoreKey = (token: string) => `fd.me.${token}`;
const FIT_MAX = 2.5; // a small bracket on a big TV grows, but not past this
const WIDE = '(min-width: 900px)';

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null; // private mode / blocked storage
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* not remembered — the page still works */
  }
};

interface Wire {
  key: string;
  from: string; // match ids
  to: string;
  d: string;
  tone: WireTone;
}
const WIRE_RANK: Record<WireTone, number> = { rule: 0, ink: 1, live: 2 };

/** True while the media query matches. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    const change = () => setOn(mq.matches);
    mq.addEventListener('change', change);
    change();
    return () => mq.removeEventListener('change', change);
  }, [query]);
  return on;
}

/** "Updated 12 s ago", counting up on its own so the page behind it doesn't re-render every second. */
function Freshness({ at, stale }: { at: number; stale: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="pb-fresh" role="status">
      {at > 0 && `Updated ${agoText(Date.now() - at)}`}
      {stale && <span className="pb-reconnect">{at > 0 ? ' · ' : ''}Reconnecting…</span>}
    </span>
  );
}

/** The player's key: from ?me= (the QR check-in hands it over; then it's taken out of the address), else what this phone remembers. */
function initialMe(token: string): string | null {
  try {
    const q = new URLSearchParams(location.search).get('me');
    if (q && ME_KEY.test(q)) {
      write(meStoreKey(token), q);
      history.replaceState(null, '', location.pathname + location.hash);
      return q;
    }
  } catch {
    /* no URL API — fall back to storage */
  }
  const kept = read(meStoreKey(token));
  return kept && ME_KEY.test(kept) ? kept : null;
}

/** `screen`: the venue check-in screen showing the bracket to the room — the full bracket fitted, what's on now, no player card. */
export function PublicBracketPage({ token, screen = false }: { token: string; screen?: boolean }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [stale, setStale] = useState(false);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [me, setMeState] = useState<string | null>(() => (screen ? null : initialMe(token)));
  const meRef = useRef(me);
  meRef.current = me;
  const busy = useRef(false);

  const fetchView = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const asked = meRef.current;
    try {
      const res = await fetch(`/api/public/bracket/${encodeURIComponent(token)}${asked ? `?me=${asked}` : ''}`, { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      if (res.status === 404 || res.status === 410) return setLoad({ kind: 'gone' });
      const view = res.ok ? readPublicBracket(await res.json().catch(() => null)) : null;
      if (!view) throw new Error('unreadable');
      // A remembered key that no longer matches anyone (removed from the list): forget it quietly.
      if (asked && asked === meRef.current && !view.me) {
        write(meStoreKey(token), null);
        setMeState(null);
      }
      setStale(false);
      setFetchedAt(Date.now());
      // The same answer again keeps the same object, so the chart isn't redrawn for nothing.
      setLoad((prev) => (prev.kind === 'ready' && JSON.stringify(prev.view) === JSON.stringify(view) ? prev : { kind: 'ready', view }));
    } catch {
      // Keep what is on screen: a phone going through a tunnel shouldn't blank the bracket.
      setStale(true);
      setLoad((prev) => (prev.kind === 'loading' ? { kind: 'offline' } : prev));
    } finally {
      clearTimeout(t);
      busy.current = false;
    }
  }, [token]);

  const setMe = (key: string | null) => {
    write(meStoreKey(token), key);
    setMeState(key);
    meRef.current = key;
    void fetchView();
  };

  // Every 15 s while the page is visible; coming back to it looks at once.
  useEffect(() => {
    let timer = 0;
    const stop = () => clearInterval(timer);
    const start = () => {
      stop();
      timer = window.setInterval(() => void fetchView(), POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchView();
        start();
      } else stop();
    };
    void fetchView();
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchView]);

  const view = load.kind === 'ready' ? load.view : null;
  useEffect(() => {
    // A link meant for the people at the event: keep it out of search results.
    const m = document.createElement('meta');
    m.name = 'robots';
    m.content = 'noindex, nofollow';
    document.head.appendChild(m);
    return () => void m.remove();
  }, []);

  if (load.kind === 'gone')
    return (
      <div className="pb pb-plain">
        <main className="pb-plain-inner">
          <div className="pb-kicker">Live bracket</div>
          <h1>This bracket isn’t public right now.</h1>
          <p className="pb-deck">The link may have been turned off or replaced. Ask at the venue desk for the current one.</p>
        </main>
      </div>
    );
  if (load.kind === 'loading' || load.kind === 'offline' || !view)
    return (
      <div className="pb pb-plain">
        <main className="pb-plain-inner" aria-busy={load.kind === 'loading'}>
          <div className="pb-kicker">Live bracket</div>
          {load.kind === 'loading' ? (
            <p className="pb-wait">Loading the bracket…</p>
          ) : (
            <>
              <h1>Couldn’t load the bracket.</h1>
              <p className="pb-deck">Check your connection. This page tries again by itself.</p>
              <button className="btn block" onClick={() => void fetchView()}>
                Try again
              </button>
            </>
          )}
        </main>
      </div>
    );
  return <PlayerPage view={view} fetchedAt={fetchedAt} stale={stale} onMe={setMe} screen={screen} token={token} />;
}

/* ---------- the page ---------- */

function PlayerPage({ view, fetchedAt, stale, onMe, screen, token }: { view: PublicBracketView; fetchedAt: number; stale: boolean; onMe: (key: string | null) => void; screen: boolean; token: string }) {
  const { matches, rounds: total } = view;
  const wide = useMedia(WIDE);
  const [modePref, setModePref] = useState<Mode | null>(() => {
    const v = screen ? (screenModeFromUrl() ?? read(SCREEN_MODE_KEY)) : read(MODE_KEY);
    return v === 'rounds' || v === 'tree' || (screen && v === 'split') ? v : null;
  });
  // The venue screen starts in Rounds (big cards, readable across the room); Full bracket shows where the whole
  // bracket is at, fitted to the TV. The choice stays on that screen and goes into its address.
  const mode: Mode = screen ? (modePref ?? 'rounds') : (modePref ?? (wide ? 'tree' : 'rounds'));
  const setMode = (m: Mode) => {
    setModePref(m);
    if (screen) {
      write(SCREEN_MODE_KEY, m);
      const url = new URL(location.href);
      url.searchParams.set('view', m === 'tree' ? 'bracket' : m);
      history.replaceState(history.state, '', url);
    } else write(MODE_KEY, m);
  };

  const me = view.me ?? null;
  const [follow, setFollow] = useState<number | null>(null);
  // Following someone else wins; otherwise the player's own path stays lit.
  const followed = follow !== null && matches.some((m) => m.aSeed === follow || m.bSeed === follow) ? follow : me && matches.some((m) => m.aSeed === me.seed || m.bSeed === me.seed) ? me.seed : null;
  const state = me ? myState(matches, me.seed, total) : null;
  const path = me ? myPath(matches, me.seed, total) : [];
  // The round on screen in Rounds: the player's own match's round, else the one being played.
  const [round, setRound] = useState(() => Math.min(Math.max(0, state?.kind === 'live' || state?.kind === 'next' ? state.match.round : roundInPlay(matches)), Math.max(0, total - 1)));
  const toRound = (r: number) => {
    setMode('rounds');
    setRound(r);
    requestAnimationFrame(() => document.querySelector('.pb-rounds')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
  };

  // Called to a station: buzz once per match, and say so in the tab title.
  const buzzed = useRef<string | null>(null);
  useEffect(() => {
    if (state?.kind === 'live' && buzzed.current !== state.match.id) {
      buzzed.current = state.match.id;
      try {
        navigator.vibrate?.([250, 120, 250, 120, 400]);
      } catch {
        /* no vibration on this device */
      }
    }
    document.title = state?.kind === 'live' ? `● You’re on${state.station ? ` — Station ${state.station}` : ''}` : view.store ? `${view.store} · Live bracket` : 'Live bracket';
  }, [state?.kind === 'live' ? state.match.id : null, view.store]);

  // Cheer once when a champion is on the screen (Confetti draws nothing under reduced motion).
  const [cheer, setCheer] = useState(0);
  useEffect(() => {
    if (view.champion) setCheer((c) => c + 1);
  }, [!!view.champion]);

  const final = matches.find((m) => m.round === total - 1 && m.index === 0);
  const runnerUp = view.champion && final?.status === 'done' ? (final.winner === 'a' ? final.b : final.a) : null;
  const live = matches.filter((m) => m.status === 'live').sort((x, y) => (x.station ?? 99) - (y.station ?? 99));
  const played = matches.filter((m) => m.status === 'done' && !m.bye).length;
  const real = matches.filter((m) => !m.bye).length;
  const players = new Set(matches.flatMap((m) => [m.aSeed, m.bSeed]).filter((s): s is number => s !== null)).size;

  const nameOfSeed = (seed: number) => {
    const m = matches.find((x) => x.aSeed === seed || x.bSeed === seed);
    return m ? (m.aSeed === seed ? m.a : m.b) : null;
  };

  const tree = (mode === 'tree' || mode === 'split') && matches.length > 0;
  return (
    <main className={cx('pb', tree ? 'pb-treemode' : 'pb-flow', screen && 'pb-screen')}>
      <Head
        view={view}
        fetchedAt={fetchedAt}
        stale={stale}
        follow={
          screen ? (
            // On the venue TV, part of the header: anyone in the room can scan it and follow on their own phone (names only, no sign-in).
            <div className="pb-followqr">
              <span>
                <b>Follow on your phone</b>
                Bracket and who plays next
              </span>
              <CheckInQr value={`${location.origin}/b/${token}`} title="Follow the bracket on your phone" />
            </div>
          ) : null
        }
      />

      {me && state && <MeCard me={me} state={state} path={path} matches={matches} total={total} onPick={toRound} onForget={() => onMe(null)} />}

      {view.champion && (
        <section className="pb-champ" aria-label="Champion">
          <span className="label">Champion</span>
          <h2>{view.champion}</h2>
          {runnerUp && <p>Runner-up · {runnerUp}</p>}
        </section>
      )}

      {!matches.length ? (
        <div className="pb-before">
          <section className="pb-out-soon">
            <span className="pb-dot fd-pulse" aria-hidden />
            <div>
              <h2>The bracket isn’t out yet.</h2>
              <p>It appears here as soon as the desk releases it on the day — no need to refresh.{me ? '' : ' After you check in at the venue (scan the QR at the desk), this page shows your own matches.'}</p>
            </div>
          </section>
          <Info info={view.info} open />
        </div>
      ) : (
        <>
          <div className="pb-bar">
            <span className="pb-stats label">
              {players} players · {played}/{real} played{live.length ? ` · ${live.length} live` : ''}
            </span>
            <div className="pb-mode" role="group" aria-label="Bracket view">
              <button type="button" className={cx(mode === 'rounds' && 'on')} aria-pressed={mode === 'rounds'} onClick={() => setMode('rounds')}>
                Rounds
              </button>
              <button type="button" className={cx(mode === 'tree' && 'on')} aria-pressed={mode === 'tree'} onClick={() => setMode('tree')}>
                Full bracket
              </button>
              {screen && (
                <button type="button" className={cx(mode === 'split' && 'on')} aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
                  Split bracket
                </button>
              )}
            </div>
          </div>

          {live.length > 0 && (!tree || screen) && <LiveNow live={live} mySeed={me?.seed ?? null} />}

          {follow !== null && follow !== me?.seed && nameOfSeed(follow) && (
            <div className="pb-follow" role="status">
              <span>
                Following <strong>{nameOfSeed(follow)}</strong>
              </span>
              <span className="pb-follow-actions">
                <button type="button" className="link" onClick={() => setFollow(null)}>
                  Clear
                </button>
              </span>
            </div>
          )}

          {tree ? (
            <TreeView view={view} wide={wide} followed={followed} dimOthers={follow !== null} onFollow={setFollow} screen={screen} split={screen && mode === 'split'} />
          ) : (
            <RoundsView view={view} followed={followed} dimOthers={follow !== null} mySeed={me?.seed ?? null} path={path} round={screen ? roundInPlay(matches) : round} setRound={setRound} onFollow={setFollow} />
          )}

          {!tree && !screen && <Info info={view.info} />}
          {!tree && !me && !screen && <p className="pb-hint label">Tap a name to follow that player. Checked in with the QR at the desk? Open the link it gave you to see your own matches here.</p>}
        </>
      )}
      <Confetti run={cheer} />
    </main>
  );
}

/* ---------- me ---------- */

/** One step of the player's road: "Beat Asha Rao 2-1", "Next vs Kabir Singh", "vs winner of M24". */
function stepText(p: PathStep): string {
  const who = p.opponent ?? (p.feeder ? `winner of ${matchLabel(p.feeder)}` : 'to be decided');
  switch (p.state) {
    case 'won':
      return p.opponent ? `Beat ${p.opponent}${p.match.score ? ` ${p.match.score}` : ''}${p.match.walkover ? ' (walkover)' : ''}` : 'Went through';
    case 'lost':
      return p.opponent ? `Lost to ${p.opponent}${p.match.score ? ` ${p.match.score}` : ''}` : 'Out — marked not here';
    case 'live':
      return `On now vs ${who}${p.match.station ? ` · Station ${p.match.station}` : ''}`;
    case 'next':
      return `Next vs ${who}`;
    case 'bye':
      return 'Bye — straight through';
    default:
      return `vs ${who}`;
  }
}

function MeCard({ me, state, path, matches, total, onPick, onForget }: { me: PublicMe; state: MyState; path: PathStep[]; matches: PublicMatch[]; total: number; onPick: (round: number) => void; onForget: () => void }) {
  const rn = (r: number) => playerRoundName(r, total, matches);
  // The opponent, or the match that decides them: "the winner of M21 (Audit Player 2 vs Audit Player 18, on now)".
  const vs = (name: string | null, m: PublicMatch) => {
    if (name) return name;
    const f = path.find((p) => p.match.id === m.id)?.feeder;
    if (!f) return 'to be decided';
    const pair = f.a && f.b ? ` (${f.a} vs ${f.b}${f.status === 'live' ? ', on now' : ''})` : '';
    return `the winner of ${matchLabel(f)}${pair}`;
  };
  return (
    <section className={cx('pb-me', state.kind === 'live' && 'on', state.kind === 'champion' && 'champ', state.kind === 'out' && 'out')} aria-label="Your card">
      <div className="pb-me-top">
        <span className="label">Your card</span>
        <button type="button" className="link" onClick={onForget}>
          Not you?
        </button>
      </div>
      <h2 className="pb-me-name">
        {me.name}
        {me.ign && <small>{me.ign}</small>}
      </h2>
      <div className="pb-me-tags">
        <span className="pb-tagline">Seed {me.seed}</span>
        {state.kind !== 'champion' && state.kind !== 'out' && (me.checkedIn ? <span className="pb-tagline ok">✓ Checked in</span> : <span className="pb-tagline warn">Not checked in yet</span>)}
      </div>

      <div className="pb-me-now" role="status" aria-live="polite">
        {state.kind === 'live' ? (
          <>
            <strong className="pb-me-big">
              <i className="pb-dot fd-pulse" aria-hidden /> You’re on{state.station ? ` — Station ${state.station}` : ''}
            </strong>
            <span>
              {matchLabel(state.match)} · {rn(state.match.round)} vs <b>{vs(state.opponent, state.match)}</b>. Go to the station now.
            </span>
          </>
        ) : state.kind === 'next' ? (
          <>
            <strong className="pb-me-big">{state.soon && state.opponent ? 'Up next — stay close' : 'Your next match'}</strong>
            <span>
              {matchLabel(state.match)} · {rn(state.match.round)} vs <b>{vs(state.opponent, state.match)}</b>.{state.soon && state.opponent ? ' Your name will be called with a station.' : ''}
            </span>
          </>
        ) : state.kind === 'out' ? (
          <>
            <strong className="pb-me-big">Out in the {rn(state.match.round).toLowerCase()}</strong>
            <span>{state.by ? `Lost to ${state.by} in ${matchLabel(state.match)}.` : 'Marked as not here for that match.'} Thanks for playing!</span>
          </>
        ) : state.kind === 'champion' ? (
          <>
            <strong className="pb-me-big">Champion 🏆</strong>
            <span>You won the final. The desk will take your details for the prize.</span>
          </>
        ) : state.kind === 'absent' ? (
          <>
            <strong className="pb-me-big">You’re not in this bracket</strong>
            <span>Ask at the desk.</span>
          </>
        ) : (
          <>
            <strong className="pb-me-big">Your matches show here</strong>
            <span>{me.checkedIn ? 'You’re checked in. Your first match shows here once the bracket is out.' : 'Check in when you arrive: scan the QR at the desk. Your first match shows here once the bracket is out.'}</span>
          </>
        )}
      </div>

      {path.length > 0 && (
        <ol className="pb-path" aria-label="Your road to the final">
          {path.map((p) => (
            <li key={p.match.id}>
              <button type="button" className={cx('pb-step', p.state)} onClick={() => onPick(p.round)} title={`See the ${rn(p.round).toLowerCase()}`}>
                <span className="pb-step-mark" aria-hidden>
                  {p.state === 'won' ? '✓' : p.state === 'lost' ? '✕' : p.state === 'bye' ? '↷' : ''}
                </span>
                <span className="pb-step-round">{playerRoundShort(p.round, total, matches)}</span>
                <span className="pb-step-text">{stepText(p)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/* ---------- live now ---------- */

function LiveNow({ live, mySeed }: { live: PublicMatch[]; mySeed: number | null }) {
  return (
    <section className="pb-livenow" aria-label="Playing now">
      <span className="label">
        <i className="pb-dot fd-pulse" aria-hidden /> Playing now
      </span>
      <ul>
        {live.map((m) => (
          <li key={m.id} className={cx(mySeed !== null && (m.aSeed === mySeed || m.bSeed === mySeed) && 'mine')}>
            <span className="pb-stn">{m.station ? `Stn ${m.station}` : '—'}</span>
            <span className="pb-ln-pair">
              {m.a ?? '—'} <em>vs</em> {m.b ?? '—'}
            </span>
            <span className="pb-ln-no">{matchLabel(m)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- rounds: one round at a time, compact cards ---------- */

function RoundsView({ view, followed, dimOthers, mySeed, path, round, setRound, onFollow }: { view: PublicBracketView; followed: number | null; dimOthers: boolean; mySeed: number | null; path: PathStep[]; round: number; setRound: (r: number) => void; onFollow: (seed: number | null) => void }) {
  const { matches, rounds: total } = view;
  const columns = Array.from({ length: total }, (_, r) => matches.filter((m) => m.round === r).sort((a, b) => a.index - b.index));
  const upNext = upNextIds(matches);
  const onPath = followed !== null ? followPath(matches, followed) : new Set<string>();
  // Byes in the opening round are noise on a phone: fold them into one line.
  const list = columns[round] ?? [];
  const shown = list.filter((m) => !(m.bye && m.round === 0));
  const byes = list.length - shown.length;
  // The player's own match in this round (played, on, next, or the one they'd reach) goes first.
  const myStep = path.find((p) => p.round === round && p.state !== 'bye');
  const others = myStep ? shown.filter((m) => m.id !== myStep.match.id) : shown;
  const nowRound = path.find((p) => p.state === 'live' || p.state === 'next')?.round ?? null;
  const pathRounds = new Set(path.filter((p) => p.state !== 'bye').map((p) => p.round));
  const note = round === 0 ? openingNote(matches, total) : '';
  const card = (m: PublicMatch) => <MatchCard m={m} all={matches} next={upNext.has(m.id)} lit={onPath.has(m.id)} dim={dimOthers && !onPath.has(m.id)} followed={followed} mySeed={mySeed} onFollow={onFollow} />;

  return (
    <section className="pb-rounds">
      <div className="pb-tabs" role="tablist" aria-label="Rounds">
        {columns.map((l, r) => {
          const isLive = l.some((m) => m.status === 'live');
          const done = l.every((m) => m.status === 'done');
          const real = l.filter((m) => !m.bye);
          return (
            <button key={r} type="button" role="tab" aria-selected={round === r} className={cx('pb-tab', round === r && 'on', isLive && 'live', done && 'done', pathRounds.has(r) && 'path', nowRound === r && 'you')} onClick={() => setRound(r)}>
              {nowRound === r && <span className="pb-tab-you" aria-label="your match is here" />}
              <span className="pb-tab-name">{playerRoundShort(r, total, matches)}</span>
              <span className="pb-tab-count">{isLive ? <i className="pb-dot fd-pulse" aria-hidden /> : null}{done ? '✓' : `${real.filter((m) => m.status === 'done').length}/${real.length}`}</span>
            </button>
          );
        })}
      </div>
      <h2 className="pb-round-title">{playerRoundName(round, total, matches)}</h2>
      {note && <p className="pb-round-note">{note}</p>}
      {myStep && (
        <div className="pb-mine">
          <h3 className="label">Your match</h3>
          {card(myStep.match)}
        </div>
      )}
      {myStep && others.length > 0 && <h3 className="label pb-others">Other matches</h3>}
      <ol className="pb-cards">
        {others.map((m) => (
          <li key={m.id}>{card(m)}</li>
        ))}
      </ol>
      {byes > 0 && <p className="pb-byes label">{byes === 1 ? '1 player goes straight through (bye)' : `${byes} players go straight through (byes)`}</p>}
      <div className="pb-round-nav">
        {round > 0 && (
          <button type="button" className="btn ghost" onClick={() => setRound(round - 1)}>
            ← {playerRoundShort(round - 1, total, matches)}
          </button>
        )}
        {round < total - 1 && (
          <button type="button" className="btn ghost" onClick={() => setRound(round + 1)}>
            {playerRoundShort(round + 1, total, matches)} →
          </button>
        )}
      </div>
    </section>
  );
}

function MatchCard({ m, all, next, lit, dim, followed, mySeed, onFollow }: { m: PublicMatch; all: PublicMatch[]; next: boolean; lit: boolean; dim: boolean; followed: number | null; mySeed: number | null; onFollow: (seed: number | null) => void }) {
  const row = (side: 0 | 1) => {
    const [name, ign, seed, key] = side === 0 ? [m.a, m.aIgn, m.aSeed, 'a'] : [m.b, m.bIgn, m.bSeed, 'b'];
    if (name === null) {
      const f = feederMatch(m, side, all);
      return (
        <div className="pb-row empty">
          <span className="pb-seed" aria-hidden />
          <span className="pb-rname">{m.bye && m.round === 0 ? 'Bye' : m.open ? 'Open slot' : f && f.status === 'done' && !f.winner ? 'No one — both out' : f ? `Winner of ${matchLabel(f)}` : 'To be decided'}</span>
        </div>
      );
    }
    const won = m.status === 'done' && !m.bye && m.winner === key;
    const lost = m.status === 'done' && !m.bye && m.winner !== null && m.winner !== key;
    const out = m.status === 'done' && m.noShow;
    return (
      <button
        type="button"
        className={cx('pb-row', won && 'won', (lost || out) && 'lost', seed !== null && seed === followed && 'lit', seed !== null && seed === mySeed && 'me')}
        aria-pressed={seed !== null && seed === followed}
        aria-label={`${name}${won ? ', won' : lost ? ', lost' : ''} — tap to follow`}
        onClick={() => onFollow(seed === followed ? null : seed)}
      >
        <span className="pb-seed">{seed ?? ''}</span>
        <span className="pb-rname">
          {name}
          {seed !== null && seed === mySeed && <em className="pb-you">You</em>}
          {ign && <small>{ign}</small>}
        </span>
        {won && <span className="pb-w">W</span>}
      </button>
    );
  };
  return (
    <article className={cx('pb-mc', m.status, m.bye && 'bye', next && 'next', lit && 'lit', dim && 'dim', mySeed !== null && (m.aSeed === mySeed || m.bSeed === mySeed) && 'mine')}>
      <header className="pb-mc-top">
        <span className="pb-no">{matchLabel(m)}</span>
        {m.score && <span className="pb-score">{m.score}</span>}
        {m.walkover && <span className="pb-wo">W/O</span>}
        {m.noShow && <span className="pb-wo">No-show</span>}
        <span className="pb-mc-state">
          {m.status === 'live' ? (
            <span className="pb-tag live">
              <i className="pb-dot fd-pulse" aria-hidden />
              Live{m.station ? ` · Stn ${m.station}` : ''}
            </span>
          ) : m.bye ? (
            <span className="pb-tag">Bye</span>
          ) : next ? (
            <span className="pb-tag next">Up next</span>
          ) : m.status === 'done' ? (
            <span className="pb-tag done">Done</span>
          ) : null}
        </span>
      </header>
      {row(0)}
      {row(1)}
    </article>
  );
}

/* ---------- where & when, and the rules ---------- */

function Info({ info, open }: { info: PublicInfo; open?: boolean }) {
  const where = info.address || info.venue || info.mapsUrl || info.reportingTime;
  if (!where && !info.rules?.length) return null;
  return (
    <section className="pb-info">
      {where && (
        <div className="pb-where">
          <h3 className="label">Where & when</h3>
          {info.reportingTime && (
            <p className="pb-report">
              Report by <strong>{info.reportingTime}</strong>
            </p>
          )}
          {info.address && <p>{info.address}</p>}
          {info.venue && <p className="muted">{info.venue}</p>}
          {info.mapsUrl && (
            <a className="btn ghost small" href={info.mapsUrl} target="_blank" rel="noreferrer noopener">
              Open in Maps ↗
            </a>
          )}
        </div>
      )}
      {info.rules?.length ? (
        <details className="pb-rules" open={open && !where ? true : undefined}>
          <summary>
            <span className="label">Tournament rules</span> <span className="muted">{info.rules.length}</span>
          </summary>
          <ol>
            {info.rules.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}

/* ---------- the full bracket: the tree, with Fit ---------- */

/**
 * `screen` (the venue TV): always fitted; an opening round that was mostly byes is dropped once it's over (it is
 * 16 rows of "Bye" with 17–20 players). `split`: drawn the broadcast way — the two halves of the bracket face each
 * other and meet at the final in the middle, so it's half as tall and the names come out twice as big.
 */
function TreeView({ view, wide, followed, dimOthers, onFollow, screen = false, split = false }: { view: PublicBracketView; wide: boolean; followed: number | null; dimOthers: boolean; onFollow: (seed: number | null) => void; screen?: boolean; split?: boolean }) {
  const { matches, rounds: total } = view;
  const forceFit = screen;
  const byRound = Array.from({ length: total }, (_, r) => matches.filter((m) => m.round === r).sort((a, b) => a.index - b.index));
  const r0 = byRound[0] ?? [];
  const from = screen && total > 2 && r0.length > 0 && r0.every((m) => m.status === 'done') && r0.filter((m) => m.bye).length * 2 > r0.length ? 1 : 0;
  const mirror = split && total - from >= 2;
  const span = Array.from({ length: Math.max(0, total - 1 - from) }, (_, i) => from + i);
  const columns: { r: number; side: 'l' | 'c' | 'r'; list: PublicMatch[] }[] = mirror
    ? [
        ...span.map((r) => ({ r, side: 'l' as const, list: byRound[r].slice(0, Math.ceil(byRound[r].length / 2)) })),
        { r: total - 1, side: 'c' as const, list: byRound[total - 1] },
        ...[...span].reverse().map((r) => ({ r, side: 'r' as const, list: byRound[r].slice(Math.ceil(byRound[r].length / 2)) })),
      ]
    : byRound.slice(from).map((list, i) => ({ r: from + i, side: 'l' as const, list }));
  const [fitPref, setFitPref] = useState<boolean | null>(() => {
    const v = read(FIT_KEY);
    return v === null ? null : v === '1';
  });
  // Nobody has chosen yet: a big screen (a TV) starts fitted; a phone scrolls, and Fit shows the whole thing at once.
  const fitting = forceFit || (fitPref ?? (wide && typeof matchMedia === 'function' && matchMedia('(min-width: 1100px)').matches));
  const setFit = (on: boolean) => {
    setFitPref(on);
    write(FIT_KEY, on ? '1' : '0');
  };

  const [active, setActive] = useState(() => roundInPlay(matches));
  const scroller = useRef<HTMLDivElement>(null);
  const chart = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const sc = scroller.current;
      const cols = chart.current?.querySelectorAll<HTMLElement>('.pb-round');
      if (!sc || !cols?.length) return;
      if (sc.scrollWidth > sc.clientWidth && sc.scrollLeft >= sc.scrollWidth - sc.clientWidth - 2) return setActive(cols.length - 1);
      let best = 0;
      cols.forEach((c, i) => {
        if (Math.abs(c.offsetLeft - sc.scrollLeft) < Math.abs(cols[best].offsetLeft - sc.scrollLeft)) best = i;
      });
      setActive(best);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const toRound = (r: number, smooth = true) => {
    const col = chart.current?.querySelectorAll<HTMLElement>('.pb-round')[r];
    scroller.current?.scrollTo({ left: col?.offsetLeft ?? 0, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
    setActive(r);
  };
  useEffect(() => {
    const r = roundInPlay(matches);
    if (r > 0 && !fitting) toRound(r, false);
  }, []);

  // Fit: the chart keeps its natural size and is scaled to the scroller; its box takes the scaled size so nothing scrolls.
  const [box, setBox] = useState({ scale: 1, w: 0, h: 0 });
  const measureFit = useCallback(() => {
    const sc = scroller.current;
    const ch = chart.current;
    if (!fitting || !sc || !ch) return setBox((p) => (p.scale === 1 && p.w === 0 ? p : { scale: 1, w: 0, h: 0 }));
    const [w, h] = [ch.offsetWidth, ch.offsetHeight];
    if (!w || !h) return;
    const pad = getComputedStyle(sc);
    const room = { w: sc.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), h: sc.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom) };
    const scale = Math.max(0.2, Math.min(FIT_MAX, room.w / w, room.h / h));
    setBox((p) => (p.scale === scale && p.w === w && p.h === h ? p : { scale, w, h }));
  }, [fitting]);

  // Connector lines: an SVG laid over the chart, drawn from where the cards are (heights vary). offset* ignores the Fit scale.
  const [wires, setWires] = useState<{ w: number; h: number; list: Wire[] }>({ w: 0, h: 0, list: [] });
  const measure = useCallback(() => {
    const el = chart.current;
    if (!el) return;
    const at = new Map<string, { l: number; r: number; y: number }>();
    el.querySelectorAll<HTMLElement>('[data-mid]').forEach((n) => at.set(n.dataset.mid!, { l: n.offsetLeft, r: n.offsetLeft + n.offsetWidth, y: n.offsetTop + n.offsetHeight / 2 }));
    const list: Wire[] = [];
    for (const m of matches) {
      const to = at.get(m.id);
      if (!to) continue;
      for (const side of [0, 1] as const) {
        const f = feederMatch(m, side, matches);
        const from = f && at.get(f.id);
        if (!f || !from) continue;
        // Left to right, or right to left on the mirrored half of the TV bracket.
        const [x1, x2] = from.r <= to.l ? [from.r, to.l] : [from.l, to.r];
        const mid = Math.round(x1 + (x2 - x1) / 2);
        list.push({ key: `${f.id}>${m.id}`, from: f.id, to: m.id, d: `M${Math.round(x1)} ${Math.round(from.y)}H${mid}V${Math.round(to.y)}H${Math.round(x2)}`, tone: wireTone(f) });
      }
    }
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    setWires((prev) => (prev.w === w && prev.h === h && prev.list.length === list.length && prev.list.every((x, i) => x.d === list[i].d && x.tone === list[i].tone) ? prev : { w, h, list }));
  }, [matches]);
  useLayoutEffect(() => {
    measure();
    measureFit();
  }, [measure, measureFit]);
  useEffect(() => {
    const [ch, sc] = [chart.current, scroller.current];
    if (!ch || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => (measure(), measureFit()));
    ro.observe(ch);
    if (sc) ro.observe(sc);
    void document.fonts?.ready.then(() => (measure(), measureFit()));
    return () => ro.disconnect();
  }, [measure, measureFit]);

  const onPath = followed !== null ? followPath(matches, followed) : new Set<string>();
  const upNext = upNextIds(matches);
  const isOn = (w: Wire) => onPath.has(w.from) && onPath.has(w.to);
  const wireList = [...wires.list].sort((x, y) => Number(isOn(x)) - Number(isOn(y)) || WIRE_RANK[x.tone] - WIRE_RANK[y.tone]);

  const slot = (m: PublicMatch, side: 0 | 1) => {
    const [name, ign, seed, key] = side === 0 ? [m.a, m.aIgn, m.aSeed, 'a'] : [m.b, m.bIgn, m.bSeed, 'b'];
    if (name === null) {
      const f = feederMatch(m, side, matches);
      return <span className="pb-slot empty">{m.bye && m.round === 0 ? 'Bye' : m.open ? 'Open slot' : f && f.status === 'done' && !f.winner ? 'No one — both out' : f ? `Winner of ${matchLabel(f)}` : m.round === 0 ? '—' : 'To be decided'}</span>;
    }
    const lit = seed !== null && seed === followed;
    const won = m.status === 'done' && !m.bye && m.winner === key;
    const lost = m.status === 'done' && !m.bye && m.winner !== null && m.winner !== key;
    return (
      <button type="button" className={cx('pb-slot', won && 'won', lost && 'lost', lit && 'mine')} aria-pressed={lit} aria-label={lit ? `Stop following ${name}` : `Follow ${name}’s path`} onClick={() => onFollow(lit || seed === null ? null : seed)}>
        <span className="pb-name">
          {name}
          {ign && <small>{ign}</small>}
        </span>
        {won && <span className="pb-won" aria-hidden>Won</span>}
      </button>
    );
  };

  return (
    <>
      <div className="pb-nav">
        {!fitting && (
          <div className="pb-pick" role="group" aria-label="Jump to a round">
            {byRound.map((list, r) => {
              const live = list.some((m) => m.status === 'live');
              const done = list.every((m) => m.status === 'done');
              return (
                <button key={r} type="button" className={cx('pb-chip', active === r && 'on', live && 'live', done && 'done')} aria-current={active === r ? 'true' : undefined} title={`Go to ${playerRoundName(r, total, matches)}`} onClick={() => toRound(r)}>
                  {live && <i className="pb-dot fd-pulse" aria-hidden />}
                  {done && <span aria-hidden>✓</span>}
                  {playerRoundShort(r, total, matches)}
                </button>
              );
            })}
          </div>
        )}
        {!forceFit && (
          <button type="button" className={cx('pb-fit', fitting && 'on')} aria-pressed={fitting} title="Show the whole bracket on the screen" onClick={() => setFit(!fitting)}>
            {fitting ? 'Fitted' : 'Fit to screen'}
          </button>
        )}
      </div>

      <div className={cx('pb-scroll', fitting && 'fit', dimOthers && 'following')} ref={scroller} onScroll={onScroll}>
        <div className="pb-stage" style={fitting && box.w ? { width: box.w * box.scale, height: box.h * box.scale } : undefined}>
          <div className={cx('pb-chart', mirror && 'mirror')} ref={chart} style={{ ['--rounds' as string]: columns.length, ...(fitting && box.w ? { transform: `scale(${box.scale})` } : {}) }}>
            <svg className="pb-wires" width={wires.w} height={wires.h} aria-hidden>
              {wireList.map((w) => (
                <path key={w.key} d={w.d} className={cx('pb-wire', w.tone, followed !== null && (isOn(w) ? 'on' : dimOthers ? 'dim' : ''))} />
              ))}
            </svg>
            {columns.map(({ r, side, list }) => (
              <div key={`${side}${r}`} className={cx('pb-round', side === 'c' && 'final')}>
                <div className="pb-round-head">
                  <span className="label">{playerRoundName(r, total, matches)}</span>
                  <span className="label">{list.every((m) => m.status === 'done') ? 'all done' : `${list.filter((m) => m.status === 'done').length}/${list.length} done`}</span>
                </div>
                <div className="pb-round-list">
                  {list.map((m) => (
                    <div key={m.id} data-mid={m.id} className={cx('pb-card', m.status, m.bye && 'bye', upNext.has(m.id) && 'next', onPath.has(m.id) && 'onpath')}>
                      <div className="pb-card-top">
                        <span className="pb-no">{matchLabel(m)}</span>
                        {m.score && <span className="pb-score">{m.score}</span>}
                        {m.walkover && <span className="pb-wo">W/O</span>}
                        {m.noShow && <span className="pb-wo">No-show</span>}
                        {m.status === 'live' ? (
                          <span className="pb-tag live">
                            <i className="pb-dot fd-pulse" aria-hidden />
                            Live{m.station ? ` · Station ${m.station}` : ''}
                          </span>
                        ) : m.bye ? (
                          <span className="pb-tag">Bye</span>
                        ) : upNext.has(m.id) ? (
                          <span className="pb-tag next">Up next</span>
                        ) : null}
                      </div>
                      {slot(m, 0)}
                      {slot(m, 1)}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {!fitting && total > 1 && <p className="pb-hint label">Swipe sideways for later rounds, or tap Fit to screen to see it all. Tap a name to follow that player.</p>}
    </>
  );
}

function Head({ view, fetchedAt, stale, follow }: { view: PublicBracketView; fetchedAt: number; stale: boolean; follow?: ReactNode }) {
  const crowned = !!view.champion;
  const kicker = [view.campaign, view.game, view.date && fmtDate(view.date, { weekday: 'short', day: 'numeric', month: 'short' })].filter(Boolean).join(' · ');
  return (
    <header className="pb-head">
      <div className="pb-title">
        <h1>{view.store}</h1>
        {kicker && <div className="pb-kicker">{[kicker, view.city].filter(Boolean).join(' · ')}</div>}
      </div>
      <div className="pb-status">
        <span className={cx('pb-live', crowned && 'over')}>
          <i className={cx('pb-dot', !crowned && 'fd-pulse')} aria-hidden />
          {crowned ? 'Final result' : view.matches.length ? 'Live' : 'Not out yet'}
        </span>
        <Freshness at={fetchedAt} stale={stale} />
      </div>
      {follow}
    </header>
  );
}
