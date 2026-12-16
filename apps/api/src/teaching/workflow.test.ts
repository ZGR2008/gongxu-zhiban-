import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareSavedSnapshots} from './workflow.js';

const current={
  schema:'teaching-submission-v2', assignment:{id:'assignment',suggestedDueAt:new Date('2026-12-20T12:00:00Z')},
  requirement:{version:1,content:'图书登记\n完整原文'}, project:{name:'图书借阅',id:'project'},
  tasks:[],cases:[{result:'not_run',execution_note:''}],documents:[{revision:2,content:'保留完整文档'}],
  items:[],links:[],chains:[],evidence:{taskRevision:4,caseRevision:2,traceRevision:0},gaps:['缺口提示'],
};
const saved=JSON.parse(JSON.stringify(current));

test('snapshot comparison normalizes JSONB ordering and Date values and ignores derived wording',()=>{
  assert.equal(compareSavedSnapshots({...saved,project:{id:'project',name:'图书借阅'},gaps:['旧提示']},current),'same');
});

test('saved evidence or revision differences are real changes; legacy snapshots stay unknown',()=>{
  assert.equal(compareSavedSnapshots(saved,{...current,cases:[{result:'passed',execution_note:'教师本地核对'}]}),'changed');
  assert.equal(compareSavedSnapshots(saved,{...current,documents:[{...current.documents[0],revision:3}]}),'changed');
  assert.equal(compareSavedSnapshots(saved,{...current,evidence:{...current.evidence,traceRevision:1}}),'changed');
  assert.equal(compareSavedSnapshots({...saved,schema:'teaching-submission-v1'},current),'unavailable');
  const {documents,...incomplete}=saved;
  assert.equal(compareSavedSnapshots(incomplete,current),'unavailable');
});
