import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activityTitle,activityDateKey,coverageRows,filterGrowthEvents,growthAction,growthActivityDays} from '../apps/web/src/components/growth-model.ts';
import {compareLines,requirementText,snapshotText} from '../apps/web/src/components/line-diff.ts';
import {summarizeProject,workflowRoute,workflowSteps} from '../apps/web/src/components/project-pulse-model.ts';

test('growth translates only an exact recorded status suffix',()=>{
 assert.equal(activityTitle({type:'task_status_changed',title:'todo 队列：todo → doing'}),'todo 队列：待开始 → 进行中');
 assert.equal(activityTitle({type:'test_recorded',title:'failed 处理：blocked'}),'failed 处理：阻塞');
 assert.equal(activityTitle({type:'project_created',title:'项目：failed'}),'项目：failed');
});
test('growth activity bins preserve observed days and counts only',()=>{
  const activity = (day,hour) => ({at:new Date(2026,11,day,hour).toISOString()});
  const first = activity(7,1);
  const last = activity(9,23);
  assert.deepEqual(growthActivityDays([last,first,{at:'invalid'},activity(9,0)]),[
    {date:'2026-12-07',count:1},
    {date:'2026-12-09',count:2},
  ]);
  assert.deepEqual(growthActivityDays([first]),[{date:'2026-12-07',count:1}]);
  assert.deepEqual(growthActivityDays([{at:''},{at:'invalid'}]),[]);
});

const available = data => ({data,error:null});
const current = {id:'current',version:2,status:'confirmed'};
const snapshot = () => ({
  runs:available([{id:'run',requirementVersionId:'current',status:'confirmed',createdAt:'2026-11-20T00:00:00Z'}]),
  tasks:available([]),
  cases:available({
    cases:[],summary:{requirementVersionId:'current',requirementVersion:2,caseRevision:1,capturedAt:'2026-11-20T00:00:00Z',
      total:2,notRun:2,passed:0,failed:0,blocked:0}
  }),
  docs:available([]),
  reviews:available([]),
  knowledge:available({requirementVersionId:'old',successfulSearches:8}),
});

test('six ordered workflow steps use only compatible saved evidence',()=>{
  const data=snapshot();
  const summary=summarizeProject([current],data);
  const steps=workflowSteps(summary,data);
  assert.deepEqual(steps.map(step=>step.route),['requirements','agent','knowledge','reviews','tests','delivery']);
  assert.equal(steps[0].label,'V2 已确认');
  assert.equal(steps[2].label,'检索记录待核对');
  assert.equal(steps[3].label,'暂无审查记录');
  assert.equal(steps[4].label,'人工登记 0/2');
  assert.equal(steps[4].tone,'neutral');
  assert.match(steps[5].label,/待人工交付检查/);
  data.knowledge=available({requirementVersionId:'current',successfulSearches:1});
  assert.equal(workflowSteps(summary,data)[2].label,'1 次检索有记录');
  data.knowledge=available({requirementVersionId:'current',successfulSearches:0});
  assert.equal(workflowSteps(summary,data)[2].label,'暂无已完成的检索');
  assert.equal(workflowRoute('sample','knowledge'),'/knowledge');
  assert.equal(workflowRoute('sample','delivery'),'/delivery/sample');
});

test('new draft, blocked work and unread evidence get truthful next steps',()=>{
  const data=snapshot();
  data.tasks=available([{id:'blocked',requirementVersionId:current.id,status:'blocked'}]);
  assert.equal(summarizeProject([current],data).next.route,'agent');
  const latest={id:'draft',version:3,status:'draft'};
  const summary=summarizeProject([latest,current],data);
  assert.equal(summary.next.route,'requirements');
  assert.match(workflowSteps(summary,data)[0].label,/V3 草稿待确认/);
  data.docs={data:null,error:'unavailable'};
  assert.equal(workflowSteps(summary,data)[5].label,'文档记录暂不可用');
});

