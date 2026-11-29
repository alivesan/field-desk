/*
 * Player ids made from phone numbers, salted per campaign (phone.ts playerIdFor / sharedPlayerId).
 *
 * Before campaigns had a salt, an id was an unsalted hash of the number: an admin, who sees every player's id and the last
 * 4 digits, could hash the ~10⁶ possible numbers and get them all back. `rekeyPlayers` moves one store's players from those
 * old ids to salted ones — everywhere the id appears in the store (bracket, check-ins, walk-ins, winners…). Ids it can't
 * explain (no number, a name-based id, a number changed since) stay as they are.
 */
import { randomBytes } from 'node:crypto';
import { playerIdFor, sharedPlayerId } from '../src/lib/phone.ts';
import type { Store } from '../src/lib/types.ts';

export const PLAYER_SALT = /^[\w-]{16,64}$/;
export const newPlayerSalt = () => randomBytes(16).toString('base64url');

/** The old (unsalted) id → the salted one, for each of the store's players whose id came from their number. */
export function playerRekeys(store: Store, salt: string): Map<string, string> {
  const out = new Map<string, string>();
  const players = store.day?.players ?? [];
  const taken = new Set(players.map((p) => p.id));
  for (const p of players) {
    if (!p.phone) continue;
    const m = /^(.*?)(-\d+)?$/.exec(p.id)!;
    const [base, suffix = ''] = [m[1], m[2]];
    const next = base === playerIdFor(p.phone, p.name) ? playerIdFor(p.phone, p.name, salt) : base === playerIdFor(undefined, `${p.phone} ${p.name}`) ? sharedPlayerId(p.phone, p.name, salt) : null;
    if (!next) continue;
    const id = `${next}${suffix}`;
    if (id === p.id || taken.has(id)) continue; // never merge two players
    taken.add(id);
    out.set(p.id, id);
  }
  return out;
}

/** The store with those players' ids changed wherever they appear (a quoted id is unique text: 16 random-looking characters). */
export function rekeyPlayers(store: Store, salt: string): Store | null {
  const map = playerRekeys(store, salt);
  if (!map.size) return null;
  let text = JSON.stringify(store);
  for (const [from, to] of map) text = text.split(JSON.stringify(from)).join(JSON.stringify(to));
  return JSON.parse(text) as Store;
}
