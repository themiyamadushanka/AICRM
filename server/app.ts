import { bridge, config } from './whatsapp.js'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { store, query, check, env, local, get, add, audit, now, transaction } from './db.js'
import { hash, login, session, provision, password, supa } from './auth/index.js'
import { save, upload } from './catalog.js'
import { changeStatus, inventory } from './ai/tools/index.js'
import { converse } from './ai/graph/index.js'
import { indexDocument, clearIndex, pdf } from './ai/retrieval/index.js'
import { connection, hook, bytes, Telegram } from './integrations/telegram/index.js'
const app = new Hono<{ Variables: { user: any } }>()
export default app
const str = z.string().trim().max(1500),
  money = z.coerce.number().int().min(0).max(1e11)
const ai = z.object({
  name: str,
  greeting: str,
  language: str,
  tone: str,
  instructions: str,
  strategy: str,
  preferences: str,
  unavailable: str,
  escalation: str,
  fallback: str,
  enabled: z.boolean(),
})
const business = z.object({
  name: str.min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  info: str,
  fee: money,
  freeAbove: money,
  pickup: z.boolean(),
})
const pricing = z.object({
  input: z.coerce.number().nonnegative(),
  cached: z.coerce.number().nonnegative(),
  output: z.coerce.number().nonnegative(),
  exchange: z.coerce.number().positive(),
  enabled: z.boolean(),
})
app.onError((e: any, c) => {
  const invalid = e instanceof z.ZodError
  return c.json(
    {
      error: invalid
        ? e.issues[0].path.join('.') + ' ' + e.issues[0].message
        : e.code === '23505'
          ? 'Already in use'
          : e.status
            ? e.message
            : 'Unable to complete request',
    },
    invalid || e.code === '23505' ? 400 : e.status || 500,
  )
})
app.use('*', secureHeaders(), bodyLimit({ maxSize: 4350000 }))
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  if (c.req.path.startsWith('/api/hook/')) return next()
  if (c.req.method !== 'GET')
    check(
      c.req.header('x-relay') === '1' &&
        c.req.header('content-type')?.startsWith('application/json'),
      'Request rejected',
      403,
    )
  const token = getCookie(c, 'relay') || ''
  const auth = c.req.path === '/api/login'
  const key = hash(
    (auth ? 'login' : token.slice(0, 64)) + (c.req.header('x-vercel-forwarded-for') || 'local'),
  )
  if (c.req.method === 'POST') {
    const [r] = await query(
      "insert into limits values($1,1,now()+interval '1 minute') on conflict(id) do update set n=case when limits.expires<now() then 1 else limits.n+1 end,expires=case when limits.expires<now() then excluded.expires else limits.expires end returning n",
      [key],
    )
    check(r.n <= (auth ? 15 : 100), 'Try again in a minute', 429)
  }
  if (auth) return next()
  let user = await session(token)
  if (!user && local && env.DEMO === '1' && !token)
    user = (
      await query(
        "select p.id,p.username,p.reset,p.role,m.store_id from profiles p join store_members m on m.profile_id=p.id where username='demo'",
      )
    )[0]
  check(user, 'Please sign in', 401)
  c.set('user', user)
  if (!['/api/me', '/api/logout', '/api/password'].includes(c.req.path)) {
    check(!user.reset, 'Change password first', 403)
    check(
      user.role === (c.req.path.startsWith('/api/admin') ? 'admin' : 'seller'),
      'Access denied',
      403,
    )
  }
  await next()
})
const cookie = {
  path: '/',
  httpOnly: true,
  secure: !local,
  sameSite: 'Strict' as const,
  maxAge: 43200,
}
app.post('/api/login', async (c) => {
  const b = z
    .object({ username: str, password: z.string().max(100) })
    .parse(await c.req.json<any>())
  const token = await login(b.username, b.password)
  check(await session(token), 'Account suspended', 403)
  setCookie(c, 'relay', token, cookie)
  return c.json({ ok: true })
})
app.post('/api/logout', async (c) => {
  await query('delete from sessions where id=$1', [hash(getCookie(c, 'relay') || '')])
  setCookie(c, 'relay', 'out', cookie)
  return c.json({ ok: true })
})
app.get('/api/me', (c) => c.json({ ...c.get('user'), demo: env.DEMO === '1' && local }))
app.post('/api/password', async (c) => {
  const u = c.get('user')
  await password(u.id, (await c.req.json<any>()).password, false, u.id)
  setCookie(c, 'relay', 'out', cookie)
  return c.json({ ok: true })
})
app.post('/api/hook/wa/:key', async (c) =>
  c.json(await bridge(c.req.param('key'), c.req.header('x-worker-key') || '', await c.req.json())),
)
app.post('/api/whatsapp', async (c) => {
  const key = c.get('user').store_id,
    b = await c.req.json<any>()
  const token = b.rotate ? crypto.randomUUID() + crypto.randomUUID() : undefined
  await store(key, (s) => {
    const old = s.settings.wa || {}
    if (b.revoke === true) {
      check(old.digest, 'Set up the worker first')
      Object.assign(old, {
        resetId: crypto.randomUUID(),
        revoked: true,
        qr: null,
        pairUntil: 0,
        state: 'Logged out',
      })
      return
    }
    const next = config.parse(b)
    if (old.number && old.number !== next.number)
      check(token, 'Rotate worker key to change the linked number')
    s.settings.wa = {
      ...old,
      ...next,
      digest: token ? hash(token) : old.digest,
      ...(b.pair === true
        ? {
            resetId: crypto.randomUUID(),
            revoked: false,
            state: 'Waiting',
            pairUntil: Date.now() + 600000,
            qr: null,
          }
        : !next.enabled
          ? { pairUntil: 0, qr: null }
          : {}),
    }
  })
  return c.json({ key, token })
})
app.post('/api/hook/:link', async (c) => {
  await hook(
    c.req.param('link'),
    c.req.header('X-Telegram-Bot-Api-Secret-Token') || '',
    await c.req.json<any>(),
  )
  return c.json({ ok: true })
})
app.get('/api/admin', async (c) =>
  c.json({
    sellers: await query(
      'select s.id,s.name,s.status,s.balance,s.allocated,s.monthly,p.username,p.email,p.id as uid from stores s join store_members m on m.store_id=s.id join profiles p on p.id=m.profile_id order by s.created_at desc',
    ),
    logs: await query('select * from audit_logs order by created_at desc limit 250'),
    pricing: (await query('select data from model_pricing'))[0].data,
    usage: await query('select store_id,data from token_usage order by created_at desc limit 1000'),
    bots: await query("select store_id,data-'token'-'secret' as data from channel_connections"),
    jobs: await query(
      "select store_id,created_at,data->>'stage' as stage from background_jobs where data->>'stage'<>'done'",
    ),
    model: env.AZURE_OPENAI_DEPLOYMENT,
    embeddings: env.EMBEDDINGS || 'text',
    azure: !!env.AZURE_OPENAI_API_KEY,
    local,
  }),
)
app.post('/api/admin', async (c) => {
  const u = c.get('user'),
    b = await c.req.json<any>(),
    op = z.enum(['create', 'reset', 'allocate', 'status', 'pricing', 'remove']).parse(b.op)
  if (op === 'create') await provision(b, u.id)
  else if (op === 'pricing')
    await transaction(async (q) => {
      await q("update model_pricing set data=$1::text::jsonb where id='default'", [
        JSON.stringify(pricing.parse(b)),
      ])
      await audit(q, u.id, op)
    })
  else {
    const key = z.uuid().parse(b.id),
      [member] = await query('select profile_id from store_members where store_id=$1', [key])
    check(member)
    if (op === 'reset') await password(member.profile_id, b.password, true, u.id)
    if (op === 'allocate')
      await store(key, async (s, q) => {
        const amount = money.parse(b.amount)
        s.balance += amount
        s.allocated += amount
        s.monthly = money.parse(b.monthly)
        for (const t of [s.token_allocations, s.token_ledger])
          add(t, { amount, actor: u.id, reason: 'Allocation' })
        await audit(q, u.id, op, key)
      })
    if (op === 'status')
      await transaction(async (q) => {
        await q('update stores set status=$2 where id=$1', [
          key,
          z.enum(['Suspended', 'Active', 'Archived']).parse(b.status),
        ])
        await q('delete from sessions where profile_id=$1', [member.profile_id])
        await audit(q, u.id, op, key)
      })
    if (op === 'remove') {
      check(
        (await query("select id from stores where id=$1 and status='Archived'", [key])).length,
        'Archive first',
      )
      if (!local) {
        const bucket = supa().storage.from('relay-private'),
          files = await query('select id from files where store_id=$1', [key])
        if (files.length)
          check(!(await bucket.remove(files.map((f) => key + '/' + f.id + '.webp'))).error)
        check(!(await supa().auth.admin.deleteUser(member.profile_id)).error)
      }
      await transaction(async (q) => {
        await q('delete from stores where id=$1', [key])
        await q('delete from profiles where id=$1', [member.profile_id])
        await audit(q, u.id, op, key)
      })
    }
  }
  return c.json({ ok: true })
})
app.get('/api/store', async (c) =>
  c.json(
    await store(
      c.get('user').store_id,
      async (s, q) => {
        const {
          callback_actions,
          background_jobs,
          webhook_events,
          knowledge_chunks,
          channel_connections,
          checkout_sessions,
          ...safe
        } = s
        return {
          ...safe,
          settings: {
            ...s.settings,
            wa: s.settings.wa
              ? {
                  ...s.settings.wa,
                  configured: !!s.settings.wa.digest,
                  digest: undefined,
                  qr: s.settings.wa.pairUntil > Date.now() ? s.settings.wa.qr : null,
                }
              : undefined,
          },
          bot: channel_connections.map(({ token, secret, ...b }) => b)[0],
          pricing: (await q('select data from model_pricing'))[0].data,
        }
      },
      false,
    ),
  ),
)
app.get('/api/image/:id', async (c) =>
  c.body(new Uint8Array(await bytes(c.get('user').store_id, c.req.param('id'))), 200, {
    'Content-Type': 'image/webp',
  }),
)
app.post('/api/action', async (c) => {
  const u = c.get('user'),
    key = u.store_id,
    b = await c.req.json<any>(),
    op = z
      .enum([
        'upload',
        'products',
        'categories',
        'archive',
        'stock',
        'order',
        'customer',
        'business',
        'ai',
        'chat',
        'document',
        'delete',
        'bot',
        'reply',
        'thread',
        'resetPlay',
      ])
      .parse(b.op)
  if (op === 'upload') return c.json({ file: await upload(key, z.string().parse(b.data)) })
  if (op === 'chat')
    await converse(key, 'play', u.id, str.min(1).parse(b.text), str.parse(b.action || ''))
  else if (op === 'bot')
    await connection(
      key,
      z.enum(['connect', 'disconnect', 'test']).parse(b.mode),
      str.parse(b.token || ''),
    )
  else if (op === 'document') {
    const doc = z
      .object({
        id: z.uuid().optional(),
        title: str.min(1),
        type: str,
        text: z.string().max(32000),
      })
      .parse(b)
    if (b.pdf) doc.text = await pdf(b.pdf)
    await indexDocument(key, doc)
  } else if (op === 'reply') {
    const text = str.min(1).parse(b.text),
      { t, link, chat } = await store(key, (s) => {
        const t = get(s.conversations, b.id)
        t.paused = true
        return {
          t,
          link: get(s.channel_connections, t.channel),
          chat: get(s.customers, t.customer).external,
        }
      })
    await new Telegram(key, link).send(chat, { text, images: [], buttons: [] }, t.id, true)
    await store(key, (s) => {
      add(s.messages, { role: 'seller', thread: t.id, text })
      get(s.conversations, t.id).last = now()
    })
  } else
    await store(key, async (s, q) => {
      if (op === 'products' || op === 'categories') await save(s, q, op, b)
      if (op === 'archive')
        for (const k of z.array(z.uuid()).parse(b.ids))
          get(s[z.enum(['products', 'categories']).parse(b.type)], k).active = z
            .boolean()
            .parse(b.active)
      if (op === 'stock')
        inventory(
          s,
          get(s.product_variants, b.id),
          z.coerce.number().int().min(-1e7).max(1e7).parse(b.delta),
          str.min(1).parse(b.reason),
        )
      if (op === 'order') {
        changeStatus(
          s,
          b.id,
          z
            .enum(['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'])
            .parse(b.status),
        )
        const o = get(s.orders, b.id)
        o.paid = z.boolean().parse(b.paid)
        const p = s.payments.find((p) => p.order === o.id)
        if (p) p.status = o.paid ? 'Paid' : 'Unpaid'
      }
      if (op === 'customer')
        Object.assign(get(s.customers, b.id), z.object({ notes: str, tags: str }).parse(b))
      if (op === 'thread') {
        const t = get(s.conversations, b.id)
        t.unread = false
        if (typeof b.paused === 'boolean') {
          t.paused = b.paused
          t.revision = crypto.randomUUID()
        }
      }
      if (op === 'ai') s.ai_settings = [{ id: 'settings', ...ai.parse(b) }]
      if (op === 'business') {
        const data = business.parse(b)
        check(
          !s.products.length || data.currency === (s.settings.currency || 'LKR'),
          'Currency locked after adding products',
        )
        s.name = data.name
        s.settings = { ...data, wa: s.settings.wa }
      }
      if (op === 'delete') {
        get(s.knowledge_documents, b.id)
        await clearIndex(s, q, b.id)
        s.knowledge_documents = s.knowledge_documents.filter((d) => d.id !== b.id)
      }
      if (op === 'resetPlay') {
        const t = s.conversations.find((t) => t.channel === 'play')
        if (t) {
          s.messages = s.messages.filter((m) => m.thread !== t.id)
          t.recent = []
          t.results = []
          const cart = s.carts.find((c) => c.customer === t.customer)
          if (cart) {
            s.cart_items = s.cart_items.filter((i) => i.cart !== cart.id)
            s.checkout_sessions = s.checkout_sessions.filter((x) => x.cart !== cart.id)
          }
        }
      }
    })
  await audit(query, u.id, op, key)
  return c.json({ ok: true })
})
