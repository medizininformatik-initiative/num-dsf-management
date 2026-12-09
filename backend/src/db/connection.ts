/**
 * connection.ts – MySQL connection via Knex
 * Depends on: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD env vars
 */
import knex from 'knex';

// Built as a variable: Knex's connection type does not list every mysql2 option.
const connection = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306'),
  database: process.env.DB_NAME || 'dsf_allowlist',
  user: process.env.DB_USER || 'dsf',
  password: process.env.DB_PASSWORD || '',
  charset: 'utf8mb4',
  // MySQL 8 authenticates with caching_sha2_password; the first login after a
  // server start needs the server's RSA key, which mysql2 >= 3.26 no longer
  // fetches by default. The database sits on the compose network, so this
  // keeps the trust the older mysql2 default had.
  allowPublicKeyRetrieval: true,
};

export const db = knex({
  client: 'mysql2',
  connection,
  // Jest gives every test file its own module registry and so its own pool;
  // idle connections of finished files must close, or a full run exhausts
  // MySQL's max_connections. Production keeps two warm connections.
  pool:
    process.env.NODE_ENV === 'test'
      ? { min: 0, max: 10, idleTimeoutMillis: 1000 }
      : { min: 2, max: 10 },
});

export async function testDbConnection(): Promise<void> {
  await db.raw('SELECT 1');
}
