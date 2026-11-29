/*
 * The public live bracket (/b/<token>) — the pure parts, shared by the server (what it may say), the
 * public page and HQ's panel. Node-loadable: no browser globals, no db.ts (the public page must never
 * start the sync engine).
 *
 * The answer names players and nothing else: no player ids (they are derived from the phone), phones,
 * check-in times, on-spot details or winners' contact details. A player is told apart by seed.
 *
 * "Me": a player's key is a short keyed hash of the link's token and their player id, so it says nothing about
 * the phone and changes when HQ makes a new link. Only the QR check-in hands it out, to the player who just
 * proved their number at the venue; the bracket itself never carries keys, so nobody can claim to be someone
 * else. With ?me=<key> the answer adds that one player's card (name, in-game name, checked in or not), also
 * before the bracket is out. There is no lookup by phone here: nobody away from the venue can test who registered.
 */
import type { Store, TournamentEvent } from './types.ts';
import { matchNo, roundCount } from './bracket.ts';
import { newCheckInToken } from './checkin.ts';
import { campaignStoreNames, storeShortName } from './names.ts';
import { storeDate } from './recce.ts';
import { feederOf } from './day-ui.ts';
import { finalResult } from './winnerInput.ts';
import { sha256Hex } from './phone.ts';
import { marketingText } from './marketing.ts';

export interface PublicMatch {
  id: string;
  round: number; // 0 = first round
  index: number;
  no: number; // matchNo: the number on the card
  label?: string; // Toornament's match number ("1.1.2.1"), when the bracket came from Toornament
  a: string | null; // the player's name; null = not decided yet (or a bye's empty side)
  aIgn?: string; // in-game name, when HQ's list has one
  aSeed: number | null; // tells two players apart for "follow" — the player id would be a hash of the phone
  b: string | null;
  bIgn?: string;
  bSeed: number | null;
  winner: 'a' | 'b' | null;
  status: 'pending' | 'live' | 'done';
  bye: boolean;
  open?: true; // a first-round slot held for a late arrival
  walkover?: boolean;
  noShow?: true; // neither player came: both out
  score: string;
  station?: number; // only while it is live
}

export interface PublicBracketView {
  store: string; // short name
  city: string;
  campaign: string;
  game?: string;
  date: string; // yyyy-mm-dd
  rounds: number;
  matches: PublicMatch[];
  champion: string | null;
  updatedAt: string; // ISO — the latest match start / finish (else the store's last edit)
  info: PublicInfo;
  me?: PublicMe; // only when asked for with a key that matches a player
}

/** What a player needs before the day: where, when to report, and the rules — the same words as the night-before message. No start time: the bracket comes out when the desk releases it. */
export interface PublicInfo {
  address?: string;
  mapsUrl?: string; // http(s) only
  venue?: string; // where in the store
  reportingTime?: string;
  rules?: string[]; // one rule a line, without the leading dash
}

/** One player's own card. */
export interface PublicMe {
  key: string;
  name: string;
  ign?: string;
  seed: number;
  checkedIn: boolean;
}

/** A player's "me" key on this link: 12 hex characters of SHA-256(token, player id). */
export const playerKey = (token: string, playerId: string) => sha256Hex(`${token}\u0000me\u0000${playerId}`).slice(0, 12);

export const ME_KEY = /^[0-9a-f]{12}$/;

