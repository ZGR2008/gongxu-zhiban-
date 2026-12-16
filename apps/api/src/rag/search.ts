export interface SearchDb { query: (sql: string, values: unknown[]) => Promise<{ rows: KnowledgeHit[] }> }
export interface KnowledgeHit { id:string; document_id:string; document_name:string; page:number|null; content:string; distance:number; scope?:'personal'|'platform_public'; startOffset?:number|null; endOffset?:number|null; vectorMatch?:boolean; keywordMatch?:boolean }

/** Both candidate lists apply the same access and embedding boundaries before ranking. */
export async function searchKnowledge(db:SearchDb,ownerId:string,model:string,vector:number[],limit=5,maxDistance=0.5,question=''):Promise<KnowledgeHit[]>{
  if(!ownerId||!model||!Array.isArray(vector)||vector.length<1||vector.length>4096||
    vector.some(n=>!Number.isFinite(n))||!vector.some(n=>n!==0)||!Number.isInteger(limit)||limit<1||limit>20||
    !Number.isFinite(maxDistance)||maxDistance<0||maxDistance>2)throw new Error('Invalid knowledge search parameters');
  const indexed=vector.length===512;
  const scope=`(d.owner_id = $1 OR d.visibility='platform_public') AND d.status='ready'
    AND c.embedding_model=$2 AND vector_dims(c.embedding)=$3`;
  // The literal predicate and expression match the partial HNSW index, also with a prepared query plan.
  const distance=indexed?'((CASE WHEN vector_dims(c.embedding)=512 THEN c.embedding END)::vector(512)) <=> $4::vector(512)'
    :'(CASE WHEN vector_dims(c.embedding)=$3 THEN c.embedding END) <=> $4::vector';
  const terms=question?'gongxu_knowledge_terms($7)':'ARRAY[]::text[]';
  const values:unknown[]=[ownerId,model,vector.length,`[${vector.join(',')}]`,maxDistance,limit];
  if(question)values.push(question);
  const result=await db.query(`WITH semantic_pool AS MATERIALIZED (
      SELECT c.id, ${distance} AS distance FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id
      WHERE ${scope} ${indexed?'AND vector_dims(c.embedding)=512':''} ORDER BY ${distance} LIMIT ($6::int*6)
    ), semantic AS (
      SELECT id,row_number() OVER(ORDER BY distance,id) AS rank FROM semantic_pool WHERE distance<=$5
    ), keywords AS MATERIALIZED (
      SELECT c.id,(SELECT count(*) FROM unnest(${terms}) term WHERE term=ANY(gongxu_knowledge_terms(c.content))) AS matches
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id
      WHERE ${scope} AND gongxu_knowledge_terms(c.content) && ${terms}
      ORDER BY matches DESC,c.id LIMIT ($6::int*6)
    ), ranks AS (
      SELECT id,rank,'vector' AS channel FROM semantic UNION ALL SELECT id,row_number() OVER(ORDER BY matches DESC,id),'keyword' FROM keywords
    ), fused AS (
      SELECT id,sum(1.0/(60+rank)) AS score,bool_or(channel='vector') AS vector_match,bool_or(channel='keyword') AS keyword_match FROM ranks GROUP BY id ORDER BY score DESC,id LIMIT $6::int
    )
    SELECT c.id,d.id AS document_id,CASE WHEN d.visibility='platform_public' THEN '【平台公共教学示例】'||d.name ELSE d.name END AS document_name,
      d.visibility AS scope,fused.vector_match AS "vectorMatch",fused.keyword_match AS "keywordMatch",c.page,c.content,c.start_offset AS "startOffset",c.end_offset AS "endOffset",(${distance})::float8 AS distance
    FROM fused JOIN knowledge_chunks c ON c.id=fused.id JOIN knowledge_documents d ON d.id=c.document_id
    ORDER BY fused.score DESC,c.id`,values);
  return result.rows;
}
