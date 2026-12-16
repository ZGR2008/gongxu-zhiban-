// Start a private loopback database for the normal test suite. No existing database is selected.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,realpath,rm,unlink,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {offlineEnvironment} from './verification-plan.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),api=path.join(root,'apps/api');
const pg=createRequire(path.join(api,'package.json'))('pg');
const win=process.platform==='win32';
const exe=name=>path.join(process.env.GONGXU_TEST_PG_BIN||'',name+(win?'.exe':''));
const parent=await realpath(tmpdir()),temp=await mkdtemp(path.join(parent,'gongxu-classroom-')),data=path.join(temp,'data');
const password=randomBytes(32).toString('hex'),database='gongxu_teaching_test_'+randomBytes(10).toString('hex');
const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(r=>server.close(r));
const user='teaching_test',config={host:'127.0.0.1',port,password,user};
const uri='postgresql://'+user+':'+password+'@127.0.0.1:'+port+'/'+database;
const env={...offlineEnvironment(process.env),DATABASE_URL:uri,GONGXU_TEACHING_TEST_DATABASE_URL:uri,
  DOTENV_CONFIG_PATH:path.join(temp,'isolated.env'),TRUST_PROXY:'false'};
function run(command,args,options={}) {
  const result=spawnSync(command,args,{cwd:root,env,windowsHide:true,stdio:'inherit',...options});
  if(result.error)throw result.error;
  assert.equal(result.status,0,path.basename(command)+' failed');
}
let started=false,db;
try{
  await writeFile(env.DOTENV_CONFIG_PATH,'',{flag:'wx',mode:0o600});
  const passfile=path.join(temp,'init-password');
  await writeFile(passfile,password+'\n',{flag:'wx',mode:0o600});
  try{run(exe('initdb'),['-D',data,'-U',user,'--pwfile='+passfile,'-A','scram-sha-256','--encoding=UTF8','--locale=C','--no-sync'],{stdio:'ignore'});}
  finally{await unlink(passfile);}
  run(exe('pg_ctl'),['start','-D',data,'-l',path.join(temp,'postgres.log'),'-o','-h 127.0.0.1 -p '+port,'-w'],{stdio:'ignore'});started=true;
  const bootstrap=new pg.Client({...config,database:'postgres'});await bootstrap.connect();
  try{
    const {rows:[info]}=await bootstrap.query("SELECT current_setting('data_directory') AS dir,inet_server_port() AS port");
    assert.equal(path.resolve(info.dir).toLowerCase(),path.resolve(data).toLowerCase());assert.equal(info.port,port);
    await bootstrap.query('CREATE DATABASE '+database);
  }finally{await bootstrap.end();}
  db=new pg.Client({...config,database});await db.connect();
  const migrations=path.join(api,'migrations'),names=(await readdir(migrations)).filter(n=>/^\d+_.*\.sql$/.test(n)).sort();
  await db.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  for(const name of names.filter(n=>Number(n.slice(0,3))<=27)){
    await db.query(await readFile(path.join(migrations,name),'utf8'));await db.query('INSERT INTO schema_migrations(version) VALUES($1)',[name.slice(0,-4)]);
  }
  const old=(await db.query("INSERT INTO users(name,email,password_hash) VALUES('迁移样例','migration@example.invalid','synthetic-only') RETURNING id")).rows[0];
  const session=randomBytes(32).toString('hex');
  await db.query("INSERT INTO user_sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')",[old.id,session]);
  for(let pass=0;pass<2;pass++)run(process.execPath,[path.join(api,'dist/migrate.js')],{stdio:'pipe'});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,names.length);
  assert.equal((await db.query('SELECT u.session_epoch FROM users u JOIN user_sessions s ON s.user_id=u.id WHERE s.token_hash=$1',[session])).rows[0].session_epoch,0);
  const info=(await db.query("SELECT current_setting('server_version') AS pg,extversion AS vector FROM pg_extension WHERE extname='vector'")).rows[0];
  console.log('PASS local PostgreSQL '+info.pg+' / pgvector '+info.vector+'; upgraded from 027, migrated twice, retained existing session.');
  if(win)run(process.env.ComSpec||'cmd.exe',['/d','/c','pnpm test']);else run('pnpm',['test']);
  if(process.argv.includes('--browser'))run(process.execPath,[path.join(root,'scripts/classroom-browser.mjs')]);
}finally{
  try{await db?.end();}finally{
    if(started)run(exe('pg_ctl'),['stop','-D',data,'-m','fast','-w'],{stdio:'ignore'});
    const created=await realpath(temp);
    if(path.dirname(created)===parent&&path.basename(created).startsWith('gongxu-classroom-'))await rm(created,{recursive:true,force:true,maxRetries:3});
  }
}
