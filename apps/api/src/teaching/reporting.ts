import {z} from 'zod';
import {TeachingError} from './domain.js';
import {ownClass,type Db} from './store.js';

const input=z.object({role:z.enum(['student','teacher']).default('student'),status:z.enum(['pending','returned','accepted']).optional(),
  name:z.string().trim().max(80).default(''),limit:z.coerce.number().int().min(1).max(100).default(25),cursor:z.string().max(180).optional()}).strict();
const position=z.tuple([z.string().datetime({precision:6}),z.string().uuid()]);
export function submissionQuery(query:unknown) {
  const parsed=input.safeParse(query);
  if(!parsed.success)throw new TeachingError('invalid_input',400);
  let after:z.infer<typeof position>|undefined;
  if(parsed.data.cursor)try{
    after=position.parse(JSON.parse(Buffer.from(parsed.data.cursor,'base64url').toString('utf8')));
  }catch{throw new TeachingError('invalid_input',400);}
  return {...parsed.data,after};
}

export async function teacherSubmissions(db:Db,teacher:string,query:ReturnType<typeof submissionQuery>) {
  const {name,status,limit,after}=query;
  const {rows:[result]}=await db.query(`WITH page AS (
    SELECT s.id,s.number,s.created_at,c.id AS claim_id,c.revision AS claim_revision,c.state,
      a.title,k.name AS class_name,u.name AS student_name,d.decision,d.note AS decision_note,
      NOT EXISTS(SELECT 1 FROM teaching_submissions newer WHERE newer.claim_id=c.id AND newer.number>s.number) AS latest,
      to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
    FROM teaching_submissions s JOIN teaching_claims c ON c.id=s.claim_id
    JOIN teaching_assignments a ON a.id=c.assignment_id JOIN teaching_classes k ON k.id=a.class_id
    JOIN teaching_members m ON m.class_id=k.id AND m.student_id=c.student_id AND m.active
    JOIN users u ON u.id=c.student_id LEFT JOIN teaching_decisions d ON d.submission_id=s.id
    WHERE k.teacher_id=$1 AND ($2='' OR strpos(lower(u.name),lower($2))>0)
      AND ($3::text IS NULL OR ($3='returned' AND d.decision='return') OR ($3='accepted' AND d.decision='accept')
        OR ($3='pending' AND d.id IS NULL AND c.state='submitted' AND NOT EXISTS
            (SELECT 1 FROM teaching_submissions newer WHERE newer.claim_id=c.id AND newer.number>s.number)))
      AND ($4::timestamptz IS NULL OR (s.created_at,s.id)<($4::timestamptz,$5::uuid))
    ORDER BY s.created_at DESC,s.id DESC LIMIT $6
  ) SELECT (SELECT coalesce(json_agg(page ORDER BY created_at DESC,id DESC),'[]') FROM page) AS items,
    (SELECT count(*)::int FROM teaching_claims c JOIN teaching_assignments a ON a.id=c.assignment_id
      JOIN teaching_classes k ON k.id=a.class_id JOIN teaching_members m ON m.class_id=k.id AND m.student_id=c.student_id
      WHERE k.teacher_id=$1 AND m.active AND c.state='submitted') AS pending`,[teacher,name,status??null,after?.[0]??null,after?.[1]??null,limit+1]);
  const rows:Record<string,any>[]=result.items.slice(0,limit),last=rows.at(-1),hasMore=result.items.length>limit;
  const nextCursor=hasMore&&last?Buffer.from(JSON.stringify([last.cursor_time,last.id])).toString('base64url'):null;
  return {submissions:rows.map(({cursor_time,...item})=>item),page:{hasMore,nextCursor,limit},pendingTotal:result.pending};
}

export async function classProgress(db:Db,userId:string,classId:string) {
  await ownClass(db,userId,classId);
  const {rows:[report]}=await db.query(`WITH members AS MATERIALIZED (
    SELECT student_id FROM teaching_members WHERE class_id=$1 AND active
  ), class_size AS (SELECT count(*)::int AS n FROM members), counts AS (
    SELECT c.assignment_id,count(*)::int AS claimed,
      count(*) FILTER(WHERE c.state='working')::int AS working,count(*) FILTER(WHERE c.state='submitted')::int AS submitted,
      count(*) FILTER(WHERE c.state='returned')::int AS returned,count(*) FILTER(WHERE c.state='accepted')::int AS accepted
    FROM teaching_assignments a JOIN teaching_claims c ON c.assignment_id=a.id JOIN members m ON m.student_id=c.student_id
    WHERE a.class_id=$1 AND a.state='published' GROUP BY c.assignment_id
  ), report AS (
    SELECT a.id,a.title,a.published_version_id,a.created_at,n-coalesce(c.claimed,0) AS unclaimed,
      coalesce(c.working,0) AS working,coalesce(c.submitted,0) AS submitted,
      coalesce(c.returned,0) AS returned,coalesce(c.accepted,0) AS accepted
    FROM teaching_assignments a CROSS JOIN class_size LEFT JOIN counts c ON c.assignment_id=a.id
    WHERE a.class_id=$1 AND a.state='published'
  ) SELECT (SELECT n FROM class_size) AS members,
    (SELECT coalesce(jsonb_agg(to_jsonb(report)-'created_at' ORDER BY created_at,id),'[]'::jsonb) FROM report) AS assignments`,[classId]);
  return {members:report.members,assignments:report.assignments,scope:'active_class_members_state_counts_no_private_content'};
}

function csvCell(value:unknown) {
  const text=String(value??'');
  const safe=/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)?"'"+text:text;
  return '"'+safe.replaceAll('"','""')+'"';
}
export function progressCsv(assignments:Record<string,unknown>[]) {
  const lines=[['任务','未领取','已领取未提交','待评','已退回','已验收'],
    ...assignments.map(a=>[a.title,a.unclaimed,a.working,a.submitted,a.returned,a.accepted])];
  return '\uFEFF'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
