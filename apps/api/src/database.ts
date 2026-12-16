import pg from 'pg';

/** Server-side statement cancellation precedes the client wait bound. Migration
 * sessions use their own pool because schema work can legitimately take longer. */
export const runtimeDatabaseLimits={connectionTimeoutMillis:3000,statement_timeout:15000,query_timeout:18000} as const;
export function createRuntimeDatabase(connectionString:string){
  const pool=new pg.Pool({connectionString,...runtimeDatabaseLimits});
  // pg removes the dead idle connection. Consume the event without logging
  // any connection details or previous query arguments.
  pool.on('error',()=>console.warn('An idle database connection was lost.'));
  return pool;
}
