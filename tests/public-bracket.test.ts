import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBracket } from '../src/lib/bracket.ts';
import { agoText, feederMatch, followPath, matchLabel, myPath, myState, openingNote, playerKey, playerRoundName, playerRoundShort, publicBracketUrl, publicBracketView, publicInfo, readPublicBracket, rotatePublicBracket, turnOffPublicBracket, turnOnPublicBracket, upNextIds, UP_NEXT_COUNT } from '../src/lib/publicBracket.ts';
import { validateDocument } from '../src/lib/schema.ts';
import { fixtureEvent, fixtureStore } from './helpers/server.ts';
import type { Match, Player, Store } from '../src/lib/types.ts';

/* The public live bracket: what the payload may say, "Up next", following a player, and HQ's link edits. */

const players: Player[] = [
  { id: 'hash-a', name: 'Asha Rao', seed: 1, phone: '9820011111', ign: 'AshaX' },
  { id: 'hash-b', name: 'Vikram', seed: 2, phone: '9820022222' },
  { id: 'hash-c', name: 'Meera Nair', seed: 3, phone: '9820033333', ign: 'MN' },
  { id: 'hash-d', name: 'Kabir Singh', seed: 4, phoneEnd: '4444' },
];

/** A 4-player bracket: seeds 1 v 4 and 2 v 3 in round 0, the final in round 1. */
function day(over: (m: Match[]) => void = () => {}) {
  const matches = buildBracket(players, null, 'm');
  over(matches);
  const checkIn: Record<string, string> = { 'hash-a': '2026-10-24T09:01:00.000Z', 'hash-b': '2026-10-24T09:02:00.000Z' };
  return { players, checkIn, matches, stations: 2, version: 3 };
}
const store = (d: object = day(), over: Record<string, unknown> = {}) => fixtureStore('s1', 'e1', null, { name: 'ASUS ROG Exclusive Store — Croma Andheri', day: d, ...over }) as unknown as Store;
const event = fixtureEvent('e1', { games: ['Tekken 8'] }) as any;
const view = (s = store()) => publicBracketView(s, event, [s.name, 'ASUS ROG Exclusive Store — Croma Bandra']);
const at = (m: Match[], r: number, i: number) => m.find((x) => x.round === r && x.index === i)!;

test('view: header, short name, date, game and the bracket’s shape', () => {
  const v = view();
  assert.equal(v.store, 'Croma Andheri');
  assert.equal(v.city, 'Testville');
  assert.equal(v.campaign, 'Synthetic Campaign');
  assert.equal(v.game, 'Tekken 8');
  assert.equal(v.date, '2026-10-24');
  assert.equal(v.rounds, 2);
  assert.equal(v.matches.length, 3);
  assert.deepEqual(v.matches.map((m) => [m.round, m.index, m.no]), [[0, 0, 1], [0, 1, 2], [1, 0, 3]]);
  assert.equal(view(store(day(), { date: '2026-10-25' })).date, '2026-10-25', 'the store’s own day wins');
  assert.equal('game' in publicBracketView(store(), fixtureEvent('e1', { games: [] }) as any, []), false);
});

test('view: names, in-game names and seeds — never ids, phones or check-ins', () => {
  const v = view();
  const first = v.matches[0];
  assert.deepEqual([first.a, first.aIgn, first.aSeed, first.b, first.bIgn, first.bSeed], ['Asha Rao', 'AshaX', 1, 'Kabir Singh', undefined, 4]);
  assert.equal(v.matches[2].a, null, 'the final is waiting on both semifinals');
  assert.equal(v.matches[2].aSeed, null);
  const text = JSON.stringify(v);
  for (const secret of ['9820011111', '9820022222', '9820033333', '4444', 'hash-a', 'hash-d', '2026-10-24T09:01', 'phone', 'checkIn']) assert.ok(!text.includes(secret), `${secret} leaked: ${text}`);
  // exactly these keys per match, nothing else rides along
  const keys = new Set(v.matches.flatMap((m) => Object.keys(m)));
  assert.deepEqual([...keys].sort(), ['a', 'aIgn', 'aSeed', 'b', 'bIgn', 'bSeed', 'id', 'index', 'no', 'round', 'score', 'status', 'bye', 'winner'].sort());
  assert.deepEqual(Object.keys(v).sort(), ['campaign', 'champion', 'city', 'date', 'game', 'info', 'matches', 'rounds', 'store', 'updatedAt']);
});

