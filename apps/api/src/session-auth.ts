import {createHash,randomBytes,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import type {FastifyRequest} from 'fastify';
import type {ProjectStore,User} from './project-store.js';
const scrypt=promisify(scryptCallback);
export const tokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
export const extractToken=(request:FastifyRequest)=>/^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization??'')?.[1];

declare module 'fastify' {
  interface FastifyRequest {
    authLookup?:Promise<User|null>;
    sessionEpoch?:number;
  }
}

/** Cache the lookup in this request only, including an invalid or expired session. */
export function authorizeRequest(request:FastifyRequest,store:ProjectStore):Promise<User|null> {
  if (!request.authLookup) {
    const token=extractToken(request);
    request.authLookup=token ? store.userBySession(tokenHash(token)).then(account=>{
      if (!account) return null;
      request.sessionEpoch=account.sessionEpoch;
      return {id:account.id,name:account.name,email:account.email};
    }) : Promise.resolve(null);
  }
  return request.authLookup;
}
export async function makePassword(password: string): Promise<string> { const salt = randomBytes(16).toString('hex'); const key = await scrypt(password, salt, 64) as Buffer; return `${salt}:${key.toString('hex')}`; }
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false;
  const [salt, hex] = stored.split(':');
  const expected = Buffer.from(hex, 'hex'); const actual = await scrypt(password, salt, 64) as Buffer; return timingSafeEqual(actual, expected);
}
