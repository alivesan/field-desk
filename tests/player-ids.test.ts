/*
 * Player ids can't be worked back to phone numbers: ids from numbers are a keyed SHA-256 with the campaign's salt, which
 * only HQ and the server hold. Old unsalted ids are moved to salted ones once at server start, everywhere in the store.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { playerIdFor, sha256Hex, sharedPlayerId } from '../src/lib/phone.ts';
import { playerRekeys, rekeyPlayers } from '../server/player-ids.ts';
import { fixtureEvent, fixtureStore, seedBasic, startTestServer, writeDocForTests, SUPER } from './helpers/server.ts';
import type { Store } from '../src/lib/types.ts';

const SALT = 'synthetic-salt-0000000001';

test('sha256Hex matches node:crypto; salted ids differ from the old ones and need the salt', () => {
  for (const t of ['', 'abc', 'x'.repeat(55), 'x'.repeat(64), 'héllo ☃ 9820011111']) assert.equal(sha256Hex(t), createHash('sha256').update(t).digest('hex'));
  const old = playerIdFor('9820011111', 'Asha');
  const salted = playerIdFor('+91 98200 11111', 'Asha', SALT);
  assert.notEqual(old, salted);
  assert.equal(salted, playerIdFor('9820011111', 'Someone else', SALT), 'a number keeps its id whatever the name');
  assert.notEqual(salted, playerIdFor('9820011111', 'Asha', `${SALT}x`));
  assert.match(salted, /^p[0-9a-f]{15}$/);
  assert.equal(playerIdFor(undefined, 'Asha Rao', SALT), playerIdFor(undefined, 'Asha Rao'), 'name-only ids are unchanged (they reveal nothing)');
  assert.notEqual(sharedPlayerId('9820011111', 'Asha', SALT), sharedPlayerId('9820011111', 'Ravi', SALT));
});

test('rekeyPlayers moves number-based ids (plain, shared, "-2") everywhere in the store and leaves other ids alone', () => {
  const a = playerIdFor('9820011111', 'Asha');
  const shared = playerIdFor(undefined, '9820022222 Ravi');
  const dup = `${playerIdFor('9820033333', 'Kiran')}-2`;
  const named = playerIdFor(undefined, 'No Phone');
  const store = fixtureStore('s1', 'e1', 'a1', {
    day: {
      players: [
        { id: a, name: 'Asha', seed: 1, phone: '9820011111' },
        { id: shared, name: 'Ravi', seed: 2, phone: '9820022222' },
        { id: dup, name: 'Kiran', seed: 3, phone: '9820033333' },
        { id: named, name: 'No Phone', seed: 4 },
      ],
      checkIn: { [a]: '2026-10-24T09:00:00.000Z', [named]: '2026-10-24T09:00:00.000Z' },
      checkInSource: { [a]: 'staff' },
      matches: [{ id: 'm1', round: 0, index: 0, a, b: dup, winner: a, status: 'done', score: '' }],
      stations: 2,
    },
  }) as unknown as Store;
  const map = playerRekeys(store, SALT);
  assert.deepEqual([...map.keys()].sort(), [a, shared, dup].sort());
  assert.equal(map.get(dup), `${playerIdFor('9820033333', 'Kiran', SALT)}-2`);
  const next = rekeyPlayers(store, SALT)!;
  const na = map.get(a)!;
  assert.deepEqual([next.day.matches[0].a, next.day.matches[0].winner, next.day.matches[0].b], [na, na, map.get(dup)]);
  assert.ok(next.day.checkIn[na] && next.day.checkIn[named] && (next.day as any).checkInSource[na]);
  assert.equal(JSON.stringify(next).includes(a), false, 'the old id is gone');
  assert.equal(rekeyPlayers(next, SALT), null, 'nothing left to do the second time');
});

test('server: a campaign gets a salt at start (never sent to admins), old ids are moved, a batch can’t change the salt, a walk-in gets a salted id', async () => {
  const t0 = await startTestServer();
  await seedBasic(t0);
  await t0.close();
  const old = playerIdFor('9820011111', 'Asha');
  writeDocForTests(t0.dataDir, 'events', fixtureEvent('e1')); // as before salts: none
  writeDocForTests(t0.dataDir, 'stores', fixtureStore('s1', 'e1', 'a1', { day: { players: [{ id: old, name: 'Asha', seed: 1, phone: '9820011111' }], checkIn: { [old]: '2026-10-24T09:00:00.000Z' }, matches: [], stations: 2, version: 1 } }));
  const t = await startTestServer({ dataDir: t0.dataDir });
  try {
    const hq = await t.login(SUPER);
    const state = (await t.json('/api/state', { cookie: hq })).body;
    const salt = state.events.e1.playerSalt as string;
    assert.match(salt, /^[\w-]{16,64}$/);
    const id = playerIdFor('9820011111', 'Asha', salt);
    assert.equal(state.stores.s1.day.players[0].id, id);
    assert.ok(state.stores.s1.day.checkIn[id], 'the check-in followed');

    const admin = await t.login('AAA2');
    const seen = (await t.json('/api/state', { cookie: admin })).body;
    assert.equal('playerSalt' in seen.events.e1, false, 'admins never get the salt');

    const change = await t.json('/api/batch', { method: 'POST', cookie: hq, body: { id: 'salt-change-0001', ops: [{ k: 'events', id: 'e1', p: ['playerSalt'], v: 'another-salt-00000000001' }] } });
    assert.equal(change.status, 403);
    const made = await t.json('/api/batch', { method: 'POST', cookie: hq, body: { id: 'new-campaign-001', ops: [{ k: 'events', id: 'e2', p: [], v: fixtureEvent('e2') }] } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.match((await t.json('/api/state', { cookie: hq })).body.events.e2.playerSalt, /^[\w-]{16,64}$/, 'a new campaign gets one');

    const walk = await t.json('/api/command', { method: 'POST', cookie: admin, body: { id: 'walk-in-salted-01', storeId: 's1', cmd: { type: 'players.onspot', base: 1, name: 'Late Walker', phone: '9811100000' } } });
    assert.equal(walk.status, 200, JSON.stringify(walk.body));
    const after = (await t.json('/api/state', { cookie: hq })).body.stores.s1.day.players.find((p: any) => p.name === 'Late Walker');
    assert.equal(after.id, playerIdFor('9811100000', 'Late Walker', salt));
  } finally {
    await t.close();
  }
});
