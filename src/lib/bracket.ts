import type { Match, MatchDay, Player } from './types.ts';
import { uid } from './util.ts';

/* Single-elimination bracket. Round r, index i feeds round r+1, index floor(i/2). */

export function nextPow2(n: number) {
  let s = 1;
  while (s < n) s *= 2;
  return s;
}

export const isPow2 = (n: number) => n >= 1 && nextPow2(n) === n;

/**
 * How many first-round slots can be held open for late arrivals with `n` players in: the bracket may grow to at most 2n, so
 * every first-round match still has someone in it (an open slot always faces a player). 10 players → 6 (a bracket of 16).
 */
export function maxOpenSlots(n: number): number {
  if (n < 2) return 0;
  let p = 1;
  while (p * 2 <= 2 * n) p *= 2;
  return p - n;
}

/** The shape a bracket of `players` with `open` held slots takes: its size, the byes, rounds and real matches (open slots counted as matches). */
export function bracketShape(players: number, open = 0) {
  const size = Math.max(2, nextPow2(players + open));
  const byes = size - players - open;
  return { size, byes, rounds: Math.log2(size), matches: size - 1 - byes, firstRound: size / 2 - byes };
}

/**
 * About how long the bracket takes, in minutes: round by round, its matches in waves of `stations`, `perMatch` minutes a wave.
 * Byes take no time; open slots are counted as matches (they may be played).
 */
export function bracketMinutes(players: number, open: number, stations: number, perMatch: number): number {
  const { size, firstRound } = bracketShape(players, open);
  let total = Math.ceil(firstRound / Math.max(1, stations)) * perMatch;
  for (let n = size / 4; n >= 1; n /= 2) total += Math.ceil(n / Math.max(1, stations)) * perMatch;
  return total;
}

/** Standard seeding positions: 8 -> [1,8,4,5,2,7,3,6], so top seeds meet last and byes go to top seeds. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

const blank = (id: string, round: number, index: number, a: string | null, b: string | null): Match => ({
  id,
  round,
  index,
  a,
  b,
  winner: null,
  status: 'pending',
  score: '',
});

/** The same match, back to "not played": no winner, station, times, score or walkover. It is still the same Toornament match (`toornament`), whoever plays it. */
export const reopened = (m: Match): Match => {
  const r = blank(m.id, m.round, m.index, m.a, m.b);
  if (m.toornament) r.toornament = m.toornament;
  return r;
};

/* ---------- pasting the bracket in ---------- */

export type FeedMode = 'auto' | 'names' | 'pairs';
export interface FeedError {
  line: number; // 1-based line in the pasted text; 0 = the input as a whole
  message: string;
}
export interface ParsedFeed {
  mode: 'names' | 'pairs' | null; // null = nothing pasted, or auto mode couldn't decide (mixed input)
  names: string[]; // seed order (names), or pairing order (pairs)
  pairs: [string | null, string | null][] | null; // null = BYE
  errors: FeedError[];
}

const NUMBERING = /^\s*\d+\s*[.)]\s*/; // "1. ", "12) "
const STRONG = /\s+(?:vs\.?|v\/s|versus)\s+/i; // "A vs B"
const WEAK = /\s+(?:v\.?|-|–|—)\s+/i; // "A v B", "A - B" — only used when there's no "vs", so "Arjun V Rao vs Meera" works
const MAX_NAME = 80;

/**
 * Parse what the organiser pastes in. Either a seeded list (one name per line) or explicit
 * first-round pairings ("Asha vs Rohan", "Kabir vs BYE"). 'auto' decides from the lines and
 * rejects a mix; 'names' takes every line verbatim as a name (the escape hatch for names that
 * look like pairings, e.g. "Arjun V"). Nothing non-empty is dropped: every line becomes a
 * player or pairing, or an error pointing at it.
 */
