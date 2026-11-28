import fs from 'node:fs';
import path from 'node:path';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import * as schema from './schema.js';
import { runMigrations } from './migrate.js';

export * from './schema.js';
export { runMigrations } from './migrate.js';

export type Database = ReturnType<typeof drizzlePg<typeof schema>>;

export interface DbConnectionOptions {
  databaseUrl?: string;
  pgliteDataDir?: string;
}

export interface DbContext {
  db: Database;
  mode: 'postgres' | 'pglite';
  close: () => Promise<void>;
}

export async function createDatabase(options: DbConnectionOptions = {}): Promise<DbContext> {
  const databaseUrl = options.databaseUrl?.trim();

  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    const db = drizzlePg(pool, { schema });
    await runMigrations({
      execute: (sql) => pool.query(sql),
    });
    return {
      db,
      mode: 'postgres',
      close: async () => {
        await pool.end();
      },
    };
  }

  const dataDir = options.pgliteDataDir?.trim() || 'memory://';
  if (dataDir !== 'memory://') {
    fs.mkdirSync(path.resolve(dataDir), { recursive: true });
  }
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = drizzlePglite(client, { schema }) as unknown as Database;
  await runMigrations({
    execute: (sql) => client.exec(sql),
  });
  return {
    db,
    mode: 'pglite',
    close: async () => {
      await client.close();
    },
  };
}
