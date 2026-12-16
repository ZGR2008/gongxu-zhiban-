import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseModelJson} from './model-json.js';
import {validatePlan} from '../agent/validate.js';
import {parseGeneratedCases} from '../practice/validation.js';
const fence=(s:string)=>'`'.repeat(3)+'json\r\n'+s+'\r\n'+'`'.repeat(3);
test('a whole JSON fence is transport formatting, prose and extra documents remain errors',()=>{
 assert.deepEqual(parseModelJson(fence('{"content":"原文 ` 不变"}')),{content:'原文 ` 不变'});
 for(const raw of ['说明\n'+fence('{}'),fence('{}')+'\n说明',fence('{}')+fence('{}'),fence('{}').replace('json','python')])assert.throws(()=>parseModelJson(raw));
});
test('fenced plans still require permitted citations and acyclic dependencies',()=>{
 const t={key:'a',stage:'开发',title:'步骤',description:'核对',deliverable:'草稿',dependsOn:[] as string[],citations:[] as string[]};
 const check=(task:typeof t)=>validatePlan(fence(JSON.stringify({tasks:[task]})),[]);
 assert(check(t).plan);assert(check({...t,dependsOn:['a']}).errors.length);assert(check({...t,citations:['11111111-1111-4111-8111-111111111111']}).errors.length);
});
test('wrapped test generation still enforces category coverage and the strict schema',()=>{
 const cases=['normal','boundary','exception'].map(category=>({category,title:'条目',preconditions:'',steps:'步骤',expected:'预期'}));
 assert.equal(parseGeneratedCases(fence(JSON.stringify({cases})))?.length,3);
 assert.equal(parseGeneratedCases(fence(JSON.stringify({cases:[cases[0],cases[0],cases[0]]}))),null);
 assert.equal(parseGeneratedCases(fence(JSON.stringify({cases,verified:true}))),null);
});