test('view: winner is a or b, a station shows only while live, W/O and score pass through', () => {
  const v = view(
    store(
      day((m) => {
        Object.assign(at(m, 0, 0), { status: 'done', winner: 'hash-d', score: '2-1', endedAt: '2026-10-24T10:00:00.000Z', station: 1 });
        Object.assign(at(m, 0, 1), { status: 'live', station: 2, startedAt: '2026-10-24T10:05:00.000Z' });
      }),
    ),
  );
  const [done, live, final] = v.matches;
  assert.deepEqual([done.winner, done.status, done.score, done.station], ['b', 'done', '2-1', undefined]);
  assert.deepEqual([live.winner, live.status, live.station], [null, 'live', 2]);
  assert.equal(final.status, 'pending');
  const wo = view(store(day((m) => Object.assign(at(m, 0, 0), { status: 'done', winner: 'hash-a', score: 'W/O', walkover: true })))).matches[0];
  assert.deepEqual([wo.winner, wo.walkover], ['a', true]);
});

test('view: byes, the champion and updatedAt', () => {
  const three = players.slice(0, 3);
  const bye = publicBracketView(store({ players: three, checkIn: {}, matches: buildBracket(three, null, 'b'), stations: 1, version: 1 }), event, []);
  const first = bye.matches.filter((m) => m.round === 0);
  assert.ok(first.some((m) => m.bye && m.winner === 'a' && m.b === null), JSON.stringify(first));
  assert.equal(bye.champion, null);

  const played = view(
    store(
      day((m) => {
        Object.assign(at(m, 0, 0), { status: 'done', winner: 'hash-a', endedAt: '2026-10-24T10:00:00.000Z' });
        Object.assign(at(m, 0, 1), { status: 'done', winner: 'hash-c', endedAt: '2026-10-24T10:20:00.000Z' });
        Object.assign(at(m, 1, 0), { a: 'hash-a', b: 'hash-c', status: 'done', winner: 'hash-c', startedAt: '2026-10-24T10:30:00.000Z', endedAt: '2026-10-24T10:50:00.000Z' });
      }),
    ),
  );
  assert.equal(played.champion, 'Meera Nair');
  assert.equal(played.updatedAt, '2026-10-24T10:50:00.000Z');
  assert.equal(view(store(day(), { updatedAt: '2026-10-24T08:00:00.000Z' })).updatedAt, '2026-10-24T08:00:00.000Z', 'nothing played: the store’s last edit');
  assert.equal(view().champion, null);
  const none = publicBracketView(store({ players, checkIn: {}, matches: [], stations: 1 }), event, []);
  assert.deepEqual([none.rounds, none.matches, none.champion], [0, [], null]);
});

test('upNextIds: pending matches with both players, earliest first, at most UP_NEXT_COUNT', () => {
  const eight = Array.from({ length: 8 }, (_, i): Player => ({ id: `x${i}`, name: `Player ${i + 1}`, seed: i + 1 }));
  const v = publicBracketView(store({ players: eight, checkIn: {}, matches: buildBracket(eight, null, 'e'), stations: 2, version: 1 }), event, []);
  const next = upNextIds(v.matches);
  assert.equal(next.size, UP_NEXT_COUNT);
  assert.deepEqual([...next], v.matches.filter((m) => m.round === 0).slice(0, UP_NEXT_COUNT).map((m) => m.id));
  // a live or finished match is not "up next"; the queue moves on
  const moved = v.matches.map((m, i) => (i === 0 ? { ...m, status: 'live' as const } : i === 1 ? { ...m, status: 'done' as const } : m));
  assert.ok(!upNextIds(moved).has(v.matches[0].id) && !upNextIds(moved).has(v.matches[1].id));
  assert.deepEqual([...upNextIds(moved)], v.matches.slice(2, 4).map((m) => m.id), 'the queue moves on to the next two');
  // a match waiting on a result isn't named, and neither is a bye
  assert.deepEqual([...upNextIds(view().matches)].length, 2);
  assert.ok(!upNextIds(view().matches).has(view().matches[2].id));
  const byes = publicBracketView(store({ players: players.slice(0, 3), checkIn: {}, matches: buildBracket(players.slice(0, 3), null, 'b'), stations: 1 }), event, []).matches;
  for (const id of upNextIds(byes)) assert.ok(!byes.find((m) => m.id === id)!.bye);
});

