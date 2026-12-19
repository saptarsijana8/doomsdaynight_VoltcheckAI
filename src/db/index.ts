import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const isDbConfigured = Boolean(
  process.env['SQL_HOST']?.trim() &&
    process.env['SQL_DB_NAME']?.trim() &&
    process.env['SQL_USER']?.trim(),
);

let dbAvailable = isDbConfigured;

export function isDbAvailable(): boolean {
  return dbAvailable;
}

export function markDbUnavailable(): void {
  dbAvailable = false;
}

export async function probeDbConnection(): Promise<boolean> {
  if (!isDbConfigured) {
    dbAvailable = false;
    return false;
  }
  try {
    const pool = createPool();
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Database probe timed out')), 2500),
      ),
    ]);
    dbAvailable = true;
    return true;
  } catch (err) {
    dbAvailable = false;
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`PostgreSQL unreachable (${msg}) — switching to offline fallback mode.`);
    return false;
  }
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    if (!isDbConfigured) {
      global._postgresPool = {
        query: async () => {
          throw new Error('PostgreSQL is not configured (set SQL_HOST, SQL_DB_NAME, SQL_USER).');
        },
        connect: async () => {
          throw new Error('PostgreSQL is not configured (set SQL_HOST, SQL_DB_NAME, SQL_USER).');
        },
        on: () => global._postgresPool,
      } as unknown as Pool;
      return global._postgresPool;
    }

    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      connectionTimeoutMillis: 5000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

let dbInstance: ReturnType<typeof drizzle<typeof schema>>;
try {
  const pool = createPool();
  dbInstance = drizzle(pool, { schema });
} catch {
  dbAvailable = false;
  console.warn('[AI Studio] Database not connected — using mock');
  const noOp = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    create: async (d?: { data?: unknown }) => d?.data ?? {},
    update: async (d?: { data?: unknown }) => d?.data ?? {},
    delete: async () => ({}),
  };
  dbInstance = new Proxy(
    {},
    {
      get: (_, prop) =>
        prop === 'query'
          ? new Proxy({}, { get: () => noOp })
          : async () => [],
    },
  ) as ReturnType<typeof drizzle<typeof schema>>;
}

export const db = dbInstance;
