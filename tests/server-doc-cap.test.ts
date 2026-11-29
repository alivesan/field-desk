/*
 * A saved document can't grow past the size cap (MAX_DOC_BYTES; small here). Path writes with a high array index
 * make a sparse array that saves as thousands of nulls — one batch of them must not be able to bloat a store.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedBasic, startTestServer } from './helpers/server.ts';

test('a field admin’s batch that would grow a store past the cap is refused (413) and nothing is saved; normal edits still work', async () => {
  const t = await startTestServer({ maxDocBytes: 64 * 1024 });
  try {
    const hq = await seedBasic(t);
    const admin = await t.login('AAA2');
    const ops = Array.from({ length: 20 }, (_, i) => ({ k: 'stores', id: 's1', p: ['recce', `junk${i}`, 10000], v: 0 }));
    const big = await t.json('/api/batch', { method: 'POST', cookie: admin, body: { id: 'bloat-store-0001', ops } });
    assert.equal(big.status, 413, JSON.stringify(big.body));
    assert.match(String(big.body?.error ?? big.body?.message ?? JSON.stringify(big.body)), /the most a document may hold/);
    const state = (await t.json('/api/state', { cookie: hq })).body;
    assert.equal(JSON.stringify(state.stores.s1).includes('junk0'), false, 'nothing from the refused batch was saved');
    const ok = await t.json('/api/batch', { method: 'POST', cookie: admin, body: { id: 'small-edit-00001', ops: [{ k: 'stores', id: 's1', p: ['recce', 'summary'], v: 'All good' }] } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  } finally {
    await t.close();
  }
});