test('after all kinds of evidence are available delivery still requires human review',()=>{
  const data=snapshot();
  Object.assign(data.cases.data.summary,{notRun:0,passed:2});
  data.docs=available(['readme','requirements','design','api','test_report','summary'].map(type=>({
    type,requirementVersionId:'current',sourceStatus:'current'
  })));
  const summary=summarizeProject([current],data);
  assert.equal(summary.next.route,'delivery');
  assert.match(summary.next.detail,/不等于项目已验收/);
});

test('growth uses project-level coverage and leaves unexecuted tests at zero',()=>{
  const value={
    scope:'history',coverage:{requirementsProjects:1,reviewedProjects:2},
    counts:{projects:4,confirmedRequirements:8,tasks:{done:3,total:4},testExecutions:{total:0},testCases:1},
  };
  assert.deepEqual(coverageRows(value).map(row=>row.fraction),[.25,.75,.5,0]);
  assert.deepEqual(coverageRows({...value,coverage:undefined}).map(row=>row.recorded),[null,3,null,0]);
  const item={code:'unexecuted_tests',projectId:'actual-project'};
  assert.equal(growthAction(item).path,'/projects/actual-project/tests');
  assert.equal(growthAction({...item,projectId:null}).path,'/dashboard');
  const events=[{type:'project_created'},{type:'requirement_confirmed'}];
  assert.deepEqual(filterGrowthEvents(events,'requirement_confirmed'),[events[1]]);
  assert.deepEqual(filterGrowthEvents(events,'test_recorded'),[]);
});

test('full snapshot comparison keeps blank lines, full long originals and original line numbers',()=>{
  const specimen=(suffix)=>Array.from({length:560},(_,i)=>i===555?'':i+' '+suffix).join('\n')+'\n完整尾部';
  const old={requirement:{content:specimen('旧')},notes:['保留第一行','保留末行']};
  const updated={notes:old.notes,requirement:{content:specimen('新')}};
  assert.equal(snapshotText({alpha:1,z:2}),snapshotText({z:2,alpha:1}));
  assert.deepEqual(JSON.parse(snapshotText(updated)),updated);
  const before=requirementText(old.requirement.content),after=requirementText(updated.requirement.content);
  const {rows,coarse}=compareLines(before,after);
  assert.equal(coarse,true);
  assert.equal(rows.filter(row=>row.before!==null).map(row=>row.text).join('\n'),before);
  assert.equal(rows.filter(row=>row.after!==null).map(row=>row.text).join('\n'),after);
  assert.equal(rows.at(-1).before,561);
  assert.equal(rows.at(-1).after,561);
});

test('chart columns reconcile with local-date detail rows after type filtering',()=>{
  const rows = [
    {type:'code_reviewed',at:new Date(2026,11,7,23,59).toISOString()},
    {type:'test_recorded',at:new Date(2026,11,8,0,1).toISOString()},
    {type:'test_recorded',at:new Date(2026,11,8,23,59).toISOString()},
    {type:'test_recorded',at:'invalid'},
  ];
  for(const type of ['all','test_recorded','code_reviewed']){
    const selected=filterGrowthEvents(rows,type);
    for(const day of growthActivityDays(selected)) assert.equal(day.count,selected.filter(row=>activityDateKey(row.at)===day.date).length);
  }
  assert.equal(activityDateKey('invalid'),null);
  assert.equal(activityDateKey(''),null);
});
test('pipeline connectors require adjacent saved records and flag blocked work separately',()=>{
  const data=snapshot();
  data.tasks=available([{id:'t',requirementVersionId:current.id,status:'blocked'}]);
  let steps=workflowSteps(summarizeProject([current],data),data);
  assert.equal(steps[0].linked,true);
  assert.equal(steps[1].short,'1 项阻塞');
  assert.equal(steps[1].tone,'attention');
  assert.equal(steps[1].linked,false);
  assert.equal(steps[5].linked,false);
  data.knowledge=available({requirementVersionId:'current',successfulSearches:1});
  steps=workflowSteps(summarizeProject([current],data),data);
  assert.equal(steps[1].linked,true);
  assert.equal(steps[2].linked,false);
});
