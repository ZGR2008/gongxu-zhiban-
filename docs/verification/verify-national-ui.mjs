// Replay the published measurement summary, not a new browser run.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {date,runs}=JSON.parse(await readFile(new URL('./national-ui-matrix.json',import.meta.url),'utf8'));
assert.equal(date,'2026-12-12');assert.equal(runs.length,6);
const pairs=new Set(), names=new Set(runs[0].views.map(v=>v.name));let views=0,responses=0;
for(const r of runs){
 const key=r.viewport[0]+'/'+r.motion;assert.ok(!pairs.has(key));pairs.add(key);
 assert.deepEqual(new Set(r.views.map(v=>v.name)),names);assert.equal(names.size,20);assert.equal(r.views.length,20);
 for(const v of r.views){assert.equal(v.overflow,0);assert.ok(Number.isInteger(v.height)&&v.height>0);}
 assert.equal(r.pageAndHttpErrors,0);assert.equal(r.externalRequests,0);views+=r.views.length;responses+=r.responses;
}
assert.deepEqual(pairs,new Set([1440,1280,390].flatMap(w=>['no-preference','reduce'].map(m=>w+'/'+m))));
assert.equal(views,120);assert.equal(responses,1946);
const mobile=runs.find(r=>r.viewport[0]===390&&r.motion==='no-preference');
const before=mobile.testsBeforePx, after=mobile.views.find(v=>v.name==='tests').height;
assert.deepEqual([before,after],[6674,2563]);const reduction=(100*(before-after)/before).toFixed(1);assert.equal(reduction,'61.6');
console.log(JSON.stringify({date,views,responses,pageAndHttpErrors:0,fullPageOverflows:0,mobileTestCenter:{viewportWidth:390,before,after,reductionPercent:Number(reduction)}}));
