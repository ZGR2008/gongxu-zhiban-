import { z } from 'zod';
import {isIP} from 'node:net';

export function parseTrustedProxies(value:string):false|string[] {
  const text=value.trim();
  if(!text||text==='false')return false;
  const entries=text.split(',').map(item=>item.trim());
  for(const entry of entries) {
    if(entry==='loopback')continue;
    const [ip,bits,...rest]=entry.split('/');
    const version=isIP(ip),max=version===4?32:128;
    if(!version||rest.length||(bits!==undefined&&(!/^[1-9]\d*$/.test(bits)||Number(bits)>max)))
      throw new Error('TRUST_PROXY requires loopback or explicit proxy IP addresses/CIDRs with a nonzero prefix');
  }
  return entries;
}

const schema = z.object({
  TRUST_PROXY:z.string().default('false').transform(parseTrustedProxies),
  SESSION_CLEANUP_MINUTES:z.coerce.number().int().min(1).max(1440).default(15),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  DATABASE_URL: z.union([z.string().url().refine((v) => /^postgres(ql)?:\/\//.test(v), 'Expected a PostgreSQL URL'), z.literal('')]).optional(),
  CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
});

export type Config = z.infer<typeof schema>;
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return result.data;
}
