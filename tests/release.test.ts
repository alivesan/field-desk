/*
 * The bracket goes out after the group photo: a bracket built or loaded with `hold` waits — players, the venue
 * screen and match calls don't get it — until the desk takes the group photo and releases it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, CommandError, dayVersion, validateCommand, type Command, type CommandContext } from '../src/lib/commands.ts';
import { bracketOut, bracketTime, bracketWaiting, hasGroupPhoto, indiaTime, releaseBracket, releaseIsEarly } from '../src/lib/release.ts';
import { publicBracketView } from '../src/lib/publicBracket.ts';
import { validateDocument } from '../src/lib/schema.ts';
import { loadCommand } from '../src/lib/toornament-auto.ts';
import type { Player, Store, TournamentEvent } from '../src/lib/types.ts';

const event: TournamentEvent = { id: 'e1', name: 'Test Cup', date: '2026-12-05', games: ['Tekken 8'], collateral: [], gameReadyTarget: 0, minDownMbps: 0, createdAt: '2026-10-01T00:00:00.000Z' };
let seq = 0;
const ctx = (): CommandContext => ({ commandId: `r${++seq}`, now: '2026-12-05T07:00:00.000Z', actor: { principal: 'super', name: 'HQ', role: 'super' }, event });
const players = (n: number): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, seed: i + 1 }));
const store = (): Store => ({ id: 's1', eventId: 'e1', name: 'Store', city: '', address: '', admin: '', pin: null, recce: {} as Store['recce'], day: { players: [], checkIn: {}, matches: [], stations: 2 } });
const run = (s: Store, cmd: Command) => applyCommand(s, cmd, ctx());
const checkAll = (s: Store): Store => ({ ...s, day: { ...s.day, checkIn: Object.fromEntries(s.day.players.map((p) => [p.id, '2026-12-05T06:00:00.000Z'])) } });
const firstReal = (s: Store) => s.day.matches.find((m) => m.round === 0 && m.a && m.b)!;

test('a bracket loaded or built with hold waits; without hold it is out at once (older callers)', () => {
  const held = checkAll(run(store(), { type: 'bracket.load', base: 0, players: players(4), hold: true }));
  assert.equal(held.day.bracketHeld, true);
  assert.deepEqual([bracketOut(held.day), bracketWaiting(held.day)], [false, true]);
  const open = run(store(), { type: 'bracket.load', base: 0, players: players(4) });
  assert.equal(open.day.bracketHeld, undefined);
  assert.equal(bracketOut(open.day), true);

  let built = checkAll(run(store(), { type: 'players.set', base: 0, players: players(6) }));
  built = run(built, { type: 'bracket.build', base: dayVersion(built), hold: true });
  assert.equal(built.day.bracketHeld, true);
  assert.throws(() => validateCommand({ type: 'bracket.build', base: 0, hold: false }), CommandError);
  assert.equal(loadCommand({ ...store(), day: { ...store().day, version: 3 } }, { players: players(2), pairs: null, nodes: [] } as never).hold, true, 'Toornament imports ask for the hold');
});

test('while held no match can be called; released, play goes on; a reset drops the hold', () => {
  const held = checkAll(run(store(), { type: 'bracket.load', base: 0, players: players(4), hold: true }));
  const m = firstReal(held);
  assert.throws(() => run(held, { type: 'match.start', base: dayVersion(held), matchId: m.id, station: 1 }), /isn’t out yet — take the group photo/);
  const released: Store = structuredClone(held);
  releaseBracket(released.day, '2026-12-05T07:05:00.000Z', 'Rhea');
  assert.deepEqual([released.day.bracketHeld, released.day.releasedBy, bracketOut(released.day)], [undefined, 'Rhea', true]);
  const live = run(released, { type: 'match.start', base: dayVersion(released), matchId: m.id, station: 1 });
  assert.equal(live.day.matches.find((x) => x.id === m.id)!.status, 'live');
  const reset = run(held, { type: 'bracket.reset', base: dayVersion(held) });
  assert.equal(reset.day.bracketHeld, undefined);
});

test('players and the screen see a held bracket as not out', () => {
  const held = checkAll(run(store(), { type: 'bracket.load', base: 0, players: players(4), hold: true }));
  const v = publicBracketView(held, event, []);
  assert.deepEqual([v.matches.length, v.rounds, v.champion], [0, 0, null]);
  const released: Store = structuredClone(held);
  releaseBracket(released.day, '2026-12-05T07:05:00.000Z', 'Rhea');
  assert.equal(publicBracketView(released, event, []).matches.length, 3);
});

test('the group photo and release fields are validated; time and photo helpers', () => {
  const held = checkAll(run(store(), { type: 'bracket.load', base: 0, players: players(4), hold: true }));
  const doc = (day: object) => ({ ...held, day: { ...held.day, ...day } });
  const problems = (day: object) => validateDocument('stores', doc(day), { events: { e1: event } } as never).filter((p) => /groupPhotos|bracketHeld|releasedAt|releasedBy/.test(p));
  assert.deepEqual(problems({}), []);
  assert.ok(problems({ bracketHeld: false }).length, 'bracketHeld is true or absent');
  assert.ok(problems({ releasedAt: 'later' }).length);
  assert.ok(problems({ groupPhotos: 'x' }).length);
  assert.equal(hasGroupPhoto({ groupPhotos: [] }), false);
  assert.equal(bracketTime(undefined), '12:30');
  assert.equal(bracketTime({ toornamentAuto: { from: '13:00' } }), '13:00');
  assert.equal(indiaTime(new Date('2026-12-05T06:40:00.000Z')), '12:10');
  assert.equal(releaseIsEarly(undefined, new Date('2026-12-05T06:40:00.000Z')), true, '12:10 is before 12:30');
  assert.equal(releaseIsEarly(undefined, new Date('2026-12-05T07:00:00.000Z')), false, '12:30 is on time');
});
