import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ProjectStore } from '../project-store.js';
import { authorizeRequest } from '../project-routes.js';

const taskParams = z.object({ projectId: z.string().uuid(), taskId: z.string().uuid() });
const updateBody = z.object({ status: z.enum(['todo', 'doing', 'review', 'done', 'blocked']) }).strict();
type Counts = {
  projects: number; confirmedRequirements: number;
  tasks: { total: number; todo: number; doing: number; review: number; done: number; blocked: number };
  codeReviews: number; syntaxFindings: number; testCases: number;
  testExecutions: { total: number; passed: number; failed: number; blocked: number };
};

// Suggestions are deterministic observations about recorded work, not a skill score.
export function recommendations(counts: Counts) {
  const items: { code: string; text: string; evidence: string }[] = [];
  if (counts.tasks.blocked > 0) items.push({ code: 'blocked_tasks', text: '检查阻塞任务，记录阻塞原因并拆分下一步。', evidence: `当前 ${counts.tasks.blocked} 项任务处于阻塞状态，共 ${counts.tasks.total} 项任务。` });
  if (counts.syntaxFindings > 0) items.push({ code: 'syntax_findings', text: '回看语法检查记录，逐条修正并重新提交代码检查。', evidence: `${counts.codeReviews} 次代码审查中记录了 ${counts.syntaxFindings} 条语法诊断；诊断数量不等于未修复问题数量。` });
  if (counts.testCases > counts.testExecutions.total) items.push({ code: 'unexecuted_tests', text: '按用例步骤进行人工测试，并记录实际执行结果。', evidence: `${counts.testCases} 条用例中有 ${counts.testExecutions.total} 条记录了当前执行结果。` });
  if (counts.testExecutions.failed > 0) items.push({ code: 'failed_tests', text: '核对失败用例与需求，修复后重新执行并记录结果。', evidence: `${counts.testExecutions.total} 条当前执行记录中有 ${counts.testExecutions.failed} 条标记为失败。` });
  return items;
}

