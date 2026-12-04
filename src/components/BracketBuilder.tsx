import { useState } from 'react';
import { bracketMinutes, bracketShape, buildBracket, maxOpenSlots } from '../lib/bracket.ts';
import type { Command } from '../lib/commands.ts';
import type { MatchDay, Player } from '../lib/types.ts';
import { cx } from '../lib/util.ts';
import { askConfirm, NumberField } from './ui.tsx';
import '../styles/builder.css';

/*
 * HQ's bracket builder (Players & bracket → 02 Bracket, when there is no bracket yet): a few dials instead of a wall of names —
 * who goes in (checked in, or everyone on the list), how many first-round slots to hold for late arrivals, list order or shuffled,
 * stations — and one line that says what that makes: "12 players + 4 open slots → a 16-player bracket · 0 byes · 15 matches · ≈ 1 h 40".
 * The server builds it (bracket.build with checkedInOnly / open / shuffle); the first round is a fold-out preview.
 */

type Who = 'checked-in' | 'everyone';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`);

export function BracketBuilder({ day, stationsNow, onBuild }: { day: MatchDay; stationsNow: number; onBuild: (cmd: Omit<Extract<Command, { type: 'bracket.build' }>, 'base'>) => void }) {
  const list = [...day.players].sort((a, b) => a.seed - b.seed);
  const here = list.filter((p) => day.checkIn[p.id]);
  const [who, setWho] = useState<Who>(here.length >= 2 ? 'checked-in' : 'everyone');
  const [openSlots, setOpenSlots] = useState<number | null>(0);
  const [shuffle, setShuffle] = useState(false);
  const [stations, setStations] = useState<number | null>(stationsNow);
  const [perMatch, setPerMatch] = useState<number | null>(10);

  const inBracket = who === 'checked-in' ? here : list;
  const n = inBracket.length;
  const most = maxOpenSlots(n);
  const open = Math.min(openSlots ?? 0, most);
  const shape = bracketShape(n, open);
  const notHere = list.length - here.length;
  const left = who === 'checked-in' ? notHere : 0;
  const minutes = bracketMinutes(n, open, stations ?? stationsNow, perMatch ?? 10);
  const canBuild = n >= 2;

  const build = async () => {
    const lines = [
      `${plural(n, 'player')}${open ? ` + ${plural(open, 'open slot')}` : ''} → a bracket of ${shape.size}${shape.byes ? `, ${plural(shape.byes, 'bye')}` : ''}.`,
      left ? `${plural(left, 'player')} on the list ${left === 1 ? 'isn’t' : 'aren’t'} checked in and won’t be in it${open ? ' — they can take an open slot when they arrive' : ''}.` : '',
      shuffle ? 'The order is shuffled.' : '',
    ].filter(Boolean);
    if (!(await askConfirm(`Create the bracket? ${lines.join(' ')}`, { ok: 'Create bracket' }))) return;
    onBuild({ type: 'bracket.build', hold: true, stations: stations ?? stationsNow, ...(who === 'checked-in' ? { checkedInOnly: true as const } : {}), ...(open ? { open } : {}), ...(shuffle ? { shuffle: true as const } : {}) });
  };

  return (
    <div className="bb">
      <div className={cx('bb-summary', !canBuild && 'empty')} aria-live="polite">
        {canBuild ? (
          <>
            <span className="label">What you’ll get</span>
            <strong>{shape.size}-player bracket</strong>
            <span>
              {plural(n, 'player')}
              {open > 0 && ` + ${plural(open, 'open slot')}`} · {shape.byes ? plural(shape.byes, 'bye') : 'no byes'} · {shape.rounds} rounds · {plural(shape.matches, 'match', 'matches')}
            </span>
            <span className="bb-time">
              ≈ {duration(minutes)} at {plural(stations ?? stationsNow, 'station')}
            </span>
          </>
        ) : (
          <>
            <span className="label">Not enough players</span>
            <strong>{who === 'checked-in' ? `${plural(here.length, 'player')} checked in` : `${plural(list.length, 'player')} on the list`}</strong>
            <span>A bracket needs at least 2. {who === 'checked-in' ? 'Check players in on match day, or build with everyone on the list.' : 'Add players in step 1.'}</span>
          </>
        )}
      </div>

      <div className="bb-dials">
        <fieldset className="bb-dial">
          <legend className="label">Who goes in</legend>
          <div className="seg small" role="radiogroup">
            <button type="button" role="radio" aria-checked={who === 'checked-in'} className={cx(who === 'checked-in' && 'on')} onClick={() => setWho('checked-in')}>
              Checked in · {here.length}
            </button>
            <button type="button" role="radio" aria-checked={who === 'everyone'} className={cx(who === 'everyone' && 'on')} onClick={() => setWho('everyone')}>
              Everyone · {list.length}
            </button>
          </div>
          <p className="hint">
            {who === 'checked-in'
              ? notHere
                ? `${plural(notHere, 'registered player')} not here yet ${notHere === 1 ? 'stays' : 'stay'} on the list, outside the bracket.`
                : 'Everyone on the list is checked in.'
              : notHere
                ? `${notHere} of them ${notHere === 1 ? 'isn’t' : 'aren’t'} checked in — a no-show’s opponent wins by walkover.`
                : 'Everyone on the list is checked in.'}
          </p>
        </fieldset>

        <fieldset className="bb-dial">
          <legend className="label">Open slots for late arrivals</legend>
          <NumberField label="Slots held in round 1" value={openSlots} min={0} max={Math.max(0, most)} onChange={setOpenSlots} />
          <p className="hint">
            {most === 0
              ? 'Needs at least 2 players.'
              : open
                ? `Held against the top seeds after any byes. Fill one from match day when someone arrives, or close it (their opponent gets a bye). Up to ${most} with ${plural(n, 'player')}.`
                : `None held — once it starts, only HQ can fit a late arrival in (into a bye). Up to ${most} with ${plural(n, 'player')}.`}
          </p>
        </fieldset>

        <fieldset className="bb-dial">
          <legend className="label">Order</legend>
          <div className="seg small" role="radiogroup">
            <button type="button" role="radio" aria-checked={!shuffle} className={cx(!shuffle && 'on')} onClick={() => setShuffle(false)}>
              Player-list order
            </button>
            <button type="button" role="radio" aria-checked={shuffle} className={cx(shuffle && 'on')} onClick={() => setShuffle(true)}>
              Shuffle
            </button>
          </div>
          <p className="hint">{shuffle ? 'A random draw, made when you press Create. The player list keeps its order.' : 'Seed 1 is the top of the player list; byes go to the top seeds.'}</p>
        </fieldset>

        <fieldset className="bb-dial bb-pair">
          <legend className="label">Stations and timing</legend>
          <NumberField label="Stations" value={stations} min={1} max={64} onChange={setStations} />
          <NumberField label="Minutes a match (estimate)" value={perMatch} min={2} max={90} onChange={setPerMatch} />
        </fieldset>
      </div>

      {canBuild && !shuffle && <FirstRound players={inBracket} open={open} />}

      <div className="submit-bar">
        <span className="hint">{canBuild ? 'Nothing changes until you press Create.' : ''}</span>
        <button className="btn accent" disabled={!canBuild} onClick={() => void build()}>
          Create bracket
        </button>
      </div>
    </div>
  );
}

/** The first round as it will be built, folded away: "1 · Asha vs Open slot", "2 · Dev vs Bye". */
function FirstRound({ players, open }: { players: Player[]; open: number }) {
  const seeded = players.map((p, i) => ({ ...p, seed: i + 1 }));
  const name = new Map(seeded.map((p) => [p.id, `${p.seed} · ${p.name}`]));
  const rows = buildBracket(seeded, null, 'preview', open)
    .filter((m) => m.round === 0)
    .sort((a, b) => a.index - b.index);
  const side = (id: string | null, isOpen: boolean) => (id ? name.get(id) : <span className={isOpen ? 'bb-open' : 'bb-bye'}>{isOpen ? 'Open slot' : 'Bye'}</span>);
  return (
    <details className="setup-preview bb-preview">
      <summary>
        <span className="label">First round</span> {rows.length} matches — show
      </summary>
      <ol>
        {rows.map((m) => (
          <li key={m.id}>
            {side(m.a, !!m.open)} <em>vs</em> {side(m.b, !!m.open)}
          </li>
        ))}
      </ol>
    </details>
  );
}