/** Where and when, from the store and the campaign's marketing settings (rules split into lines). */
export function publicInfo(store: Store, event: TournamentEvent): PublicInfo {
  const m = marketingText(event, event.marketing ?? {});
  const clean = (s: string | undefined) => (s ?? '').trim();
  const rules = /\[.* missing\]/.test(m.rules) ? [] : m.rules.split('\n').map((l) => l.replace(/^\s*[–—-]\s*/, '').trim()).filter(Boolean);
  const maps = clean(store.mapsUrl);
  return {
    ...(clean(store.address) ? { address: clean(store.address) } : {}),
    ...(/^https?:\/\//i.test(maps) ? { mapsUrl: maps } : {}),
    ...(clean(store.venue) ? { venue: clean(store.venue) } : {}),
    ...(clean(m.reportingTime) ? { reportingTime: clean(m.reportingTime) } : {}),
    ...(rules.length ? { rules } : {}),
  };
}

/** What anyone holding the store's bracket link may see. `siblingNames` are the campaign's store names (for the short name). `me`: a player's key, for their card. */
export function publicBracketView(store: Store, event: TournamentEvent, siblingNames: string[], me?: string): PublicBracketView {
  const day = store.day;
  const token = store.publicBracket?.token ?? '';
  const player = new Map(day.players.map((p) => [p.id, p]));
  const side = (id: string | null) => {
    const p = id ? player.get(id) : undefined;
    return p ? { name: p.name, ign: p.ign || undefined, seed: p.seed } : { name: null, ign: undefined, seed: null };
  };
  const matches: PublicMatch[] = [...day.matches]
    .sort((x, y) => x.round - y.round || x.index - y.index)
    .map((m) => {
      const [a, b] = [side(m.a), side(m.b)];
      const live = m.status === 'live';
      return {
        id: m.id,
        round: m.round,
        index: m.index,
        no: matchNo(m, day.matches),
        ...(m.toornament?.label ? { label: m.toornament.label } : {}),
        a: a.name,
        ...(a.ign ? { aIgn: a.ign } : {}),
        aSeed: a.seed,
        b: b.name,
        ...(b.ign ? { bIgn: b.ign } : {}),
        bSeed: b.seed,
        winner: m.winner && m.winner === m.a ? 'a' : m.winner && m.winner === m.b ? 'b' : null,
        status: m.status,
        bye: !!m.bye,
        ...(m.open ? { open: true as const } : {}),
        ...(m.walkover ? { walkover: true } : {}),
        ...(m.noShow ? { noShow: true as const } : {}),
        score: m.score,
        ...(live && m.station ? { station: m.station } : {}),
      };
    });
  const champion = finalResult(day.matches)?.winner;
  const times = day.matches.flatMap((m) => [m.startedAt, m.endedAt]).filter((t): t is string => !!t);
  const mine = token && typeof me === 'string' && ME_KEY.test(me) ? day.players.find((p) => playerKey(token, p.id) === me) : undefined;
  return {
    store: storeShortName(store.name, siblingNames),
    city: store.city,
    campaign: event.name,
    ...(event.games.length ? { game: event.games.join(' · ') } : {}),
    date: storeDate(store, event),
    rounds: roundCount(day.matches),
    matches,
    champion: (champion && player.get(champion)?.name) || null,
    updatedAt: times.sort().pop() ?? store.updatedAt ?? event.createdAt,
    info: publicInfo(store, event),
    ...(mine ? { me: { key: me!, name: mine.name, ...(mine.ign ? { ign: mine.ign } : {}), seed: mine.seed, checkedIn: !!day.checkIn[mine.id] } } : {}),
  };
}

/** The bracket view for a store, with the campaign's other stores supplying the short name. */
export const publicBracketOf = (store: Store, event: TournamentEvent, all: Iterable<Store>, me?: string) => publicBracketView(store, event, campaignStoreNames(all, event.id), me);

/* ---------- what a player's own matches say ---------- */

export type MyState =
  | { kind: 'waiting' } // no bracket yet
  | { kind: 'absent' } // the bracket is out and they aren't in it
  | { kind: 'live'; match: PublicMatch; opponent: string | null; station?: number }
  | { kind: 'next'; match: PublicMatch; opponent: string | null; soon: boolean }
  | { kind: 'out'; match: PublicMatch; by: string | null }
  | { kind: 'champion' };

/** Where a player stands, by seed: on now, next (and whether it's among the next few to be called), out, or champion. */
export function myState(matches: PublicMatch[], seed: number, total: number): MyState {
  if (!matches.length) return { kind: 'waiting' };
  const mine = matches.filter((m) => !m.bye && (m.aSeed === seed || m.bSeed === seed)).sort((x, y) => x.round - y.round);
  const anyMine = matches.some((m) => m.aSeed === seed || m.bSeed === seed);
  if (!anyMine) return { kind: 'absent' };
  const side = (m: PublicMatch) => (m.aSeed === seed ? 'a' : 'b');
  const other = (m: PublicMatch) => (side(m) === 'a' ? m.b : m.a);
  const live = mine.find((m) => m.status === 'live');
  if (live) return { kind: 'live', match: live, opponent: other(live), station: live.station };
  const lost = mine.find((m) => m.status === 'done' && m.winner !== null && m.winner !== side(m));
  if (lost) return { kind: 'out', match: lost, by: other(lost) };
  const doubleOut = mine.find((m) => m.status === 'done' && m.winner === null);
  if (doubleOut) return { kind: 'out', match: doubleOut, by: null };
  const final = matches.find((m) => m.round === total - 1 && m.index === 0);
  if (final && final.status === 'done' && final.winner && (final.winner === 'a' ? final.aSeed : final.bSeed) === seed) return { kind: 'champion' };
  // Their next one: the earliest match not done they're in, or the match their last win feeds (opponent still to be decided).
  const pending = mine.find((m) => m.status === 'pending');
  if (pending) return { kind: 'next', match: pending, opponent: other(pending), soon: upNextIds(matches).has(pending.id) };
  return { kind: 'waiting' };
}

/* ---------- the link (HQ's edits run inside updateStore) ---------- */

export const publicBracketUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/b/${token}`;

/** Turn the link on — makes the token the first time, keeps it after that. */
export function turnOnPublicBracket(s: Store, now: string, token: () => string = newCheckInToken) {
  if (!s.publicBracket) s.publicBracket = { token: token(), on: true, createdAt: now };
  else s.publicBracket.on = true;
}

export function turnOffPublicBracket(s: Store) {
  if (s.publicBracket) s.publicBracket.on = false;
}

/** New link: the old one stops working at once. On / off stays as it was. */
export function rotatePublicBracket(s: Store, now: string, token: () => string = newCheckInToken) {
  if (!s.publicBracket) return;
  s.publicBracket.token = token();
  s.publicBracket.createdAt = now;
}

/* ---------- the page ---------- */

/** The label on a card: "M5", and Toornament's number beside it when the bracket came from there ("M5 · #1.1.2.1"). */
export const matchLabel = (m: Pick<PublicMatch, 'no' | 'label'>) => (m.label ? `M${m.no} · #${m.label}` : `M${m.no}`);

/** How many matches the page marks "Up next" — the public can't see who has checked in, so it names the next few whose players are both known. */
export const UP_NEXT_COUNT = 4;

/** The next few matches to be called: not started, both players known, earliest round and position first. */
export function upNextIds(matches: PublicMatch[]): Set<string> {
  const ready = matches.filter((m) => m.status === 'pending' && !m.bye && m.a !== null && m.b !== null);
  return new Set(ready.sort((x, y) => x.round - y.round || x.index - y.index).slice(0, UP_NEXT_COUNT).map((m) => m.id));
}

/** Every match a player (by seed) is in — the ones to light up when following them. */
export const followPath = (matches: PublicMatch[], seed: number): Set<string> => new Set(matches.filter((m) => m.aSeed === seed || m.bSeed === seed).map((m) => m.id));

/** The earlier match whose winner fills this side of a card, for "Winner of M5" (round 0 has none). */
export const feederMatch = (m: PublicMatch, side: 0 | 1, all: PublicMatch[]): PublicMatch | undefined => feederOf(m, side, all) as PublicMatch | undefined;

/** What the page shows beside the title: "Updated 12 s ago", "Updated 3 min ago". */
export function agoText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
}