export async function registerGrowthRoutes(app: FastifyInstance, store?: ProjectStore, pool?: Pool) {
  app.get('/growth', async (request, reply) => {
    if (!store || !pool) return reply.code(503).send({ error: 'database_not_configured' });
    try {
      const user = await authorizeRequest(request, store);
      if (!user) return reply.code(401).send({ error: 'unauthorized' });
      const selection=z.object({scope:z.enum(['current','history']).default('current')}).strict().safeParse(request.query);
      if(!selection.success)return reply.code(400).send({error:'invalid_input'});
      const history=selection.data.scope==='history';
      // Counts and the last 30 events must describe the same MVCC snapshot.
      const summary=await pool.query(`WITH owned AS (SELECT id FROM projects WHERE owner_id=$1),
          current_versions AS (
            SELECT DISTINCT ON (project_id) id,project_id FROM requirement_versions
            WHERE project_id IN (SELECT id FROM owned) AND status='confirmed'
            ORDER BY project_id,version DESC
          ),
          scoped_tasks AS (
            SELECT t.project_id,t.status FROM tasks t WHERE t.project_id IN (SELECT id FROM owned)
              AND ($2::boolean OR t.requirement_version_id IN (SELECT id FROM current_versions))
          ),
          scoped_cases AS (
            SELECT c.project_id,c.result FROM practice_test_cases c WHERE c.project_id IN (SELECT id FROM owned)
              AND ($2::boolean OR c.requirement_version_id IN (SELECT id FROM current_versions))
          ), recent AS (
          SELECT 'project_created' AS type,p.id AS "projectId",p.name AS "projectName",p.name AS title,p.created_at AS at,p.id AS event_id FROM projects p WHERE p.owner_id=$1
          UNION ALL SELECT 'requirement_confirmed',p.id,p.name,'需求版本 ' || r.version,r.confirmed_at,r.id FROM requirement_versions r JOIN projects p ON p.id=r.project_id WHERE p.owner_id=$1 AND r.status='confirmed'
          UNION ALL SELECT 'task_status_changed',p.id,p.name,t.title || '：' || e.previous_status || ' → ' || e.new_status,e.created_at,e.id FROM task_status_events e JOIN projects p ON p.id=e.project_id JOIN tasks t ON t.id=e.task_id AND t.project_id=e.project_id WHERE p.owner_id=$1
          UNION ALL SELECT 'code_reviewed',p.id,p.name,c.language || ' 代码审查',c.created_at,c.id FROM code_reviews c JOIN projects p ON p.id=c.project_id WHERE p.owner_id=$1
          UNION ALL SELECT 'test_recorded',p.id,p.name,c.title || '：' || c.result,c.executed_at,c.id FROM practice_test_cases c JOIN projects p ON p.id=c.project_id WHERE p.owner_id=$1 AND c.executed_at IS NOT NULL AND c.result<>'not_run'
          ORDER BY at DESC,event_id LIMIT 30
          )
          SELECT
            COALESCE((SELECT jsonb_agg(to_jsonb(a)-'event_id' ORDER BY a.at DESC,a.event_id) FROM recent a),'[]'::jsonb) AS events,
            (SELECT count(*)::int FROM owned) AS projects,
            (SELECT count(*)::int FROM current_versions) AS "requirementsProjects",
            (SELECT count(DISTINCT project_id)::int FROM code_reviews WHERE project_id IN (SELECT id FROM owned)) AS "reviewedProjects",
            (SELECT project_id FROM scoped_tasks WHERE status='blocked' ORDER BY project_id LIMIT 1) AS blocked_tasks,
            (SELECT project_id FROM code_reviews WHERE project_id IN (SELECT id FROM owned) AND jsonb_array_length(syntax_findings)>0 ORDER BY created_at DESC,id LIMIT 1) AS syntax_findings,
            (SELECT project_id FROM scoped_cases WHERE result='not_run' ORDER BY project_id LIMIT 1) AS unexecuted_tests,
            (SELECT project_id FROM scoped_cases WHERE result='failed' ORDER BY project_id LIMIT 1) AS failed_tests,
            (SELECT count(*)::int FROM requirement_versions WHERE project_id IN (SELECT id FROM owned) AND status='confirmed' AND ($2::boolean OR id IN (SELECT id FROM current_versions))) AS "confirmedRequirements",
            (SELECT count(*)::int FROM scoped_tasks) AS "tasksTotal",
            (SELECT count(*)::int FROM scoped_tasks WHERE status='todo') AS todo,
            (SELECT count(*)::int FROM scoped_tasks WHERE status='doing') AS doing,
            (SELECT count(*)::int FROM scoped_tasks WHERE status='review') AS review,
            (SELECT count(*)::int FROM scoped_tasks WHERE status='done') AS done,
            (SELECT count(*)::int FROM scoped_tasks WHERE status='blocked') AS blocked,
            (SELECT count(*)::int FROM code_reviews WHERE project_id IN (SELECT id FROM owned)) AS "codeReviews",
            (SELECT COALESCE(sum(jsonb_array_length(syntax_findings)),0)::int FROM code_reviews WHERE project_id IN (SELECT id FROM owned)) AS "syntaxFindings",
            (SELECT count(*)::int FROM scoped_cases) AS "testCases",
            (SELECT count(*)::int FROM scoped_cases WHERE result<>'not_run') AS "executedTests",
            (SELECT count(*)::int FROM scoped_cases WHERE result='passed') AS "passedTests",
            (SELECT count(*)::int FROM scoped_cases WHERE result='failed') AS "failedTests",
            (SELECT count(*)::int FROM scoped_cases WHERE result='blocked') AS "blockedTests"`, [user.id,history]);
      const s = summary.rows[0];
      const counts: Counts = { projects: s.projects, confirmedRequirements: s.confirmedRequirements,
        tasks: { total: s.tasksTotal, todo: s.todo, doing: s.doing, review: s.review, done: s.done, blocked: s.blocked },
        codeReviews: s.codeReviews, syntaxFindings: s.syntaxFindings, testCases: s.testCases,
        testExecutions: { total: s.executedTests, passed: s.passedTests, failed: s.failedTests, blocked: s.blockedTests } };
      return {counts, coverage:{requirementsProjects:s.requirementsProjects,reviewedProjects:s.reviewedProjects},
        events:s.events,scope:selection.data.scope,
        recommendations:history?[]:recommendations(counts).map(item=>({...item,projectId:s[item.code]??null})),
        disclaimer:history?'历史累计视图包含所有需求版本的任务及各用例最近一次人工结果，不代表当前需求已验证，也不代表编程能力测评。审查、语法诊断与最近活动均为账号历史记录。':'任务与测试仅统计每个项目最近已确认需求，历史版本结果不计入当前进度。审查、语法诊断与最近活动为账号历史记录；结果由人工登记，不代表编程能力测评。'};
    } catch { request.log.error('growth read failed'); return reply.code(503).send({ error: 'database_unavailable' }); }
  });

  app.get('/projects/:projectId/workflow-evidence', async (request, reply) => {
    if (!store || !pool) return reply.code(503).send({ error: 'database_not_configured' });
    try {
      const user = await authorizeRequest(request, store);
      if (!user) return reply.code(401).send({ error: 'unauthorized' });
      const params = z.object({projectId:z.string().uuid()}).safeParse(request.params);
      if (!params.success) return reply.code(400).send({error:'invalid_input'});
      const {rows:[evidence]} = await pool.query(`SELECT r.id AS "requirementVersionId",
        (SELECT count(*)::int FROM agent_tool_calls tool
          JOIN agent_steps step ON step.id=tool.step_id JOIN agent_runs run ON run.id=step.run_id
          WHERE run.project_id=p.id AND run.requirement_version_id=r.id
            AND tool.tool_name='knowledge_search' AND tool.status='succeeded') AS "successfulSearches"
        FROM projects p LEFT JOIN LATERAL (
          SELECT id FROM requirement_versions WHERE project_id=p.id AND status='confirmed' ORDER BY version DESC LIMIT 1
        ) r ON true WHERE p.id=$1 AND p.owner_id=$2`, [params.data.projectId,user.id]);
      if (!evidence) return reply.code(404).send({error:'not_found'});
      reply.header('Cache-Control','no-store');
      return evidence;
    } catch {
      request.log.error('workflow evidence read failed');
      return reply.code(503).send({error:'database_unavailable'});
    }
  });

  app.patch('/projects/:projectId/tasks/:taskId', async (request, reply) => {
    if (!store || !pool) return reply.code(503).send({ error: 'database_not_configured' });
    try {
      const user = await authorizeRequest(request, store);
      if (!user) return reply.code(401).send({ error: 'unauthorized' });
      const params = taskParams.safeParse(request.params); const body = updateBody.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_input' });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Match requirement confirmation's project-first lock order. Check the
        // version only after acquiring it so a waiting write sees the new commit.
        const owned = await client.query('SELECT id FROM projects WHERE id=$1 AND owner_id=$2 FOR UPDATE', [params.data.projectId, user.id]);
        if (!owned.rows.length) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'not_found' }); }
        const current = await client.query(`SELECT t.id,t.project_id AS "projectId",t.title,t.status,
          t.requirement_version_id AS "requirementVersionId",
          (SELECT id FROM requirement_versions WHERE project_id=$2 AND status='confirmed' ORDER BY version DESC LIMIT 1) AS "currentRequirementId"
          FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=$1 AND t.project_id=$2 AND p.owner_id=$3 FOR UPDATE OF t`, [params.data.taskId, params.data.projectId, user.id]);
        const task = current.rows[0];
        if (!task) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'not_found' }); }
        if (!task.requirementVersionId || task.requirementVersionId !== task.currentRequirementId) {
          await client.query('ROLLBACK'); return reply.code(409).send({ error: 'task_requirement_outdated' });
        }
        if (task.status !== body.data.status) {
          await client.query('UPDATE tasks SET status=$2 WHERE id=$1', [task.id, body.data.status]);
          await client.query('INSERT INTO task_status_events(task_id,project_id,actor_id,previous_status,new_status) VALUES($1,$2,$3,$4,$5)', [task.id, params.data.projectId, user.id, task.status, body.data.status]);
          task.status = body.data.status;
        }
        await client.query('COMMIT'); return { task: { id: task.id, projectId: task.projectId, title: task.title, status: task.status } };
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    } catch { request.log.error('task update failed'); return reply.code(503).send({ error: 'database_unavailable' }); }
  });
}
