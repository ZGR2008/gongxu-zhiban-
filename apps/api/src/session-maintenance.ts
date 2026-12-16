import type {Pool,PoolClient} from 'pg';

/** Call inside a transaction after obtaining the teaching access gate. Login issuance locks the same user row. */
export async function revokeSessions(db:PoolClient,userId:string) {
  const result=await db.query('UPDATE users SET session_epoch=session_epoch+1 WHERE id=$1 RETURNING id',[userId]);
  if(!result.rowCount) return null;
  const deleted=await db.query('DELETE FROM user_sessions WHERE user_id=$1',[userId]);
  return deleted.rowCount??0;
}

export async function pruneExpiredSessions(db:Pick<Pool,'query'>,batch=500) {
  for(const [table,key] of [['user_sessions','token_hash'],['account_password_resets','user_id']]){
    await db.query(`WITH expired AS (SELECT ${key} FROM ${table} WHERE expires_at<=now()
      ORDER BY expires_at,${key} LIMIT $1 FOR UPDATE SKIP LOCKED)
      DELETE FROM ${table} s USING expired e WHERE s.${key}=e.${key}`,[batch]);
  }
}
export function startSessionMaintenance(pool:Pool,intervalMs:number,onError:()=>void) {
  let pending:Promise<void>|undefined;
  const tick=()=>{pending??=pruneExpiredSessions(pool).catch(onError).finally(()=>{pending=undefined;});};
  const timer=setInterval(tick,intervalMs);
  timer.unref();tick();
  return async()=>{clearInterval(timer);await pending;};
}
