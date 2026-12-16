import type {Pool,PoolClient} from 'pg';
import {TeachingError} from './domain.js';

export type Role='student'|'teacher'|'admin';
export type AccessMode='shared'|'exclusive';
export type Db=PoolClient;

export async function lockTeachingAccess(db:Db,mode:AccessMode='shared') {
  await db.query(mode==='exclusive'
    ? "SELECT pg_advisory_xact_lock(hashtext('gongxu-teaching-access'))"
    : "SELECT pg_advisory_xact_lock_shared(hashtext('gongxu-teaching-access'))");
}

export async function roles(db:Pick<Db,'query'>,userId:string,expectedEpoch?:number):Promise<Role[]> {
  const {rows:[account]}=await db.query(`SELECT u.session_epoch,a.disabled,
    ARRAY(SELECT role FROM teaching_roles WHERE user_id=u.id AND active ORDER BY role) AS grants
    FROM users u LEFT JOIN teaching_accounts a ON a.user_id=u.id WHERE u.id=$1`,[userId]);
  if(!account || (expectedEpoch!==undefined && expectedEpoch!==account.session_epoch))
    throw new TeachingError('unauthorized',401);
  if(account.disabled) throw new TeachingError('account_disabled',403);
  return ['student',...account.grants];
}

export async function transaction<T>(pool:Pool,userId:string,role:Role,run:(db:Db,granted:Role[])=>Promise<T>,
  mode:AccessMode='shared',expectedEpoch?:number):Promise<T> {
  const db=await pool.connect();
  let discard=false;
  try {
    // The lock statement may wait for a revocation. The following READ COMMITTED statement must see it.
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await lockTeachingAccess(db,mode);
    const granted=await roles(db,userId,expectedEpoch);
    if(!granted.includes(role)) throw new TeachingError('role_not_authorized',403);
    const result=await run(db,granted);
    await db.query('COMMIT');
    return result;
  } catch(error) {
    try {await db.query('ROLLBACK');} catch {discard=true;}
    if(['40001','40P01'].includes((error as {code?:string}).code??'')) throw new TeachingError('teaching_revision_changed');
    throw error;
  } finally {db.release(discard);}
}