test('followPath: every match a seed is in; feederMatch and matchLabel', () => {
  const v = view(
    store(
      day((m) => {
        Object.assign(at(m, 0, 0), { status: 'done', winner: 'hash-a' });
        Object.assign(at(m, 1, 0), { a: 'hash-a' });
      }),
    ),
  );
  assert.deepEqual([...followPath(v.matches, 1)].sort(), [v.matches[0].id, v.matches[2].id].sort());
  assert.deepEqual([...followPath(v.matches, 3)], [v.matches[1].id]);
  assert.deepEqual([...followPath(v.matches, 99)], []);
  const final = v.matches[2];
  assert.equal(feederMatch(final, 0, v.matches)?.id, v.matches[0].id);
  assert.equal(feederMatch(final, 1, v.matches)?.id, v.matches[1].id);
  assert.equal(feederMatch(v.matches[0], 0, v.matches), undefined);
  assert.equal(matchLabel(final), 'M3');
});

test('link edits: the first On makes the token, later ones keep it; a new link changes it and keeps On / Off', () => {
  const s = store();
  const tokens = ['tok_first-0000000001', 'tok_second-000000002'];
  let n = 0;
  const next = () => tokens[n++];
  turnOnPublicBracket(s, '2026-10-24T08:00:00.000Z', next);
  assert.deepEqual(s.publicBracket, { token: tokens[0], on: true, createdAt: '2026-10-24T08:00:00.000Z' });
  turnOffPublicBracket(s);
  assert.equal(s.publicBracket!.on, false);
  assert.equal(s.publicBracket!.token, tokens[0], 'Off keeps the token');
  turnOnPublicBracket(s, '2026-10-24T09:00:00.000Z', next);
  assert.deepEqual(s.publicBracket, { token: tokens[0], on: true, createdAt: '2026-10-24T08:00:00.000Z' }, 'On again is the same link');
  rotatePublicBracket(s, '2026-10-24T10:00:00.000Z', next);
  assert.deepEqual(s.publicBracket, { token: tokens[1], on: true, createdAt: '2026-10-24T10:00:00.000Z' });
  turnOffPublicBracket(s);
  rotatePublicBracket(s, '2026-10-24T11:00:00.000Z', () => 'tok_third-00000000003');
  assert.equal(s.publicBracket!.on, false, 'a new link while Off stays Off');
  const bare = store();
  rotatePublicBracket(bare, 'x');
  turnOffPublicBracket(bare);
  assert.equal(bare.publicBracket, undefined, 'nothing to rotate or turn off before the first On');
  // real tokens are url-safe and long enough for the schema
  const real = store();
  turnOnPublicBracket(real, '2026-10-24T08:00:00.000Z');
  assert.match(real.publicBracket!.token, /^[A-Za-z0-9_-]{24}$/);
  assert.deepEqual(validateDocument('stores', real, { events: { e1: event } }), []);
  assert.equal(publicBracketUrl('https://fieldesk.example/', 'abc'), 'https://fieldesk.example/b/abc');
});

test('schema: publicBracket is optional; its token, flag and time are checked; tokens are unique across stores', () => {
  const ctx = (stores?: Record<string, Store>) => ({ events: { e1: event }, stores });
  const ok = { token: 'tok_synthetic-000001', on: true, createdAt: '2026-10-24T08:00:00.000Z' };
  assert.deepEqual(validateDocument('stores', store(day(), { publicBracket: ok }), ctx()), []);
  const bad = (publicBracket: unknown) => validateDocument('stores', store(day(), { publicBracket }), ctx());
  assert.ok(bad('nope').some((p) => /^publicBracket: must be an object/.test(p)));
  for (const token of ['short', 'has space not ok!', 'x'.repeat(65), 5, undefined]) assert.ok(bad({ ...ok, token }).some((p) => /^publicBracket\.token: must be 16–64/.test(p)), String(token));
  assert.ok(bad({ ...ok, on: 'yes' }).some((p) => /^publicBracket\.on/.test(p)));
  assert.ok(bad({ ...ok, createdAt: 'yesterday' }).some((p) => /^publicBracket\.createdAt/.test(p)));
  const other = fixtureStore('s2', 'e1', null, { publicBracket: ok }) as unknown as Store;
  assert.ok(validateDocument('stores', store(day(), { publicBracket: ok }), ctx({ s2: other })).some((p) => /publicBracket\.token: is already used by another store/.test(p)));
});