/** Reads the answer defensively: a proxy's error page or an older server must not blank the screen. */
export function readPublicBracket(body: unknown): PublicBracketView | null {
  const b = body as Partial<PublicBracketView> | null;
  if (!b || typeof b !== 'object' || !Array.isArray(b.matches) || typeof b.store !== 'string') return null;
  const matches = (b.matches as PublicMatch[]).filter((m) => m && typeof m.id === 'string' && Number.isInteger(m.round) && Number.isInteger(m.index));
  return {
    store: b.store,
    city: typeof b.city === 'string' ? b.city : '',
    campaign: typeof b.campaign === 'string' ? b.campaign : '',
    ...(typeof b.game === 'string' && b.game ? { game: b.game } : {}),
    date: typeof b.date === 'string' ? b.date : '',
    rounds: Number.isInteger(b.rounds) ? (b.rounds as number) : 0,
    matches,
    champion: typeof b.champion === 'string' ? b.champion : null,
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : '',
    info: readInfo(b.info),
    ...(readMe(b.me) ? { me: readMe(b.me)! } : {}),
  };
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function readInfo(v: unknown): PublicInfo {
  const i = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const maps = str(i.mapsUrl);
  const rules = Array.isArray(i.rules) ? i.rules.filter((r): r is string => typeof r === 'string' && !!r.trim()) : [];
  const out: PublicInfo = {};
  for (const k of ['address', 'venue', 'reportingTime'] as const) if (str(i[k])) out[k] = str(i[k]);
  if (maps && /^https?:\/\//i.test(maps)) out.mapsUrl = maps;
  if (rules.length) out.rules = rules;
  return out;
}

function readMe(v: unknown): PublicMe | null {
  const m = v as Partial<PublicMe> | null;
  if (!m || typeof m !== 'object' || typeof m.key !== 'string' || !ME_KEY.test(m.key) || typeof m.name !== 'string' || !Number.isInteger(m.seed)) return null;
  return { key: m.key, name: m.name, ...(typeof m.ign === 'string' && m.ign ? { ign: m.ign } : {}), seed: m.seed as number, checkedIn: m.checkedIn === true };
}
