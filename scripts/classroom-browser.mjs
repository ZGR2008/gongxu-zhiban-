// Optional real-browser workflow for verify-classroom-local.mjs. Uses only the temporary loopback database.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {chromium} from 'playwright';
import {preview} from '../apps/web/node_modules/vite/dist/node/index.js';
import {createApp} from '../apps/api/dist/app.js';
import {PgProjectStore} from '../apps/api/dist/project-store.js';

const uri=new URL(process.env.GONGXU_TEACHING_TEST_DATABASE_URL??'about:blank');
assert.ok(['postgres:','postgresql:'].includes(uri.protocol)&&uri.hostname==='127.0.0.1'&&!uri.search&&/^\/gongxu_teaching_test_[a-f0-9]+$/.test(uri.pathname),'requires local disposable test database');
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const pool=new pg.Pool({connectionString:uri.href}),app=await createApp({projectStore:new PgProjectStore(pool),database:pool,pool,corsOrigin:'http://127.0.0.1'});
let web,browser;
try{
  const api=await app.listen({host:'127.0.0.1',port:0});
  web=await preview({root:fileURLToPath(new URL('../apps/web/',import.meta.url)),configFile:false,envDir:false,logLevel:'error',
    build:{outDir:process.env.GONGXU_WEB_BUILD_DIR||'dist'},
    preview:{host:'127.0.0.1',port:0,proxy:{'/api':{target:api,rewrite:url=>url.slice(4)}}}});
  const site='http://127.0.0.1:'+web.httpServer.address().port;
  async function request(method,url,token='',payload){
    const response=await app.inject({method,url,headers:token?{authorization:'Bearer '+token}:{},payload});
    assert.ok(response.statusCode<300,url.split('?')[0]+' returned '+response.statusCode);return response.json();
  }
  const password=randomBytes(18).toString('hex'),nextPassword=randomBytes(18).toString('hex'),finalPassword=randomBytes(18).toString('hex');
  const register=async name=>{
    const email=randomUUID()+'@example.invalid';
    return {...await request('POST','/auth/register','',{name,email,password}),email};
  };
  const teacher=await register('浏览器教师'),student=await register('林同学'),admin=await register('浏览器管理员');
  await pool.query("INSERT INTO teaching_roles(user_id,role) VALUES($1,'teacher'),($2,'admin')",[teacher.user.id,admin.user.id]);
  const classroom=(await request('POST','/teaching/classes',teacher.token,{name:'浏览器验收班'})).class;
  await request('POST','/teaching/join',student.token,{code:classroom.joinCode});
  const title='提交状态浏览器任务',brief='完成课程要求的功能并提交核对后的证据。';
  const assignment=(await request('POST','/teaching/classes/'+classroom.id+'/assignments',teacher.token,{title,brief,rubric:'查看人工记录',suggestedDueAt:'2020-01-02T10:00:00Z'})).assignment;
  const base='/teaching/assignments/'+assignment.id;
  await request('POST',base+'/publish',teacher.token,{expectedRevision:1,confirmed:true});
  const claim=(await request('POST',base+'/claim',student.token,{})).claim;
  const requirement=(await request('GET','/projects/'+claim.project_id+'/requirements',student.token)).requirements[0];
  await request('POST','/projects/'+claim.project_id+'/requirements/'+requirement.id+'/confirm',student.token,{expectedContent:brief});
  const snapshot=await request('GET','/teaching/claims/'+claim.id+'/preview',student.token);
  await request('POST','/teaching/claims/'+claim.id+'/submit',student.token,{expectedRevision:snapshot.claimRevision,fingerprint:snapshot.fingerprint,requestKey:randomUUID(),note:'仅在固定快照查看的说明',shareSnapshot:true});

  browser=await chromium.launch({channel:process.env.GONGXU_TEST_BROWSER_CHANNEL||'chrome'});
  const errors=[];
  async function pageFor(route,viewport){
    const context=await browser.newContext({viewport,locale:'zh-CN',timezoneId:'Asia/Shanghai',acceptDownloads:true});
    await context.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===site||u.protocol==='blob:'?r.continue():r.abort();});
    const page=await context.newPage();page.setDefaultTimeout(9000);page.on('pageerror',()=>errors.push('unhandled browser error'));await page.goto(site+route);return page;
  }
  async function login(page,email,secret){
    await page.locator('#email').fill(email);await page.locator('#password').fill(secret);
    await page.getByRole('button',{name:'登录工作空间'}).click();await page.locator('#workspace-page-title').waitFor();
  }
  async function screenshot(page,name){
    if(process.env.GONGXU_TEST_SCREENSHOTS)await page.screenshot({path:path.join(process.env.GONGXU_TEST_SCREENSHOTS,name+'.png')});
  }
  const view={width:1440,height:900},small={width:390,height:844};
  const tp=await pageFor('/teaching',view);await login(tp,teacher.email,password);
  const search=tp.getByLabel('学生姓名'),summary=tp.locator('.submission-list tbody tr');
  await tp.getByLabel('评阅状态').selectOption('pending');await search.fill('林');
  await tp.getByRole('button',{name:'搜索提交'}).click();await summary.filter({hasText:'林同学'}).waitFor();
  await tp.getByLabel('评阅状态').selectOption('accepted');await tp.getByText('当前筛选下没有提交。').waitFor();
  await tp.getByLabel('评阅状态').selectOption('pending');await summary.filter({hasText:title}).waitFor();
  await tp.locator('.submission-filters').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await screenshot(tp,'teacher-filters-desktop');
  await tp.setViewportSize(small);await summary.filter({hasText:title}).waitFor();await search.scrollIntoViewIfNeeded();
  assert.ok(await tp.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile page overflows');
  await screenshot(tp,'teacher-filters-mobile');await tp.setViewportSize(view);
  await tp.locator('.class-composer > summary').click();
  await tp.getByLabel('选择本人班级').selectOption(classroom.id);
  const downloaded=tp.waitForEvent('download');await tp.getByRole('button',{name:'导出本班进度 CSV'}).click();const file=await downloaded;
  assert.match(file.suggestedFilename(),/\.csv$/);const csv=await readFile(await file.path(),'utf8');
  assert.ok(csv.includes('"'+title+'","0","0","1","0","0"'));assert.doesNotMatch(csv,/林同学|仅在固定快照查看的说明/);
  const newTitle='带提醒的新任务';
  await tp.getByLabel('任务名称',{exact:true}).fill(newTitle);await tp.getByLabel('任务要求',{exact:true}).fill(brief);await tp.getByLabel('人工验收依据',{exact:true}).fill('逐项核对');
  await tp.getByLabel('建议截止时间',{exact:false}).fill('2030-03-04T18:15');
  await tp.getByRole('button',{name:'保存草稿',exact:true}).click();await tp.getByText('同一任务草稿已保存，尚未发布。').waitFor();
  const draft=(await request('GET','/teaching/assignments',teacher.token)).assignments.find(row=>row.title===newTitle);
  assert.equal(draft.suggested_due_at,'2030-03-04T10:15:00.000Z');
  console.log('PASS Chrome: teacher name/status filters, desktop/mobile, authenticated CSV download, local-time deadline saved.');

  const sp=await pageFor('/classroom',view);await login(sp,student.email,password);
  await sp.getByText(/到期后仍可提交/).first().waitFor();await sp.getByRole('button',{name:'账号安全'}).click();
  const dialog=sp.getByRole('dialog',{name:'修改登录密码'});await dialog.getByLabel('当前密码').fill(password);
  await dialog.getByLabel('新密码',{exact:true}).fill(nextPassword);await dialog.getByLabel('确认新密码',{exact:true}).fill(nextPassword);
  await dialog.getByRole('button',{name:'保存新密码'}).click();await sp.locator('#email').waitFor();await login(sp,student.email,nextPassword);
  const ap=await pageFor('/admin',view);await login(ap,admin.email,password);
  await ap.getByLabel('完整邮箱或账号 ID').fill(student.email);await ap.getByRole('button',{name:'查找账号'}).click();
  await ap.locator('tr').filter({hasText:student.email}).getByRole('button',{name:'调整授权'}).click();
  await ap.getByText('重置密码或强制下线',{exact:true}).click();
  const action=ap.locator('.account-actions');
  await action.getByLabel('操作理由').fill('本地浏览器核验会话');await action.getByLabel('管理员当前密码').fill(password);
  await action.getByRole('button',{name:'确认对 林同学 执行'}).click();await action.getByText(/已结束 .* 个会话/).waitFor();
  await sp.reload();await sp.locator('#email').waitFor();
  await action.getByRole('combobox',{name:'账号操作',exact:true}).selectOption('password-reset');
  await action.getByLabel('操作理由').fill('本人申请重置登录密码');await action.getByLabel('管理员当前密码').fill(password);
  await action.getByRole('button',{name:'确认对 林同学 执行'}).click();await action.getByLabel('一次性重置码').waitFor();
  const code=await action.getByLabel('一次性重置码').inputValue();assert.equal(code.length,64);
  await sp.getByText('使用管理员提供的重置码',{exact:true}).click();const recovery=sp.locator('.password-recovery');
  await recovery.getByLabel('一次性重置码').fill(code);await recovery.getByLabel('新密码',{exact:true}).fill(finalPassword);
  await recovery.getByLabel('确认新密码',{exact:true}).fill(finalPassword);await recovery.getByRole('button',{name:'保存新密码'}).click();
  await recovery.getByText('密码已更新，请使用新密码重新登录。').waitFor();await login(sp,student.email,finalPassword);
  assert.equal(errors.length,0,'browser page exception');
  console.log('PASS Chrome: existing student deadline, self-service password change, admin force logout, single-use reset and new login.');
}finally{await browser?.close();await web?.close();await app.close();}
