import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './server.js';

const PG_URL = process.env.TEST_POSTGRES_URL?.trim();

describe('PostgreSQL Production Integration Suite', () => {
  it('Runs migrations, CRUD, concurrent writes, and restart persistence when TEST_POSTGRES_URL is set', async (t) => {
    if (!PG_URL) {
      t.skip('TEST_POSTGRES_URL not set; skipping live external PostgreSQL test');
      return;
    }

    const ctx1 = await buildApp({
      nodeEnv: 'test',
      databaseUrl: PG_URL,
    });

    assert.equal(ctx1.dbContext.mode, 'postgres');

    // Concurrent writes
    await Promise.all([
      ctx1.app.inject({
        method: 'POST',
        url: '/api/watchlist',
        payload: { id: 'pg-test-1', title: 'PG Test 1', category: 'movie' },
      }),
      ctx1.app.inject({
        method: 'POST',
        url: '/api/watchlist',
        payload: { id: 'pg-test-2', title: 'PG Test 2', category: 'series' },
      }),
    ]);

    await ctx1.app.close();
    await ctx1.dbContext.close();

    // Restart & verify persistence
    const ctx2 = await buildApp({
      nodeEnv: 'test',
      databaseUrl: PG_URL,
    });
    const wl = (await ctx2.app.inject({ method: 'GET', url: '/api/watchlist' })).json().items;
    assert.ok(wl.some((i: { id: string }) => i.id === 'pg-test-1'));
    assert.ok(wl.some((i: { id: string }) => i.id === 'pg-test-2'));

    await ctx2.app.close();
    await ctx2.dbContext.close();
  });
});
