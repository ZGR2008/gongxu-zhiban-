import {randomBytes} from 'node:crypto';
import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {Pool} from 'pg';
import {z} from 'zod';
import type {ProjectStore} from './project-store.js';
import {authorizeRequest,makePassword,verifyPassword,tokenHash} from './session-auth.js';
import {revokeSessions} from './session-maintenance.js';
import {audit,transaction,type Role} from './teaching/store.js';
import {TeachingError} from './teaching/domain.js';

const password=z.string().min(10).max(128);
const change=z.object({currentPassword:password,newPassword:password}).strict();
const adminAction=z.object({currentPassword:password,reason:z.string().trim().min(3).max(500)}).strict();
const redeem=z.object({resetCode:z.string().regex(/^[a-f0-9]{64}$/),newPassword:password}).strict();
const targetId=z.object({id:z.string().uuid()});

export async function registerAccountSecurity(app:FastifyInstance,pool?:Pool,store?:ProjectStore) {
  type Operation='password_changed'|'admin_password_reset_issued'|'admin_sessions_revoked';
  const authenticated=(operation:Operation)=>async(req:FastifyRequest,reply:FastifyReply)=>{
    if(!pool||!store)return reply.code(503).send({error:'database_not_configured'});
    const actor=await authorizeRequest(req,store);
    if(!actor)return reply.code(401).send({error:'unauthorized'});
    const personal=operation==='password_changed';
    const parsed=(personal?change:adminAction).safeParse(req.body);
    const target=personal?{success:true as const,data:{id:actor.id}}:targetId.safeParse(req.params);
    if(!parsed.success||!target.success)return reply.code(400).send({error:'invalid_input'});
    const body=parsed.data,userId=target.data.id,role:Role=personal?'student':'admin';
    const reason='reason' in body?body.reason:undefined;
    if(reason?.includes(body.currentPassword))return reply.code(400).send({error:'invalid_input'});
    if(!personal&&userId===actor.id)return reply.code(403).send({error:'use_personal_account_security'});
    if('newPassword' in body&&body.newPassword===body.currentPassword)return reply.code(400).send({error:'choose_new_password'});
    try {
      const fetchHash=async(db:import('pg').PoolClient)=>(await db.query('SELECT password_hash FROM users WHERE id=$1',[actor.id])).rows[0]?.password_hash as string;
      const hash=await transaction(pool,actor.id,role,fetchHash,'shared',req.sessionEpoch);
      // Expensive password checks run outside the global authorization gate.
      if(!await verifyPassword(body.currentPassword,hash)) {
        await transaction(pool,actor.id,role,db=>audit(db,actor.id,'account_reauthentication_failed',userId,{operation}),'shared',req.sessionEpoch);
        throw new TeachingError('current_password_incorrect',403);
      }
      const resetCode=operation==='admin_password_reset_issued'?randomBytes(32).toString('hex'):null;
      const nextHash='newPassword' in body?await makePassword(body.newPassword):resetCode?await makePassword(randomBytes(32).toString('hex')):null;
      return await transaction(pool,actor.id,role,async db=>{
        if(await fetchHash(db)!==hash)throw new TeachingError('reauthentication_required',403);
        const revoked=await revokeSessions(db,userId);
        if(revoked===null)throw new TeachingError('not_found',404);
        if(nextHash){
          await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[userId,nextHash]);
          await db.query('DELETE FROM account_password_resets WHERE user_id=$1',[userId]);
        }
        let expiresAt:Date|undefined;
        if(resetCode){
          const issued=await db.query(`INSERT INTO account_password_resets(user_id,token_hash,expires_at,issued_by)
            VALUES($1,$2,clock_timestamp()+interval '15 minutes',$3) RETURNING expires_at`,[userId,tokenHash(resetCode),actor.id]);
          expiresAt=issued.rows[0].expires_at;
        }
        await audit(db,actor.id,operation,userId,{revokedSessions:revoked,reason,expiresAt});
        return resetCode?{resetCode,expiresAt,revokedSessions:revoked}:{ok:true,revokedSessions:revoked};
      },'exclusive',req.sessionEpoch);
    }catch(error){if(error instanceof TeachingError)return reply.code(error.status).send({error:error.code});throw error;}
  };
  app.post('/auth/change-password',authenticated('password_changed'));
  app.post('/teaching/admin/accounts/:id/revoke-sessions',authenticated('admin_sessions_revoked'));
  app.post('/teaching/admin/accounts/:id/password-reset',authenticated('admin_password_reset_issued'));

  app.post('/auth/reset-password',async(req,reply)=>{
    if(!pool)return reply.code(503).send({error:'database_not_configured'});
    const parsed=redeem.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:'invalid_input'});
    const hash=tokenHash(parsed.data.resetCode);
    const record=(await pool.query('SELECT user_id FROM account_password_resets WHERE token_hash=$1 AND expires_at>clock_timestamp()',[hash])).rows[0];
    if(!record)return reply.code(400).send({error:'reset_code_invalid'});
    const newHash=await makePassword(parsed.data.newPassword);
    try{return await transaction(pool,record.user_id,'student',async db=>{
      const used=await db.query('DELETE FROM account_password_resets WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() RETURNING issued_by',[record.user_id,hash]);
      if(!used.rowCount)throw new TeachingError('reset_code_invalid',400);
      const revoked=await revokeSessions(db,record.user_id);
      await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[record.user_id,newHash]);
      await audit(db,record.user_id,'password_reset_completed',record.user_id,{issuedBy:used.rows[0].issued_by,revokedSessions:revoked});
      return {ok:true};
    },'exclusive');}catch(error){if(error instanceof TeachingError)return reply.code(400).send({error:'reset_code_invalid'});throw error;}
  });
}