test('agoText and readPublicBracket', () => {
  assert.deepEqual([0, 12400, 59000, 61000, 3 * 60000, 3600000].map(agoText), ['0 s ago', '12 s ago', '59 s ago', '1 min ago', '3 min ago', '1 h ago']);
  assert.equal(agoText(-5), '0 s ago');
  const v = view();
  assert.deepEqual(readPublicBracket(JSON.parse(JSON.stringify(v))), v);
  for (const junk of [null, 'x', 5, {}, { store: 'a' }, { store: 'a', matches: 'no' }]) assert.equal(readPublicBracket(junk), null);
  const lenient = readPublicBracket({ store: 'S', matches: [null, { id: 5 }, { id: 'm', round: 0, index: 0 }], rounds: 'two', champion: 7 })!;
  assert.deepEqual([lenient.matches.length, lenient.rounds, lenient.champion, lenient.city, lenient.date], [1, 0, null, '', '']);
});

test('info: where and when to report and the rules, from the store and the campaign — no start time, only http(s) Maps links', () => {
  const s = store(day(), { address: '  12 Link Road, Andheri  ', mapsUrl: 'https://maps.app.goo.gl/abc', venue: 'Gaming zone, 1st floor' });
  const i = publicInfo(s, event);
  assert.equal(i.address, '12 Link Road, Andheri');
  assert.equal(i.mapsUrl, 'https://maps.app.goo.gl/abc');
  assert.equal(i.venue, 'Gaming zone, 1st floor');
  assert.equal(i.reportingTime, '11:00 AM', 'the same default as the night-before message');
  assert.ok(i.rules!.length > 5 && i.rules!.every((r) => !/^[–—-]/.test(r)), 'Tekken rules, one per line, without the dash');
  assert.equal('firstMatch' in i, false, 'no start time: the desk decides when the bracket is out');
  assert.equal(publicInfo(store(day(), { mapsUrl: 'javascript:alert(1)' }), event).mapsUrl, undefined);
  const own = publicInfo(s, { ...event, marketing: { reportingTime: '10:30 AM', rules: '– Be on time\n– Bring ID' } });
  assert.deepEqual([own.reportingTime, own.rules], ['10:30 AM', ['Be on time', 'Bring ID']]);
  assert.equal(publicInfo(s, fixtureEvent('e1', { games: ['Chess'] }) as any).rules, undefined, 'no stock rules for another game, and no "[missing]" text');
});

test('me: only a matching key adds the card; the bracket never carries keys; a new link changes every key', () => {
  const linked = store(day(), { publicBracket: { token: 'brk_synthetic_0000000001', on: true, createdAt: '2026-10-24T08:00:00.000Z' } });
  const key = playerKey('brk_synthetic_0000000001', 'hash-a');
  assert.match(key, /^[0-9a-f]{12}$/);
  const v = publicBracketView(linked, event, [], key);
  assert.deepEqual(v.me, { key, name: 'Asha Rao', ign: 'AshaX', seed: 1, checkedIn: true });
  assert.equal(publicBracketView(linked, event, [], playerKey('brk_synthetic_0000000001', 'hash-c'))!.me!.checkedIn, false);
  for (const bad of [undefined, '', 'nope', key.toUpperCase(), '000000000000', `${key}0`]) assert.equal(publicBracketView(linked, event, [], bad).me, undefined, String(bad));
  assert.equal(publicBracketView(store(), event, [], key).me, undefined, 'no link, no card');
  const text = JSON.stringify(publicBracketView(linked, event, []));
  for (const p of players) assert.ok(!text.includes(playerKey('brk_synthetic_0000000001', p.id)), 'no keys in the bracket itself');
  assert.notEqual(playerKey('brk_synthetic_0000000002', 'hash-a'), key);
  // the card rides through the client reader; junk is dropped
  assert.deepEqual(readPublicBracket(JSON.parse(JSON.stringify(v)))!.me, v.me);
  assert.equal(readPublicBracket({ ...JSON.parse(JSON.stringify(v)), me: { key: 'x', name: 'A', seed: 1 } })!.me, undefined);
  assert.deepEqual(readPublicBracket({ store: 'S', matches: [], info: { mapsUrl: 'javascript:x', rules: ['a', 5, ' '] } })!.info, { rules: ['a'] });
});