export function parseFeed(text: string, mode: FeedMode = 'auto'): ParsedFeed {
  const errors: FeedError[] = [];
  const rows: { line: number; text: string }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const t = raw.replace(NUMBERING, '').replace(/\s+/g, ' ').trim();
    if (!t) errors.push({ line: i + 1, message: `“${raw.trim()}” is a number with no name after it.` });
    else rows.push({ line: i + 1, text: t });
  });
  if (!rows.length) return { mode: null, names: [], pairs: null, errors };

  const looksPair = (t: string) => STRONG.test(` ${t} `) || WEAK.test(` ${t} `);
  let use = mode === 'auto' ? null : mode;
  if (!use) {
    const pairRows = rows.filter((r) => looksPair(r.text));
    if (!pairRows.length) use = 'names';
    else if (pairRows.length === rows.length) use = 'pairs';
    else {
      // Mixed: point at the minority so the fix is obvious (ties: the single-name lines).
      const flagPairs = pairRows.length < rows.length - pairRows.length;
      for (const r of rows)
        if (looksPair(r.text) === flagPairs)
          errors.push({
            line: r.line,
            message: flagPairs
              ? `“${r.text}” looks like a pairing, but the other lines are single names. Paste one or the other — or choose “One name per line” if this is a name.`
              : `“${r.text}” is a single name, but the other lines are pairings. Write it as “${r.text} vs BYE” or pair it with someone.`,
          });
      return { mode: null, names: [], pairs: null, errors: sortErrors(errors) };
    }
  }

  const seen = new Map<string, number>(); // lower-cased name -> first line
  const add = (name: string, line: number) => {
    if (name.length > MAX_NAME) return errors.push({ line, message: `“${name.slice(0, 24)}…” is longer than ${MAX_NAME} characters.` }), false;
    const key = name.toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) return errors.push({ line, message: `“${name}” already appears on line ${first}. Names must be unique — add an initial or surname.` }), false;
    seen.set(key, line);
    return true;
  };
  const isBye = (s: string) => /^bye$/i.test(s);

  if (use === 'names') {
    const names: string[] = [];
    for (const r of rows) {
      if (isBye(r.text)) errors.push({ line: r.line, message: 'BYE isn’t a player — in a seeded list, byes are given to the top seeds automatically.' });
      else if (add(r.text, r.line)) names.push(r.text);
    }
    if (rows.length === 1 && !errors.length) errors.push({ line: rows[0].line, message: 'Only one player — a bracket needs at least two.' });
    if (names.length > 256) errors.push({ line: 0, message: `${names.length} players — the limit is 256.` });
    return { mode: 'names', names: errors.length ? [] : names, pairs: null, errors: sortErrors(errors) };
  }

  const pairs: [string | null, string | null][] = [];
  for (const r of rows) {
    const padded = ` ${r.text} `;
    const sides = padded.split(STRONG.test(padded) ? STRONG : WEAK).map((s) => s.trim());
    if (sides.length < 2) {
      errors.push({ line: r.line, message: `“${r.text}” has no “vs” — write each pairing as “Name vs Name” (or “Name vs BYE”).` });
      continue;
    }
    if (sides.length > 2) {
      errors.push({ line: r.line, message: `“${r.text}” has ${sides.length} sides — a pairing is exactly two players.` });
      continue;
    }
    if (sides.some((s) => !s)) {
      errors.push({ line: r.line, message: `“${r.text}” is missing a name on one side — use BYE for an empty slot.` });
      continue;
    }
    const [a, b] = sides;
    if (isBye(a) && isBye(b)) {
      errors.push({ line: r.line, message: 'A pairing can’t be BYE vs BYE.' });
      continue;
    }
    const ok = [a, b].map((s) => isBye(s) || add(s, r.line));
    if (ok.every(Boolean)) pairs.push([isBye(a) ? null : a, isBye(b) ? null : b]);
  }
  if (!errors.length && !isPow2(rows.length)) {
    const need = nextPow2(rows.length);
    errors.push({
      line: rows[rows.length - 1].line,
      message: `${rows.length} pairings — a bracket needs 1, 2, 4, 8, 16… Add ${need - rows.length} more “Name vs BYE” line${need - rows.length === 1 ? '' : 's'}.`,
    });
  }
  if (!errors.length && pairs.length > 128) errors.push({ line: 0, message: `${pairs.length} pairings — the limit is 128.` });
  if (errors.length) return { mode: 'pairs', names: [], pairs: null, errors: sortErrors(errors) };
  return { mode: 'pairs', names: pairs.flat().filter((n): n is string => !!n), pairs, errors };
}

const sortErrors = (e: FeedError[]) => e.sort((x, y) => x.line - y.line);

/* ---------- building and resolving ---------- */

/**
 * The full bracket for these players. Match ids are `${idPrefix}-${round}-${index}` when a
 * prefix is given (server commands: deterministic), else random (demo data).
 */
