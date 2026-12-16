import Fastify from 'fastify';
import {hasInvalidText} from './text-boundary.js';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import {startSessionMaintenance} from './session-maintenance.js';
import {registerAccountSecurity} from './account-security.js';
import { registerProjectRoutes,authorizeRequest } from './project-routes.js';
import {registerTeachingRoutes} from './teaching/routes.js';
import {aiCaller} from './teaching/quota.js';
import {registerPublicKnowledgeRoutes} from './rag/public.js';
import type { ProjectStore } from './project-store.js';
import type { Pool } from 'pg';
import { registerAiRoutes } from './ai/routes.js';
import type { AiConfig } from './ai/model.js';
import type { AiGenerationStore } from './ai/store.js';
import { registerKnowledgeRoutes } from './rag/routes.js';
import type { EmbeddingConfig } from './rag/embeddings.js';
import { registerAgentRoutes } from './agent/routes.js';
import { registerPracticeRoutes } from './practice/routes.js';
import { registerDocumentRoutes } from './documents/routes.js';
import { PgDocumentStore } from './documents/store.js';
import { registerGrowthRoutes } from './growth/routes.js';
import { registerTraceRoutes } from './trace/routes.js';
import { registerSegmentRoutes } from './trace/segment-routes.js';
import { registerLongPlanRoutes } from './long-plan/routes.js';
import { databaseReadiness, migrationFiles } from './database-readiness.js';

export interface DatabaseCheck {
  query: (sql: string) => Promise<unknown>;
  end: () => Promise<void>;
}

export async function createApp(options: { database?: DatabaseCheck; pool?: Pool; projectStore?: ProjectStore; aiConfig?: AiConfig; aiGenerationStore?: AiGenerationStore; embeddingConfig?: EmbeddingConfig; corsOrigin: string; logger?: boolean; trustProxy?:false|string[]; sessionCleanupMinutes?:number }) {
  const versions = (await migrationFiles()).map(file => file.slice(0, -4));
  const app=Fastify({trustProxy:options.trustProxy??false,logger:options.logger?{
    // Log the route template only. Search terms, tokens and IDs do not belong in request logs.
    serializers:{req:req=>({method:req.method,route:req.routeOptions?.url})},
    redact:['req.headers.authorization','req.headers.cookie','res.headers["set-cookie"]']}:false});
  app.decorateRequest('authLookup',undefined);
  app.decorateRequest('sessionEpoch',undefined);
  await app.register(helmet,{contentSecurityPolicy:{useDefaults:false,directives:{
    defaultSrc:["'none'"],baseUri:["'none'"],frameAncestors:["'self'"],formAction:["'none'"]
  }},strictTransportSecurity:false});
  app.addHook('onRequest',async(req,reply)=>{
    if(req.headers.authorization||req.url.startsWith('/auth/'))reply.header('Cache-Control','no-store');
  });
  app.addHook('preValidation',async(request,reply)=>{
    if(hasInvalidText(request.body)||hasInvalidText(request.query)||hasInvalidText(request.params)){
      return reply.code(400).send({error:'invalid_input'});
    }
  });
  app.setNotFoundHandler((_request,reply)=>reply.code(404).send({error:'not_found'}));
  app.setErrorHandler((error, _request, reply) => {
    const candidate = typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : undefined;
    const status = typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate < 500 ? candidate : 500;
    if (status === 500) app.log.error('Request failed');
    return reply.code(status).send({ error: status === 500 ? 'internal_error' : 'invalid_request' });
  });
  await app.register(cors, { origin: options.corsOrigin });
  app.addHook('preHandler',(request,_reply,done)=>{
    if(!options.projectStore){done();return;}
    void authorizeRequest(request,options.projectStore).then(user=>{
      if(user&&options.pool)aiCaller.run({pool:options.pool!,userId:user.id},done);else done();
    }).catch(done);
  });
  await registerProjectRoutes(app, options.projectStore);
  await registerAccountSecurity(app,options.pool,options.projectStore);
  await registerTeachingRoutes(app,options.projectStore,options.pool,options.aiConfig);
  await registerAiRoutes(app, options.projectStore, options.aiConfig, options.aiGenerationStore);
  await registerKnowledgeRoutes(app, options.projectStore, options.pool, options.embeddingConfig, options.aiConfig);
  await registerPublicKnowledgeRoutes(app,options.projectStore,options.pool,options.embeddingConfig);
  await registerAgentRoutes(app, options.projectStore, options.pool, options.aiConfig, options.embeddingConfig);
  await registerPracticeRoutes(app, options.projectStore, options.pool, options.aiConfig,{embedding:options.embeddingConfig});
  await registerDocumentRoutes(app, options.projectStore, options.pool ? new PgDocumentStore(options.pool) : undefined, options.aiConfig);
  await registerGrowthRoutes(app, options.projectStore, options.pool);
  await registerTraceRoutes(app, options.projectStore, options.pool);
  await registerSegmentRoutes(app, options.projectStore, options.pool);
  await registerLongPlanRoutes(app, options.projectStore, options.pool, options.aiConfig, options.embeddingConfig);
  app.get('/health', async () => ({ status: 'ok', service: 'gongxu-api' }));
  app.get('/ready', async (_request, reply) => {
    if (!options.database) {
      return reply.code(503).send({ status: 'not_ready', database: 'not_configured' });
    }
    try {
      const result = await databaseReadiness(options.database, versions);
      return reply.code(result.status === 'ready' ? 200 : 503).send(result);
    } catch {
      app.log.error('Database readiness check failed');
      return reply.code(503).send({ status: 'not_ready', database: 'unavailable' });
    }
  });
  let stopMaintenance:(()=>Promise<void>)|undefined;
  if(options.pool&&options.sessionCleanupMinutes) {
    app.addHook('onReady',async()=>{stopMaintenance=startSessionMaintenance(options.pool!,options.sessionCleanupMinutes!*60_000,()=>app.log.warn('Expired session cleanup was deferred'));});
  }
  app.addHook('onClose',async()=>{await stopMaintenance?.();await options.database?.end();});
  return app;
}