test('myState: waiting, next (and whether it is up soon), live with station, out, champion, not in the bracket', () => {
  const m = (over: (x: Match[]) => void = () => {}) => publicBracketView(store(day(over)), event, []).matches;
  assert.deepEqual(myState([], 1, 0), { kind: 'waiting' });
  const fresh = m();
  const s1 = myState(fresh, 1, 2);
  assert.equal(s1.kind, 'next');
  assert.equal(s1.kind === 'next' && s1.opponent, 'Kabir Singh');
  assert.equal(s1.kind === 'next' && s1.soon, true);
  const live = myState(m((x) => Object.assign(at(x, 0, 0), { status: 'live', station: 2 })), 4, 2);
  assert.deepEqual(live.kind === 'live' && [live.opponent, live.station], ['Asha Rao', 2]);
  const after = m((x) => (Object.assign(at(x, 0, 0), { status: 'done', winner: 'hash-a' }), Object.assign(at(x, 1, 0), { a: 'hash-a' }))); // as the server moves the winner on
  assert.equal(myState(after, 4, 2).kind, 'out');
  const next = myState(after, 1, 2);
  assert.equal(next.kind === 'next' && next.match.round, 1, 'the winner’s next match is the final');
  assert.equal(next.kind === 'next' && next.opponent, null, 'opponent still to be decided');
  assert.equal(myState(after, 99, 2).kind, 'absent');
  const crowned = m((x) => {
    Object.assign(at(x, 0, 0), { status: 'done', winner: 'hash-a' });
    Object.assign(at(x, 0, 1), { status: 'done', winner: 'hash-b' });
    Object.assign(at(x, 1, 0), { a: 'hash-a', b: 'hash-b', status: 'done', winner: 'hash-a' });
  });
  assert.equal(myState(crowned, 1, 2).kind, 'champion');
  const lostFinal = myState(crowned, 2, 2);
  assert.deepEqual(lostFinal.kind === 'out' && [lostFinal.by, lostFinal.match.round], ['Asha Rao', 1]);
});

test('round names for players: an opening round full of byes is "Opening", not "Round of 32"; later rounds by players left', () => {
  const three = players.slice(0, 3);
  const withBye = publicBracketView(store({ players: three, checkIn: {}, matches: buildBracket(three, null, 'b'), stations: 1, version: 1 }), event, []).matches;
  assert.deepEqual([playerRoundName(0, 2, withBye), playerRoundShort(0, 2, withBye), playerRoundName(1, 2, withBye)], ['Opening round', 'Opening', 'Final']);
  assert.equal(openingNote(withBye, 2), '2 players play for 1 place in the Final · 1 goes straight through.');
  const full = view().matches;
  assert.deepEqual([playerRoundName(0, 2, full), playerRoundShort(0, 2, full), openingNote(full, 2)], ['Semifinals', 'SF', '']);
  assert.equal(playerRoundShort(0, 5, full), 'R32');
  assert.equal(playerRoundShort(1, 5, full), 'R16');
});

test('myPath: a player’s road so far — what they played, then the match they’re on or have next; nothing further', () => {
  const m = (over: (x: Match[]) => void = () => {}) => publicBracketView(store(day(over)), event, []).matches;
  const fresh = myPath(m(), 1, 2);
  assert.deepEqual(fresh.map((p) => [p.round, p.state, p.opponent]), [[0, 'next', 'Kabir Singh']], 'no predicted later rounds');
  const won = myPath(m((x) => (Object.assign(at(x, 0, 0), { status: 'done', winner: 'hash-a', score: '2-0' }), Object.assign(at(x, 1, 0), { a: 'hash-a' }))), 1, 2);
  assert.deepEqual(won.map((p) => [p.state, p.opponent]), [['won', 'Kabir Singh'], ['next', null]]);
  assert.equal(won[1].feeder && matchLabel(won[1].feeder), 'M2', 'the final is against the winner of M2');
  const lost = myPath(m((x) => Object.assign(at(x, 0, 0), { status: 'done', winner: 'hash-d' })), 1, 2);
  assert.deepEqual(lost.map((p) => p.state), ['lost'], 'stops where they went out');
  const live = myPath(m((x) => Object.assign(at(x, 0, 0), { status: 'live', station: 3 })), 4, 2);
  assert.deepEqual(live.map((p) => p.state), ['live']);
  assert.deepEqual(myPath(m(), 99, 2), []);
  const three = players.slice(0, 3);
  const bye = myPath(publicBracketView(store({ players: three, checkIn: {}, matches: buildBracket(three, null, 'b'), stations: 1, version: 1 }), event, []).matches, 1, 2);
  assert.deepEqual(bye.map((p) => p.state), ['bye', 'next'], 'a bye, then the final');
});