export function buildBracket(players: Player[], pairs?: [string | null, string | null][] | null, idPrefix?: string, open = 0): Match[] {
  let first: [string | null, string | null][];
  const held = new Set<number>(); // first-round matches whose empty side is an open slot
  if (pairs) {
    first = pairs;
  } else {
    // Seeds 1..n are the players, n+1..n+open the open slots (they meet the strongest players after the byes), the rest byes.
    const n = players.length;
    const size = Math.max(2, nextPow2(n + open));
    const bySeed = [...players].sort((x, y) => x.seed - y.seed);
    const order = seedOrder(size);
    first = [];
    for (let i = 0; i < size; i += 2) {
      first.push([bySeed[order[i] - 1]?.id ?? null, bySeed[order[i + 1] - 1]?.id ?? null]);
      if ([order[i], order[i + 1]].some((s) => s > n && s <= n + open)) held.add(i / 2);
    }
  }
  const id = (r: number, i: number) => (idPrefix ? `${idPrefix}-${r}-${i}` : uid());
  const matches = first.map(([a, b], i) => (held.has(i) && !!a !== !!b ? { ...blank(id(0, i), 0, i, a, b), open: true as const } : blank(id(0, i), 0, i, a, b)));
  const rounds = Math.log2(first.length * 2);
  for (let r = 1; r < rounds; r++) for (let i = 0; i < first.length / 2 ** r; i++) matches.push(blank(id(r, i), r, i, null, null));
  return resolve(matches).matches;
}

/**
 * Push winners forward and auto-advance first-round byes. A pending match simply takes its
 * new participants. A match that has started (live or done) is never re-pointed at different
 * players: it is left as it was and reported in `disturbed`, and the caller must reject the
 * change (audit §6.16) — e.g. undoing a result whose next match is already being played.
 */
export function resolve(input: Match[]): { matches: Match[]; disturbed: Match[] } {
  const m = input.map((x) => ({ ...x }));
  const at = new Map(m.map((x) => [`${x.round}:${x.index}`, x]));
  const disturbed: Match[] = [];
  const rounds = roundCount(m);
  for (let r = 0; r < rounds; r++) {
    for (const x of m.filter((x) => x.round === r)) {
      if (r === 0) {
        if (!!x.a !== !!x.b && x.status === 'pending' && !x.open) Object.assign(x, { winner: x.a ?? x.b, status: 'done', bye: true });
        continue;
      }
      const fa = at.get(`${r - 1}:${x.index * 2}`);
      const fb = at.get(`${r - 1}:${x.index * 2 + 1}`);
      const a = fa?.winner ?? null;
      const b = fb?.winner ?? null;
      // Nobody comes out of a feeder that is done with no winner (a double no-show, or a match that got nobody from both sides).
      const gone = (f?: Match) => !!f && f.status === 'done' && !f.winner;
      const passOn: Partial<Match> | null =
        gone(fa) && gone(fb) ? { a: null, b: null, winner: null, status: 'done', bye: true } : (gone(fa) && b) || (gone(fb) && a) ? { a, b, winner: a ?? b, status: 'done', bye: true } : null;
      const auto = !!x.bye; // a later-round bye is always one of these: it follows its feeders
      if (passOn) {
        if (auto && x.a === passOn.a && x.b === passOn.b && x.winner === passOn.winner) continue;
        if (x.status !== 'pending' && !auto) {
          disturbed.push(x);
          continue;
        }
        Object.assign(x, passOn);
        continue;
      }
      if (a === x.a && b === x.b && !auto) continue;
      if (x.status !== 'pending' && !auto) {
        disturbed.push(x);
        continue;
      }
      // An ordinary pending match (again): a bye whose no-show was undone goes back to waiting on its feeders.
      delete x.bye;
      Object.assign(x, { a, b, winner: null, status: 'pending' });
    }
  }
  return { matches: m, disturbed };
}

export const roundCount = (m: Match[]) => (m.length ? Math.max(...m.map((x) => x.round)) + 1 : 0);

export function roundName(r: number, total: number) {
  const left = total - r;
  if (left === 1) return 'Final';
  if (left === 2) return 'Semifinals';
  if (left === 3) return 'Quarterfinals';
  return `Round of ${2 ** left}`;
}

export function matchNo(m: Match, all: Match[]) {
  return all.filter((x) => x.round < m.round || (x.round === m.round && x.index < m.index)).length + 1;
}

/** "M5", and Toornament's number beside it when the match has one ("M5 · #1.1.2.1") — for text; cards show the number as a small muted span instead. */
export const matchTitle = (m: Match, all: Match[]) => `M${matchNo(m, all)}${m.toornament?.label ? ` · #${m.toornament.label}` : ''}`;

export function nextOf(m: Match, all: Match[]) {
  return all.find((x) => x.round === m.round + 1 && x.index === Math.floor(m.index / 2));
}

