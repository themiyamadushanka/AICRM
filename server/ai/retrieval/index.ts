import { readFileSync } from 'node:fs'
import { env, query, add, id, store, check, get } from '../../db.js'
async function model() {
  const ort = await import('onnxruntime-node'),
    { Tokenizer } = await import('@huggingface/tokenizers')
  const file = (n: string) => readFileSync('.model/' + n)
  const tok = new Tokenizer(
    JSON.parse(file('tokenizer.json').toString()),
    JSON.parse(file('tokenizer_config.json').toString()),
  )
  const session = await ort.InferenceSession.create(file('model_quantized.onnx'), {
    intraOpNumThreads: 1,
  })
  return async (text: string) => {
    const tokens = tok.encode(text).ids.slice(0, 256)
    const tensor = (values: number[]) =>
      new ort.Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, tokens.length])
    const result = await session.run({
      input_ids: tensor(tokens),
      attention_mask: tensor(tokens.map(() => 1)),
      token_type_ids: tensor(tokens.map(() => 0)),
    })
    const vector = Array(384).fill(0)
    ;(result.last_hidden_state.data as Float32Array).forEach((n, i) => (vector[i % 384] += n))
    const norm = Math.hypot(...vector)
    return vector.map((n) => n / norm)
  }
}
let encoder: ReturnType<typeof model>
export async function embed(text: string) {
  if (env.EMBEDDINGS !== 'local') return null
  try {
    return await (
      await (encoder ??= model())
    )(text)
  } catch {
    return null
  }
}
export async function pdf(data: string) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = getDocument({
    data: new Uint8Array(Buffer.from(data, 'base64')),
    isEvalSupported: false,
  } as any)
  const doc = await loading.promise
  try {
    check(doc.numPages <= 40, 'Maximum 40 pages')
    let text = ''
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      text += (await page.getTextContent()).items.map((x: any) => x.str).join(' ') + '\n'
    }
    return text
  } finally {
    await loading.destroy()
  }
}
export async function indexDocument(key: string, doc: any) {
  check(
    doc.text.trim() && doc.text.length <= 32000,
    'Include up to 32,000 characters of searchable text',
  )
  const parts: any[] = []
  for (let i = 0; i < doc.text.length; i += 750) {
    const search = doc.title + ' · ' + doc.text.slice(i, i + 850)
    parts.push({ search, vector: await embed(search) })
  }
  await store(key, async (s, q) => {
    if (doc.id) get(s.knowledge_documents, doc.id)
    const record = doc.id ? get(s.knowledge_documents, doc.id) : add(s.knowledge_documents, {})
    Object.assign(record, doc, {
      id: record.id || id(),
      status: parts.every((p) => p.vector) ? 'Indexed' : 'Text only',
    })
    await clearIndex(s, q, record.id)
    for (const { search, vector } of parts) {
      const chunk = add(s.knowledge_chunks, { document: record.id, search })
      if (vector) add(s.embeddings, { chunk: chunk.id, vector })
    }
  })
}
export async function clearIndex(s, q, key) {
  await q(
    'delete from embeddings where store_id=$1 and chunk_id in (select id from knowledge_chunks where store_id=$1 and document_id=$2)',
    [s.id, key],
  )
  s.knowledge_chunks = s.knowledge_chunks.filter((x) => x.document !== key)
}
export async function retrieve(key: string, text: string, vector?: number[] | null) {
  const v = vector === undefined ? await embed(text) : vector
  return query(
    `with ranked as (select c.data->>'search' as passage,
 ts_rank(to_tsvector('simple',c.data->>'search'),to_tsquery('simple',$2)) as lexical,
 coalesce(1-(e.embedding <=> $3::vector),0) as semantic
 from knowledge_chunks c left join embeddings e on e.store_id=c.store_id and e.chunk_id=c.id where c.store_id=$1)
 select passage from ranked where lexical>0 or semantic>0.34 order by lexical*4+semantic desc limit 3`,
    [
      key,
      text
        .toLowerCase()
        .match(/[\p{L}\p{N}]{3,}/gu)
        ?.slice(0, 16)
        .join(' | ') || 'emptyquery',
      v ? JSON.stringify(v) : null,
    ],
  )
}
