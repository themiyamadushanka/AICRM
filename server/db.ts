import 'dotenv/config'
import { timed } from './perf.js'
import postgres from 'postgres'
import { readFileSync } from 'node:fs'
import { tables } from './tables.js'
export const env = process.env,
  local = !env.DATABASE_URL
export type Query = (sql: string, params?: any[]) => Promise<any[]>
export type Store = {
  id: string
  name: string
  status: string
  balance: number
  allocated: number
  monthly: number
  settings: any
} & Record<(typeof tables)[number], any[]>
export const id = () => crypto.randomUUID(),
  now = () => new Date().toISOString()
export function check(value: unknown, message = 'Invalid request', status = 400): asserts value {
  if (!value) throw Object.assign(new Error(message), { status })
}
export function get(rows: any[], key: string) {
  const row = rows.find((r) => r.id === key)
  check(row, 'Record not found', 404)
  return row
}
export function add(rows: any[], data: any) {
  const row = { id: id(), date: now(), ...data }
  rows.push(row)
  return row
}
async function connect() {
  if (!local) {
    const db = postgres(env.DATABASE_URL!, {
      prepare: false,
      max: 3,
      idle_timeout: 10,
      ssl: 'require',
    })
    return (fn: any) =>
      db.begin(async (tx) => {
        // Supabase installs pgvector in extensions. Pooler sessions may change per transaction.
        await tx.unsafe('SET LOCAL search_path TO public, extensions')
        return fn((sql, p = []) => tx.unsafe(sql, p))
      })
  }
  check(!env.VERCEL && (env.LOCAL_DEV === '1' || env.VITEST), 'Database required')
  const { PGlite } = await import('@electric-sql/pglite'),
    { vector } = await import('@electric-sql/pglite-pgvector')
  const db = new PGlite(env.VITEST ? 'memory://' : env.DATA_PATH || '.data', {
    extensions: { vector },
  })
  if (!(await db.query("select to_regclass('public.stores') as t")).rows[0]?.['t'])
    await db.exec(readFileSync('supabase/migrations/001.sql', 'utf8'))
  return (fn: any) =>
    db.transaction((tx) => fn(async (sql, p = []) => (await tx.query(sql, p)).rows))
}
let pool: ReturnType<typeof connect>
export async function transaction<T = any>(fn: (q: Query) => Promise<T>): Promise<T> {
  return timed('db', async () =>
    (await (pool ??= connect()))((q: Query) => fn((s, p) => timed('sql', () => q(s, p)))),
  ) as Promise<T>
}
export const query: Query = (s, p) => transaction((q) => q(s, p))
// Serialize modifications for a small store. Only write rows changed by the operation.
export function store<T = any>(
  key: string,
  fn: (s: Store, q: Query) => Promise<T> | T,
  write = true,
  chat?: { event: string; history?: string },
): Promise<T> {
  return transaction(async (q) => {
    const [s] = await q('select * from stores where id=$1' + (write ? ' for update' : ''), [key])
    check(s?.status === 'Active', 'Store unavailable', 403)
    for (const k of ['balance', 'allocated', 'monthly']) s[k] = Number(s[k])
    const old = new Map<string, string>()
    for (const t of tables) s[t] = []
    // Chat writes append to these logs. Load only this job and the public context
    // needed by the model. Rows outside this snapshot never enter the delete set.
    const rows = chat
      ? await q(
          `select kind,id,data from records where store_id=$1
      and kind not in ('embeddings','messages','inventory_transactions','webhook_events','token_ledger','knowledge_documents','token_allocations')
      and (kind <> 'background_jobs' or id=$2)
      union all
      (select 'messages',id,data from messages where store_id=$1 and thread_id=$3
        and coalesce(data->>'private','false')='false' and data->>'role'<>'seller'
        order by data->>'date' desc,id desc limit 4)`,
          [key, chat.event, chat.history ?? null],
        )
      : await q(
          "select kind,id,data from records where store_id=$1 and kind <> 'embeddings' order by data->>'date',id",
          [key],
        )
    if (chat)
      rows.sort(
        (a, b) =>
          String(a.data.date).localeCompare(String(b.data.date)) || a.id.localeCompare(b.id),
      )
    const values = () => [
      key,
      s.name,
      JSON.stringify(s.settings),
      s.balance,
      s.allocated,
      s.monthly,
    ]
    const previous = values()
    for (const { kind, id, data } of rows) {
      s[kind].push(data)
      old.set(kind + ':' + id, JSON.stringify(data))
    }
    const result = await fn(s, q)
    if (write) {
      if (values().some((v, i) => v !== previous[i]))
        await q(
          'update stores set name=$2,settings=$3::text::jsonb,balance=$4,allocated=$5,monthly=$6 where id=$1',
          values(),
        )
      for (const t of tables)
        for (const row of s[t]) {
          const k = t + ':' + row.id,
            data = JSON.stringify(row)
          if (data !== old.get(k))
            await q(
              'insert into ' +
                t +
                '(store_id,id,data) values($1,$2,$3::text::jsonb) on conflict(store_id,id) do update set data=excluded.data',
              [key, row.id, data],
            )
          old.delete(k)
        }
      for (const k of old.keys()) {
        const [t, ...rest] = k.split(':')
        check(tables.includes(t as any))
        await q('delete from ' + t + ' where store_id=$1 and id=$2', [key, rest.join(':')])
      }
    }
    return result
  })
}
export const audit = (q: Query, actor: string, action: string, key?: string) =>
  q('insert into audit_logs(actor,action,store_id) values($1,$2,$3)', [actor, action, key ?? null])