/**
 * The match a result has already fed into and that has started or been played — what blocks undoing it. A later-round bye
 * (from a double no-show) is looked through: it simply follows its feeders, so the match after it is the one that counts.
 */
export function startedAfter(m: Match, all: Match[]): Match | null {
  let n = nextOf(m, all);
  while (n && n.bye && n.round > 0) n = nextOf(n, all);
  return n && n.status !== 'pending' ? n : null;
}

/** Undo a result / cancel a live match — allowed only while the follow-on match hasn't started. */
export function canUndo(m: Match, all: Match[]) {
  return m.status !== 'pending' && !m.bye && (m.status === 'live' || !startedAfter(m, all));
}

/* ---------- the call queue ---------- */

export interface QueueItem {
  match: Match;
  since: string; // when both players became available
}

/** The round Up next calls from: the earliest with a match still to play (byes don't count); null once every match is played. */
export function currentRound(matches: Match[]): number | null {
  const open = matches.filter((m) => !m.bye && m.status !== 'done');
  return open.length ? Math.min(...open.map((m) => m.round)) : null;
}

export interface RoundProgress {
  round: number;
  done: number; // played (byes left out)
  live: number;
  total: number; // real matches in the round
}

/** Each round with real matches in it: how many are played, being played, and in all — for the progress strip. */
export function roundProgress(matches: Match[]): RoundProgress[] {
  return Array.from({ length: roundCount(matches) }, (_, round) => {
    const real = matches.filter((m) => m.round === round && !m.bye);
    return { round, done: real.filter((m) => m.status === 'done').length, live: real.filter((m) => m.status === 'live').length, total: real.length };
  }).filter((r) => r.total > 0);
}

export interface Queue {
  live: Match[];
  ready: QueueItem[]; // both players checked in, not playing, in the round being played — call these next, in order
  held: QueueItem[]; // ready too, but in a later round: Up next waits until `round` is finished (HQ / the admin can still start one from the bracket)
  round: number | null; // the round being played (currentRound)
  waiting: { match: Match; missing: string[] }[]; // opponent known but someone hasn't checked in
  upcoming: Match[]; // waiting on another match's result
  freeStations: number[];
  champion: string | null;
  open: Match[]; // first-round slots held for late arrivals: fill one, or close it (a bye) — the round can't finish until they are
}

/**
 * Who should play next. A match is ready when both players are known and checked in.
 * Rounds are played one at a time: only the round being played (the earliest with a match left) is
 * suggested; ready matches of later rounds wait in `held` until it is finished. Within the round, who
 * has been waiting longest goes first, then bracket order.
 */
export function computeQueue(day: MatchDay): Queue {
  const { matches, checkIn } = day;
  const played = matches.filter((m) => m.status === 'done' && !m.bye);
  const availableSince = (pid: string) => {
    const ends = played.filter((m) => m.a === pid || m.b === pid).map((m) => m.endedAt ?? '');
    return [checkIn[pid] ?? '', ...ends].sort().pop() ?? '';
  };

  const live = matches.filter((m) => m.status === 'live').sort((x, y) => (x.station ?? 0) - (y.station ?? 0));
  const busy = new Set(live.flatMap((m) => [m.a, m.b]));
  const open = matches.filter((m) => m.status === 'pending' && m.a && m.b);
  const round = currentRound(matches);
  const candidates = open
    .filter((m) => checkIn[m.a!] && checkIn[m.b!] && !busy.has(m.a) && !busy.has(m.b))
    .map((match) => ({ match, since: [availableSince(match.a!), availableSince(match.b!)].sort().pop()! }))
    .sort((x, y) => x.match.round - y.match.round || x.since.localeCompare(y.since) || x.match.index - y.match.index);
  const ready = candidates.filter((x) => x.match.round === round);
  const held = candidates.filter((x) => x.match.round !== round);
  const waiting = open
    .filter((m) => !checkIn[m.a!] || !checkIn[m.b!])
    .map((match) => ({ match, missing: [match.a!, match.b!].filter((p) => !checkIn[p]) }));
  const upcoming = matches.filter((m) => m.status === 'pending' && m.round > 0 && !!m.a !== !!m.b);

  const used = new Set(live.map((m) => m.station));
  const freeStations = Array.from({ length: day.stations }, (_, i) => i + 1).filter((s) => !used.has(s));
  const final = matches.find((m) => m.round === roundCount(matches) - 1);

  const openSlots = matches.filter((m) => m.open && m.status === 'pending').sort((x, y) => x.index - y.index);
  return { live, ready, held, round, waiting, upcoming, freeStations, champion: final?.winner ?? null, open: openSlots };
}
