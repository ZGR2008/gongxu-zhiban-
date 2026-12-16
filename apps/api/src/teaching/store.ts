import type {Db,Role} from './access.js';
export {roles,transaction,type Db,type Role} from './access.js';
import {TeachingError, snapshotDigest, teachingGaps} from './domain.js';
import {requirementItems} from '../trace/domain.js';
export async function audit(db:Db,userId:string,action:string,target:string,metadata:Record<string,unknown>={}){
 await db.query('INSERT INTO teaching_audit(actor_id,action,target_id,metadata) VALUES($1,$2,$3,$4)',[userId,action,target,JSON.stringify(metadata)]);
}
export async function ownClass(db:Db,userId:string,id:string){
 const row=(await db.query('SELECT * FROM teaching_classes WHERE id=$1 AND teacher_id=$2',[id,userId])).rows[0];
 if(!row)throw new TeachingError('not_found',404);return row;
}
export async function ownClaim(db:Db,userId:string,id:string,readOnly=false){
 const row=(await db.query(`SELECT c.*,a.class_id,v.title,v.brief,v.rubric,v.number AS assignment_revision,v.number AS assignment_version,v.suggested_due_at,pv.id AS latest_version_id,pv.applicability FROM teaching_claims c
 JOIN teaching_assignments a ON a.id=c.assignment_id JOIN teaching_assignment_versions v ON v.id=c.assignment_version_id JOIN teaching_assignment_versions pv ON pv.id=a.published_version_id JOIN teaching_members m ON m.class_id=a.class_id AND m.student_id=c.student_id AND m.active
 WHERE c.id=$1 AND c.student_id=$2 ${readOnly?'FOR SHARE':'FOR UPDATE'} OF c FOR SHARE OF a`,[id,userId])).rows[0];
 if(!row)throw new TeachingError('not_found',404);return row;
}
export async function submitted(db:Db,userId:string,id:string,role:Role,lockClaim=false,accessOnly=false){
 const columns=accessOnly?'c.student_id,s.id,s.claim_id,s.number,s.created_at':'s.*,c.student_id,c.revision AS claim_revision,c.state,c.id AS owned_claim_id,a.class_id,k.teacher_id,u.name AS student_name';
 const row=(await db.query(`SELECT ${columns}
 FROM teaching_submissions s JOIN teaching_claims c ON c.id=s.claim_id JOIN teaching_assignments a ON a.id=c.assignment_id
 JOIN teaching_classes k ON k.id=a.class_id JOIN teaching_members m ON m.class_id=k.id AND m.student_id=c.student_id AND m.active
 JOIN users u ON u.id=c.student_id WHERE s.id=$1 AND ${role==='teacher'?'k.teacher_id':'c.student_id'}=$2 ${lockClaim?'FOR UPDATE OF c':''}`,[id,userId])).rows[0];
 if(!row)throw new TeachingError('not_found',404);
 if(role==='teacher'&&row.student_id===userId)throw new TeachingError('self_review_forbidden',403);
 return row;
}
export function revision(actual:number,expected:number){if(actual!==expected)throw new TeachingError('teaching_revision_changed');}

/** Only explicitly submitted current-version data. No code drafts, uploaded knowledge, old projects or private generations. */
export async function makeSnapshot(db:Db,claim:Record<string,any>){
 const project=(await db.query('SELECT id,name,description FROM projects WHERE id=$1 AND owner_id=$2 FOR SHARE',[claim.project_id,claim.student_id])).rows[0];
 if(!project)throw new TeachingError('not_found',404);
 // All material and evidence counters come from the same MVCC statement snapshot.
 const section=(table:string,columns:string)=>`(SELECT COALESCE(json_agg(x ORDER BY x.id),'[]') FROM
   (SELECT ${columns} FROM ${table} WHERE project_id=$1 AND requirement_version_id=r.id ORDER BY id LIMIT 1001) x)`;
 const {rows:[row]}=await db.query(`SELECT r.id,r.version,r.content #>> '{}' AS content,r.status,
   ${section('tasks','id,title,stage,description,deliverable,status,agent_run_id')} AS tasks,
   ${section('practice_test_cases','id,title,category,preconditions,steps,expected,result,execution_note,executed_at,revision,execution_revision,model_name')} AS cases,
   ${section('project_documents','id,type,content,revision,source_snapshot')} AS documents,
   ${section('trace_links','id,item_id,task_id,case_id,case_revision,status,origin,review_note')} AS links,
   ${section('task_test_links','id,item_id,task_id,case_id,case_revision,status,review_note,reviewed_at')} AS chains,
   COALESCE(e.task_revision,0) AS "taskRevision",COALESCE(e.case_revision,0) AS "caseRevision",COALESCE(e.trace_revision,0) AS "traceRevision"
   FROM (SELECT * FROM requirement_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1) r
   LEFT JOIN requirement_evidence_state e ON e.requirement_version_id=r.id AND e.project_id=r.project_id`,[project.id]);
 if(!row||row.status!=='confirmed')throw new TeachingError('confirmed_latest_requirement_required',422);
 const {tasks,cases,documents,links,chains}=row;
 if([tasks,cases,documents,links,chains].some(items=>items.length>1000))throw new TeachingError('submission_snapshot_too_large',422);
 // Match the existing JSON representation of timestamps returned by pg's row parser.
 for(const item of cases)if(item.executed_at)item.executed_at=new Date(item.executed_at).toISOString();
 for(const item of chains)if(item.reviewed_at)item.reviewed_at=new Date(item.reviewed_at).toISOString();
 const requirement={id:row.id,version:row.version,content:row.content,status:row.status};
 const items=requirementItems(project.id,requirement.id,requirement.content);
 const evidence={requirementVersionId:row.id,taskRevision:row.taskRevision,caseRevision:row.caseRevision,traceRevision:row.traceRevision};
 const snapshot={schema:'teaching-submission-v2',assignment:{id:claim.assignment_id,versionId:claim.assignment_version_id,version:claim.assignment_version,title:claim.title,brief:claim.brief,rubric:claim.rubric,revision:claim.assignment_revision,...(claim.suggested_due_at?{suggestedDueAt:claim.suggested_due_at}:{} )},project,requirement,tasks,cases,documents,items,links,chains,
  evidence,gaps:teachingGaps({tasks,cases,documents,items,links,chains,evidence}),evidenceKind:'人工登记，平台未执行学生代码；教师验收不改变测试结果'};
 if(Buffer.byteLength(JSON.stringify(snapshot))>1_000_000)throw new TeachingError('submission_snapshot_too_large',422);
 return {snapshot,fingerprint:snapshotDigest(snapshot)};
}
