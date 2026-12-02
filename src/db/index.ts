import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function getDatabaseUrl(): string {
  return String(process.env.DATABASE_URL || '').trim();
}

function isUnixSocketHost(host: string): boolean {
  return host.startsWith('/') || host.includes('/cloudsql/');
}

function resolveSslConfig(connectionString: string, host: string): false | { rejectUnauthorized: boolean } {
  if (!connectionString && isUnixSocketHost(host)) {
    return false;
  }

  const rawSsl = String(process.env.SQL_SSL || '').trim().toLowerCase();
  const rejectUnauthorized = String(process.env.SQL_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase() === 'true';

  if (rawSsl === 'false' || rawSsl === '0' || rawSsl === 'disable' || rawSsl === 'off') {
    return false;
  }
  if (rawSsl === 'true' || rawSsl === '1' || rawSsl === 'require' || rawSsl === 'on') {
    return { rejectUnauthorized };
  }

  const target = (connectionString || host).toLowerCase();
  const looksLikeManagedTlsHost =
    target.includes('sslmode=require') ||
    target.includes('sslmode=verify-ca') ||
    target.includes('sslmode=verify-full') ||
    target.includes('.supabase.co') ||
    target.includes('.supabase.com') ||
    target.includes('.neon.tech') ||
    target.includes('.render.com') ||
    target.includes('.railway.app') ||
    target.includes('.rds.amazonaws.com');

  return looksLikeManagedTlsHost ? { rejectUnauthorized } : false;
}

export function isCloudSqlConfigured(): boolean {
  if (getDatabaseUrl().length > 0) {
    return true;
  }
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_USER &&
      process.env.SQL_PASSWORD &&
      process.env.SQL_DB_NAME
  );
}

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    const connectionString = getDatabaseUrl();
    const host = String(process.env.SQL_HOST || '').trim();
    const parsedMax = Number(process.env.SQL_POOL_MAX || 20);
    const poolMax = Number.isFinite(parsedMax) ? Math.min(100, Math.max(5, Math.floor(parsedMax))) : 20;
    const parsedIdle = Number(process.env.SQL_POOL_IDLE_TIMEOUT_MS || 10000);
    const idleTimeoutMillis = Number.isFinite(parsedIdle) ? Math.min(60000, Math.max(2000, Math.floor(parsedIdle))) : 10000;
    const parsedConn = Number(process.env.SQL_POOL_CONNECT_TIMEOUT_MS || 30000);
    const connectionTimeoutMillis = Number.isFinite(parsedConn) ? Math.min(60000, Math.max(3000, Math.floor(parsedConn))) : 30000;
    const ssl = resolveSslConfig(connectionString, host);
    const parsedPort = Number(process.env.SQL_PORT || 5432);
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? Math.floor(parsedPort) : 5432;

    global._postgresPool = new Pool({
      ...(connectionString
        ? { connectionString }
        : {
            host,
            port,
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
          }),
      ...(ssl ? { ssl } : {}),
      max: poolMax,
      // Smooth cold wake-up (Cloud SQL scale-to-zero / Neon / Supabase pooler)
      connectionTimeoutMillis,
      idleTimeoutMillis,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5000,
      allowExitOnIdle: false,
    });

    global._postgresPool.on('error', (err) => {
      const code = String((err as { code?: string })?.code || '');
      const msg = err instanceof Error ? err.message : String(err || '');
      const lower = msg.toLowerCase();
      const isExpectedIdleDrop =
        ['57P01', '57P02', '57P03', '08000', '08003', '08006', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(code) ||
        lower.includes('connection terminated') ||
        lower.includes('terminating connection') ||
        lower.includes('connection ended unexpectedly') ||
        lower.includes('econnreset') ||
        lower.includes('socket hang up');

      if (isExpectedIdleDrop) {
        console.warn('[PostgreSQL] Idle pool connection recycled after server sleep/reset:', msg);
        return;
      }
      console.error('[PostgreSQL] Unexpected error on idle SQL pool client:', msg);
    });
  }
  return global._postgresPool;
};

export const pool = createPool();
export const pgDb = drizzle(pool, { schema });
export const db = pgDb;
