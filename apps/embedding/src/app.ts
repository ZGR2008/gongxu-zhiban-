import Fastify from 'fastify';
import { z } from 'zod';
import { manifest, validVector, type EmbeddingEngine } from './model.js';

const textInput = z.string().trim().min(1).max(12_000).refine(text => !/[\u0000\ud800-\udfff]/u.test(text));
const inputSchema = z.object({
  model: z.literal(manifest.id),
  input: z.union([textInput, z.array(textInput).min(1).max(32)]),
  encoding_format: z.literal('float').optional(),
}).strict();

export function createEmbeddingApp(getEngine: () => EmbeddingEngine | undefined, hasFailed: () => boolean = () => false, timeoutMs=45_000) {
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2_147_483_647)throw new RangeError('invalid_embedding_timeout');
  // Do not record request text or authorization headers in this local inference service.
  const app = Fastify({ logger: false, bodyLimit: 200_000 });
  let busy = false, overdue = false;
  app.setErrorHandler((_error, _request, reply) => reply.code(400).send({ error: 'invalid_request' }));
  app.get('/health', async () => ({ status: 'ok', modelState: hasFailed() ? 'failed' : getEngine()?.state ?? 'loading' }));
  app.get('/ready', async (_request, reply) => {
    if(overdue)return reply.code(503).send({status:'not_ready',error:'embedding_timeout'});
    const state=getEngine()?.state;
    if (hasFailed() || state !== 'ready') return reply.code(503).send({ status: 'not_ready', error: hasFailed() || state==='failed' ? 'model_load_failed' : 'model_loading' });
    return { status: 'ready', model: manifest.id, dimensions: manifest.dimensions };
  });
  app.post('/v1/embeddings', async (request, reply) => {
    const parsed = inputSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input_or_model' });
    const input = typeof parsed.data.input === 'string' ? [parsed.data.input] : parsed.data.input;
    if (input.reduce((total, item) => total + item.length, 0) > 32_000) return reply.code(413).send({ error: 'batch_too_large' });
    const engine = getEngine();
    if (hasFailed() || engine?.state !== 'ready') return reply.code(503).send({ error: hasFailed() || engine?.state==='failed' ? 'model_load_failed' : 'model_loading' });
    if (busy) return reply.header('Retry-After','1').code(429).send({ error: 'embedding_busy' });
    const controller = new AbortController();
    const disconnect = () => { if (!reply.raw.writableEnded) controller.abort(); };
    request.raw.once('aborted', disconnect);
    reply.raw.once('close', disconnect);
    let rejectWait!: (error:unknown) => void;
    const stopped = new Promise<never>((_, reject) => { rejectWait=reject; });
    const stopWaiting = () => rejectWait(controller.signal.reason);
    controller.signal.addEventListener('abort', stopWaiting, {once:true});
    if (request.raw.aborted || reply.raw.destroyed) disconnect();
    busy = true;
    const deadline = setTimeout(() => { overdue = true; controller.abort(); }, timeoutMs);
    // A native ONNX call cannot be preempted. Never hand its slot to another
    // request on a timeout. Stop before the next window and release on settlement.
    const inference = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return engine.embed(input, controller.signal);
    }).finally(() => { busy = false; overdue = false; });
    try {
      const vectors = await Promise.race([inference,stopped]);
      if (!Array.isArray(vectors) || vectors.length !== input.length) throw new Error('invalid_model_output');
      for (const vector of vectors) if (!validVector(vector)) throw new Error('invalid_model_output');
      return { object: 'list', model: manifest.id, data: vectors.map((embedding, index) => ({ object: 'embedding', index, embedding })) };
    } catch {
      if (reply.raw.destroyed || request.raw.aborted) return reply;
      if (controller.signal.aborted) return reply.code(504).send({error:'embedding_timeout'});
      return reply.code(500).send({ error: 'embedding_inference_failed' });
    } finally {
      clearTimeout(deadline);
      controller.signal.removeEventListener('abort', stopWaiting);
      request.raw.off('aborted',disconnect);
      reply.raw.off('close',disconnect);
    }
  });
  return app;
}
