import { it, beforeAll, expect, vi } from 'vitest'
import app from '../server/app.js'
import { provision } from '../server/auth/index.js'
import { query, store, env, add, get, id } from '../server/db.js'
import { converse } from '../server/ai/graph/index.js'
import { retrieve, embed } from '../server/ai/retrieval/index.js'
import { hook } from '../server/integrations/telegram/index.js'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
let cookie = '',
  a = '',
  b = '',
  admin = '',
  key = '',
  link = '',
  secret = '',
  uid = 0
const password = 'long-Example1234'
const call = async (path, body?: any, auth = cookie) =>
  app.request('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie: auth, 'content-type': 'application/json', 'x-relay': '1' },
    body: body ? JSON.stringify(body) : undefined,
  })
async function ok(path, body?: any) {
  const r = await call(path, body)
  const data: any = await r.json()
  expect(r.status, JSON.stringify(data.error)).toBe(200)
  return data
}
async function login(username, pass = password) {
  const r = await call('login', { username, password: pass })
  expect(r.status).toBe(200)
  cookie = r.headers.get('set-cookie')!.split(';')[0]
  return cookie
}
const action = (op, extra = {}) => ok('action', { op, ...extra })
const outbound: any[] = []
const modelRequests: any[] = []
let fail = false
const calls: { method: string; data: any; id: number }[] = []
let telegramId = 100
let rejectOnce = ''
const lastView = () =>
  calls.findLast(
    (c) =>
      (c.method === 'editMessageReplyMarkup' && c.data.reply_markup.inline_keyboard.length > 0) ||
      (c.method.startsWith('send') && c.method !== 'sendChatAction') ||
      c.method === 'editMessageText' ||
      c.method === 'editMessageCaption',
  )!

beforeAll(async () => {
  Object.assign(env, {
    DEMO: '0',
    APP_SECRET: 'x'.repeat(36),
    PUBLIC_URL: 'https://example.test',
    AZURE_OPENAI_API_KEY: 'mock-key',
    AZURE_OPENAI_BASE_URL: 'https://model.test/v1',
    AZURE_OPENAI_DEPLOYMENT: 'test',
    EMBEDDINGS: 'off',
  })
  vi.stubGlobal('fetch', async (url, init) => {
    if (String(url).includes('model.test')) {
      modelRequests.push(JSON.parse(init.body))
      if (fail) return new Response('{}', { status: 429 })
      return Response.json({
        id: 'mock',
        output: [
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ intent: 'search', query: 'shirt', source: -1, answer: '' }),
              },
            ],
          },
        ],
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          total_tokens: 150,
          input_tokens_details: { cached_tokens: 10 },
          output_tokens_details: { reasoning_tokens: 20 },
        },
      })
    }
    const data = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    if (String(url).endsWith('setWebhook')) secret = data.secret_token
    outbound.push(data)
    const method = String(url).split('/').at(-1)!
    const payload =
      data instanceof FormData
        ? {
            caption: data.get('caption'),
            reply_markup: JSON.parse(String(data.get('reply_markup') || 'null')),
          }
        : data
    const id = payload.message_id ?? ++telegramId
    const prior =
      method === 'editMessageReplyMarkup' ? calls.findLast((c) => c.id === id)?.data : undefined
    calls.push({ method, data: prior ? { ...prior, ...payload } : payload, id })
    if (rejectOnce === method) {
      rejectOnce = ''
      return Response.json({ ok: false }, { status: 503 })
    }
    if (method === 'sendPhoto' || method === 'sendMessage')
      return Response.json({ ok: true, result: { message_id: id } })
    return Response.json({
      ok: true,
      result: String(url).endsWith('getMe') ? { username: 'relay_bot', id: 42 } : true,
    })
  })
  await provision(
    { username: 'owner', name: 'Test', email: 'owner@example.test', password, tokens: 0 },
    'test',
    true,
    false,
  )
  admin = await login('owner')
  for (const username of ['seller_a', 'seller_b'])
    await ok('admin', {
      op: 'create',
      username,
      name: username,
      email: username + '@example.test',
      password,
      tokens: 100000,
    })
  for (const username of ['seller_b', 'seller_a']) {
    await login(username)
    expect((await call('store')).status).toBe(403)
    await ok('password', { password: password + 'new' })
    await login(username, password + 'new')
    if (username === 'seller_a') a = cookie
    else b = cookie
  }
  key = (await ok('me')).store_id
}, 60000)
const send = async (text, update_id = ++uid, cb = '') => {
  const m = {
    message_id: cb ? lastView().id : 10,
    text: cb ? lastView().data.text : text,
    chat: { id: 7, type: 'private' },
    from: { id: 7, first_name: 'Ana' },
  }
  await hook(link, secret, {
    update_id,
    ...(cb ? { callback_query: { id: 'c', message: m, from: m.from, data: cb } } : { message: m }),
  })
  return (await ok('store')).messages.sort((a, b) => a.date.localeCompare(b.date)).at(-1)
}
it('sets up storefront with actual image uploads and a private knowledge index', async () => {
  await action('categories', { name: 'T-shirts' })
  const category = (await ok('store')).categories[0].id
  const variants: any[] = []
  for (const colour of ['Red', 'Black']) {
    const data = (
      await sharp({ create: { width: 20, height: 20, channels: 3, background: colour } })
        .png()
        .toBuffer()
    ).toString('base64')
    const { file } = await action('upload', { data })
    variants.push({ colour, sku: colour, price: 250000, size: 'L', stock: 2, images: [{ file }] })
  }
  await action('products', { name: 'Oversized T-shirt', category, variants })
  await action('ai', {
    name: 'Luna',
    language: 'English',
    enabled: true,
    greeting: 'Hi Ana!',
    tone: 'Warm',
    instructions: 'Ask about the occasion before suggesting a gift.',
    strategy: '',
    preferences: '',
    unavailable: '',
    escalation: '',
    fallback: '',
  })
  await action('business', {
    name: 'Alpha',
    currency: 'LKR',
    info: '',
    fee: 20000,
    freeAbove: 0,
    pickup: false,
  })
  await action('document', {
    title: 'Returns',
    type: 'FAQ',
    text: 'Returns accepted within seven days.',
  })
  expect((await retrieve(key, 'returns'))[0].passage).toContain('seven')
  await action('bot', { mode: 'connect', token: '123:' + 'a'.repeat(35) })
  link = (await ok('store')).bot.id
  expect((await ok('store')).bot.token).toBeUndefined()
})
it('routes Telegram messages, switches images, compares, checks out and rejects replay', async () => {
  const hello = await send('hi')
  expect(hello.text).toBe('Hi Ana!')
  expect(hello.buttons).toEqual([])
  expect((await send('menu')).buttons.some((b) => b.title === 'Order status')).toBe(true)
  expect(outbound.filter((x) => x.action === 'typing')).toHaveLength(0)
  const red = await send('Show me red T-shirts'),
    black = await send('Show me the black version')
  expect(outbound.filter((x) => x.action === 'typing')).toHaveLength(2)
  const timings = await store(key, (s) => s.background_jobs.map((j) => j.perf), false)
  expect(timings.map((t) => t.azureCalls.length)).toEqual([0, 0, 1, 1])
  expect(timings[2].reasoning).toBe(20)
  expect(timings[2].productSearch).toBeUndefined()
  const request = modelRequests.at(-1)
  const input = JSON.parse(request.input.slice(request.input.indexOf('{')))
  expect(input.style.instructions).toContain('Ask about the occasion')
  expect(request.instructions).toContain('seller guidance')
  expect(input.catalog[0].unitPrice).toBe(2500)
  expect(red.text).toContain('Red')
  expect(red.buttons).toEqual([])
  expect(black.text).toContain('Black')
  expect(red.images[0]).toBeTruthy()
  expect(black.images[0]).not.toBe(red.images[0])
  expect(outbound.filter((x) => x instanceof FormData)).toHaveLength(2)
  await send('Compare both')
  expect((await send('Add both in size L')).text).toContain('5,000')
  expect((await send('Remove the red T-shirt')).text).toContain('2,500')
  expect((await send('checkout')).text).toContain('name')
  await send('Ana Silva')
  await send('0771234567')
  await send('123 Main Road')
  const summary = await send('Cash on delivery')
  expect(summary.text).toContain('2,700')
  const callback = lastView().data.reply_markup.inline_keyboard[0][0].callback_data
  expect((await ok('store')).orders).toHaveLength(0)
  expect((await send('', ++uid, callback)).text).toContain('RL-')
  expect(lastView().method).toBe('editMessageText')
  expect(lastView().data.text).toContain('RL-')
  expect(lastView().data.text).not.toContain('Confirm this order?')
  expect(
    lastView()
      .data.reply_markup.inline_keyboard.flat()
      .map((b) => b.text),
  ).toEqual(['Track order'])
  await send('', uid, callback)
  await send('', ++uid, callback)
  const s = await ok('store')
  expect(s.orders).toHaveLength(1)
  expect(s.product_variants.find((v) => v.colour === 'Black').stock).toBe(1)
  const orderStatus = await send('Where is my order?')
  expect(orderStatus.text).toContain(s.orders[0].ref)
  expect(orderStatus.text).toContain('Oversized T-shirt')
  expect(orderStatus.text).toContain('Total: LKR 2,700')
  expect(orderStatus.text).toContain('Payment: Unpaid')
  expect(orderStatus.text).toContain('Status: Pending')
  expect(s.balance).toBe(99700)
  expect(s.token_usage[0].reasoning).toBe(20)
  expect(s.token_ledger.length).toBe(5)
}, 30000)
it('recognizes catalogue typos and opens a typed category without model calls', async () => {
  const callsBefore = modelRequests.length
  for (const text of [
    'Show me catogaties',
    'Products catogary',
    'catalogue',
    'Please show me your catalog',
    '/categories',
  ]) {
    const menu = await send(text)
    expect(menu.view, text).toBe('menu')
    expect(menu.buttons.some((b) => b.title === 'T-shirts' && b.action.startsWith('cat:'))).toBe(
      true,
    )
  }
  expect((await send('show all products')).view).toBe('product')
  expect((await send('T-shirts')).text).toContain('Oversized T-shirt')
  expect(modelRequests).toHaveLength(callsBefore)
})
it('isolates store records, media, operations and roles', async () => {
  const s = await ok('store')
  cookie = b
  const other = await ok('store')
  for (const k of [
    'products',
    'product_images',
    'customers',
    'conversations',
    'orders',
    'ai_settings',
    'knowledge_documents',
  ])
    expect(other[k]).toHaveLength(0)
  expect((await call('image/' + s.product_images[0].file)).status).toBe(404)
  expect(
    (await call('action', { op: 'stock', id: s.product_variants[0].id, delta: 1, reason: 'test' }))
      .status,
  ).toBe(404)
  expect((await call('admin')).status).toBe(403)
  expect(await retrieve(other.id, 'returns')).toEqual([])
  cookie = a
})
it('prevents overselling, stale actions and automated replies during takeover', async () => {
  expect((await send('Give me two black T-shirts')).text).toContain('enough')
  const callback = lastView().data.reply_markup.inline_keyboard[0][0].callback_data
  await store(key, (s) => {
    get(s.callback_actions, callback).expires = 0
  })
  const before = (await ok('store')).messages.length
  await send('', ++uid, callback)
  expect((await ok('store')).messages).toHaveLength(before)
  const t = (await ok('store')).conversations[0]
  await action('thread', { id: t.id, paused: true })
  expect((await send('hi')).role).toBe('customer')
  await action('thread', { id: t.id, paused: false })
  await expect(hook(link, 'wrong', {})).rejects.toThrow()
})
it('protects inventory in playground and restores reserved quota on model failure', async () => {
  const before = await ok('store')
  fail = true
  for (const text of [
    'red shirt',
    'add this one',
    'checkout',
    'Ana, 0771234567, 123 Main Road',
    'cash on delivery',
    'confirm order',
  ])
    await action('chat', { text })
  const s = await ok('store')
  expect(s.orders.length).toBe(before.orders.length)
  expect(s.balance).toBe(before.balance)
  expect(s.token_usage.some((x) => x.status === 'Failed')).toBe(true)
  expect(s.messages.some((x) => x.text.includes('Playground checkout complete'))).toBe(true)
  await store(key, (s) => {
    s.balance = 0
  })
  await action('chat', { text: 'red shirts' })
  expect((await ok('store')).token_usage.length).toBe(s.token_usage.length)
})
it.skipIf(!process.env.TEST_MODEL)(
  'indexes and finds related text with local MiniLM when installed',
  async () => {
    if (!process.env.TEST_MODEL) return
    env.EMBEDDINGS = 'local'
    expect((await embed('shirts'))?.length).toBe(384)
    await action('document', {
      title: 'Shipping',
      type: 'FAQ',
      text: 'Delivery takes two business days.',
    })
    expect((await retrieve(key, 'how soon will my package arrive')).length).toBeGreaterThan(0)
  },
  20000,
)
it.skipIf(!process.env.TEST_MODEL)('uses semantic product search and reindexes edits', async () => {
  if (!process.env.TEST_MODEL) return
  env.EMBEDDINGS = 'local'
  await action('products', {
    name: 'Waterproof mountain hiking boots',
    description: 'Outdoor footwear for trekking',
    variants: [{ sku: 'HIKE', price: 300000, stock: 2 }],
  })
  expect(
    (await query("select id from embeddings where store_id=$1 and data ? 'product'", [key])).length,
  ).toBe(1)
  await action('chat', { text: 'outdoor footwear' })
  expect((await ok('store')).messages.some((m) => m.text.includes('Waterproof mountain'))).toBe(
    true,
  )
})
it('rejects ambiguous removal and invalidates an earlier checkout after a price change', async () => {
  await send('clear cart')
  await send('red t-shirt')
  await send('add this one')
  const msg = await send('remove the t-shirt')
  expect(msg.text).toContain('Which item')
  const oldSummary = await send('checkout')
  expect(oldSummary.private).toBe(true)
  expect(oldSummary.text).toContain('Address: 123 Main Road')
  expect(oldSummary.text).toContain('Payment: Cash on delivery')
  const click = async (title: string) => {
    const b = lastView()
      .data.reply_markup.inline_keyboard.flat()
      .find((b) => b.text === title)
    expect(b, title).toBeTruthy()
    return send('', ++uid, b.callback_data)
  }
  const stale = lastView().data.reply_markup.inline_keyboard[0][0].callback_data
  const callsBefore = modelRequests.length
  expect((await click('Change address')).text).toContain('new delivery address')
  await send('', ++uid, stale)
  expect(calls.at(-1)?.method).toBe('answerCallbackQuery')
  const changed = await send('42 Park Street, Unit 12345678')
  expect(changed.text).toContain('42 Park Street, Unit 12345678')
  expect(changed.text).toContain('0771234567')
  expect(changed.text).toContain('Payment: Cash on delivery')
  await click('Change payment method')
  expect((await send('another option')).text).toContain('Which payment')
  const revised = await click('Manual payment')
  expect(revised.text).toContain('Payment: Manual payment')
  expect(revised.text).toContain('42 Park Street')
  expect(revised.text).toContain('Ana Silva')
  expect(revised.buttons[0].action).not.toBe(oldSummary.buttons[0].action)
  await send('change my address')
  const kept = await click('Back to review')
  expect(kept.text).toContain('42 Park Street')
  expect(kept.text).toContain('Payment: Manual payment')
  expect((await ok('store')).orders[0].address).toBe('123 Main Road')
  expect(modelRequests).toHaveLength(callsBefore)
  const t = (await ok('store')).conversations.find((t) => t.channel === link)
  const checkout = await store(
    key,
    (s) =>
      s.checkout_sessions.find((c) => c.cart === s.carts.find((x) => x.customer === t.customer).id),
    false,
  )
  expect(checkout.confirmation).toBeTruthy()
  await store(key, (s) => {
    s.product_variants.find((v) => v.colour === 'Red').price += 500
  })
  expect((await send('confirm order')).text).toContain('price changed')
  expect((await ok('store')).orders).toHaveLength(1)
})
it('restocks a cancelled order exactly once', async () => {
  const [o] = (await ok('store')).orders
  await action('order', { id: o.id, status: 'Cancelled', paid: false })
  await action('order', { id: o.id, status: 'Cancelled', paid: false })
  expect((await ok('store')).product_variants.find((v) => v.colour === 'Black').stock).toBe(2)
})
it('edits menus, photo captions, cart, checkout, retries and pagination without model calls', async () => {
  const from = { id: 88 },
    chat = { ...from, type: 'private' }
  const message = (text: string) =>
    hook(link, secret, { update_id: ++uid, message: { text, from, chat } })
  const button = (name: string, source = lastView()) => {
    const b = source.data.reply_markup.inline_keyboard.flat().find((x) => x.text === name)
    expect(b, name).toBeTruthy()
    return {
      update_id: ++uid,
      callback_query: {
        id: String(uid),
        from,
        data: b.callback_data,
        message: {
          chat,
          message_id: source.id,
          text: source.data.text,
          caption: source.data.caption,
        },
      },
    }
  }
  const tap = async (name: string) => {
    const start = calls.length
    await hook(link, secret, button(name))
    const methods = calls.slice(start).map((c) => c.method)
    expect(methods.shift()).toBe('answerCallbackQuery')
    return methods
  }
  const usage = (await ok('store')).token_usage.length
  await message('menu')
  const previous = lastView()
  expect(await tap('View cart')).toEqual(['editMessageText', 'sendMessage'])
  expect(calls.at(-2)?.id).toBe(previous.id)
  expect(calls.at(-2)?.data.text).toContain('View cart selected')
  expect(calls.at(-2)?.data.reply_markup.inline_keyboard).toEqual([])
  await tap('Continue shopping')
  await tap('T-shirts')
  const card = calls.findLast((c) => c.method === 'sendPhoto' && c.data.caption.includes('Red'))!
  const add = button('Add to cart', card)
  const start = calls.length
  await hook(link, secret, add)
  expect(calls.slice(start).map((c) => c.method)).toEqual([
    'answerCallbackQuery',
    'editMessageCaption',
    'sendMessage',
    'editMessageReplyMarkup',
  ])
  expect(calls[start + 1].data.caption).toContain(card.data.caption)
  expect(calls[start + 1].data.caption).toContain('Added to your cart')
  const cart = lastView()
  expect(cart.data.reply_markup.inline_keyboard[0].map((b) => b.text)).toEqual([
    '− 1',
    '+ 1',
    'Remove 1',
  ])
  const obsolete = button('Remove 1')
  expect(await tap('+ 1')).toEqual(['editMessageText'])
  expect(lastView().id).toBe(cart.id)
  expect(lastView().data.text).toContain('× 2')
  await hook(link, secret, obsolete)
  expect(calls.at(-1)?.method).toBe('answerCallbackQuery')
  expect(await tap('+ 1')).toEqual(['editMessageText'])
  expect(lastView().data.text).toContain('enough stock')
  expect(lastView().data.text).not.toContain('✓')
  expect(await tap('− 1')).toEqual(['editMessageText'])
  expect(lastView().data.text).toContain('× 1')
  const checkout = button('Checkout')
  rejectOnce = 'sendMessage'
  await expect(hook(link, secret, checkout)).rejects.toThrow()
  const resume = calls.length
  await hook(link, secret, checkout)
  expect(calls.slice(resume).map((c) => c.method)).toEqual(['answerCallbackQuery', 'sendMessage'])
  expect(lastView().data.text).toContain('name')
  expect(await tap('Cancel checkout')).toEqual(['editMessageText'])
  expect(lastView().data.text).toContain('Checkout cancelled')
  expect(lastView().data.reply_markup.inline_keyboard).toEqual([])
  await message('/cart')
  expect(await tap('Remove 1')).toEqual(['editMessageText'])
  expect(lastView().data.text).toContain('empty')
  await action('products', {
    name: 'Travel bag',
    variants: ['Green', 'Gold'].map((colour) => ({
      colour,
      sku: 'bag-' + colour,
      price: 250000,
      stock: 3,
    })),
  })
  await message('New arrivals')
  const list = lastView()
  expect(await tap('Next')).toEqual(['editMessageText'])
  expect(lastView().id).toBe(list.id)
  expect(await tap('Previous')).toEqual(['editMessageText'])
  expect(lastView().data.text).toBe(list.data.text)
  expect((await ok('store')).token_usage).toHaveLength(usage)
}, 30000)
it('scopes WhatsApp choices, blocks unapproved numbers and ignores replays', async () => {
  const bot = '+12025550100',
    from = '+12025550101'
  const cfg = {
    number: bot,
    allowed: [from],
    blocked: [],
    min: 1,
    max: 3,
    enabled: true,
    buttons: true,
  }
  const { token } = await ok('whatsapp', { ...cfg, rotate: true, pair: true })
  const { bridge } = await import('../server/whatsapp.js')
  const { pairUntil, resetId } = await store(key, (s) => s.settings.wa, false)
  expect(pairUntil - Date.now()).toBeGreaterThan(9 * 60 * 1000)
  expect(pairUntil - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000)
  const qr = 'data:image/png;base64,AA=='
  await bridge(key, token, { op: 'status', resetId, state: 'Scan QR', qr })
  expect((await store(key, (s) => s.settings.wa, false)).qr).toBe(qr)
  await store(key, (s) => {
    s.settings.wa.state = 'Connected'
    s.settings.wa.seen = Date.now()
    s.settings.wa.qr = qr
  })
  await bridge(key, token, { op: 'status', resetId, state: 'Connected' })
  const connected = await store(key, (s) => s.settings.wa, false)
  expect(connected.state).toBe('Connected')
  expect(connected.qr).toBeNull()
  await action('products', {
    name: 'WhatsApp menu test',
    variants: Array.from({ length: 4 }, (_, i) => ({
      colour: 'Shade ' + (i + 1),
      sku: 'wa-' + (i + 1),
      price: 125000,
      stock: 3,
    })),
  })
  const input = { resetId, bot, from, text: 'menu', id: 'first' }
  const authWarnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(bridge(key, 'wrong', input)).rejects.toThrow()
  await expect(
    bridge('00000000-0000-4000-8000-000000000000', 'wrong', { op: 'status' }),
  ).rejects.toThrow()
  expect(authWarnings.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
    { event: 'whatsapp.auth.rejected', reason: 'worker_key_mismatch' },
    { event: 'whatsapp.auth.rejected', reason: 'store_not_found' },
  ])
  authWarnings.mockRestore()
  await expect(bridge(key, token, { ...input, from: '+12025550102' })).rejects.toThrow()
  const [menu] = (await bridge(key, token, input)).replies!
  expect(menu.buttons.length).toBeGreaterThan(1)
  expect(menu.buttons.some((b) => b.text === 'Order status')).toBe(true)
  expect((await bridge(key, token, input)).replies).toHaveLength(0)
  const choice = menu.buttons.find((b) => b.text === 'View cart')!.id
  expect(
    (await bridge(key, token, { resetId, bot, from, id: 'second', choice })).replies![0].text,
  ).toContain('empty')
  await bridge(key, token, { resetId, bot, from, text: 'menu', id: 'third' })
  expect(
    (await bridge(key, token, { resetId, bot, from, text: 'show me my cart', id: 'fourth' }))
      .replies![0].text,
  ).toContain('empty')
  const firstPage = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'New arrivals',
    id: 'fifth',
  })
  expect(firstPage.replies![0].text).toContain('Products · 1 /')
  expect(
    (
      await bridge(key, token, {
        resetId,
        bot,
        from,
        text: 'Show me more',
        id: 'sixth',
      })
    ).replies![0].text,
  ).toContain('Products · 2 /')
  const secondPage = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'Previous',
    id: 'seventh',
  })
  expect(secondPage.replies![0].text).toContain('Products · 1 /')
  const productChoice = secondPage.replies![0].buttons.find((b) => b.text.startsWith('1. '))!
  const product = await bridge(key, token, {
    resetId,
    bot,
    from,
    choice: productChoice.id,
    id: 'eighth',
  })
  expect(product.replies![0].text).toContain('WhatsApp menu test')
  const addButton = product.replies![0].buttons.find((b) => b.text === 'Add to cart')!
  const added = await bridge(key, token, {
    resetId,
    bot,
    from,
    choice: addButton.id,
    id: 'ninth',
  })
  expect(added.replies![0].text).toContain('WhatsApp menu test')
  expect(added.replies![0].text).toContain('× 1')
  const checkout = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'Checkout',
    id: 'tenth',
  })
  expect(checkout.replies![0].text).toContain('name')
  await bridge(key, token, { resetId, bot, from, text: 'Ana Smith', id: 'eleventh' })
  await bridge(key, token, { resetId, bot, from, text: '0771234567', id: 'twelfth' })
  await bridge(key, token, { resetId, bot, from, text: '12 Main Road', id: 'thirteenth' })
  const payment = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'Cash on delivery',
    id: 'fourteenth',
  })
  const confirm = payment.replies![0].buttons.find((b) => b.text === 'Confirm order')!
  const placed = await bridge(key, token, {
    resetId,
    bot,
    from,
    choice: confirm.id,
    id: 'fifteenth',
  })
  expect(placed.replies![0].text).toContain('Order received')
  const waOrder = await store(key, (s) => {
    const customer = s.customers.find((c) => c.channel === 'wa:' + bot && c.external === from)
    const order = s.orders.find((o) => o.customer === customer.id)
    const older = add(s.orders, {
      customer: customer.id,
      ref: 'RL-OLDER1',
      status: 'Delivered',
      paid: true,
      total: 250000,
      date: '2025-01-01T00:00:00.000Z',
    })
    add(s.order_items, {
      order: older.id,
      name: 'Older WhatsApp order item',
      option: 'Black · M',
      quantity: 1,
      price: 250000,
    })
    add(s.payments, { order: older.id, status: 'Paid' })
    const other = add(s.customers, { channel: 'wa:' + bot, external: '+12025550109' })
    const privateOrder = add(s.orders, {
      customer: other.id,
      ref: 'RL-PRIVATE1',
      status: 'Pending',
      paid: false,
      total: 990000,
    })
    add(s.order_items, {
      order: privateOrder.id,
      name: 'Private customer item',
      option: '',
      quantity: 1,
      price: 990000,
    })
    return order
  })
  const status = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'Where is my order?',
    id: 'sixteenth',
  })
  expect(status.replies![0].text).toContain(waOrder.ref)
  expect(status.replies![0].text).toContain('WhatsApp menu test')
  expect(status.replies![0].text).toContain('Total: LKR 1,450')
  expect(status.replies![0].text).toContain('Payment: Unpaid')
  expect(status.replies![0].text).toContain('Status: Pending')
  const olderOrder = status.replies![0].buttons.find((b) => b.text === 'RL-OLDER1')!
  const olderStatus = await bridge(key, token, {
    resetId,
    bot,
    from,
    choice: olderOrder.id,
    id: 'seventeenth',
  })
  expect(olderStatus.replies![0].text).toContain('Older WhatsApp order item')
  expect(olderStatus.replies![0].text).toContain('Payment: Paid')
  expect(olderStatus.replies![0].text).toContain('Status: Delivered')
  const privateStatus = await bridge(key, token, {
    resetId,
    bot,
    from,
    text: 'Order status RL-PRIVATE1',
    id: 'eighteenth',
  })
  expect(privateStatus.replies![0].text).not.toContain('Private customer item')
  expect(privateStatus.replies![0].text).not.toContain('RL-PRIVATE1')
  expect(waOrder.ref).toMatch(/^RL-/)
  await ok('whatsapp', { revoke: true })
  await bridge(key, token, { op: 'status', resetId, state: 'Connected' })
  const revoked = await bridge(key, token, { op: 'status' })
  expect(revoked.allowed).toEqual([])
  expect(revoked.resetId).not.toBe(resetId)
  await ok('whatsapp', { ...cfg, pair: true })
  await expect(bridge(key, token, input)).rejects.toThrow()
  await ok('whatsapp', { ...cfg, blocked: [from] })
  await expect(bridge(key, token, input)).rejects.toThrow()
})
it('keeps named Reef styles and small sizes together across colours', async () => {
  const { answer } = await import('../server/ai/graph/index.js')
  await store(key, (s) => {
    const t = add(s.conversations, {
      channel: 'search-test',
      customer: add(s.customers, { channel: 'search-test' }).id,
    })
    for (const name of ['Reef Solid Crew T-Shirt', 'Palm Solid Crew T-Shirt']) {
      const p = add(s.products, { name, active: true, search: name + ' all colours small' })
      for (const size of ['S', 'M', 'L'])
        for (const colour of ['Olive', 'Black'])
          add(s.product_variants, {
            product: p.id,
            active: true,
            price: 10000,
            stock: 4,
            colour,
            size,
          })
    }
    for (const text of [
      'Yeah small reef solid t shirt all colours show me',
      'Reef Solid Crew T-Shirt small size all products',
    ]) {
      const results = answer(s, t, text)
      expect(results, JSON.stringify(results)).toHaveLength(2)
      expect(
        results.every(
          (x) => x.text.includes('Reef Solid Crew T-Shirt') && x.text.includes('· S is'),
        ),
      ).toBe(true)
    }
    throw new Error('fixture rollback')
  }).catch((e) => {
    if (e.message !== 'fixture rollback') throw e
  })
})
it('enforces explicit admin suspension and session invalidation', async () => {
  const seller = (await ok('store')).id
  cookie = admin
  await ok('admin', { op: 'status', id: seller, status: 'Suspended' })
  expect((await call('store', undefined, a)).status).toBe(401)
  await ok('admin', { op: 'status', id: seller, status: 'Active' })
  expect((await call('store', undefined, a)).status).toBe(401)
})
it('never interprets numeric UUID segments on an add button as quantity', async () => {
  const { answer } = await import('../server/ai/graph/index.js')
  await store(
    key,
    (s) => {
      const t = s.conversations.find((t) => t.channel === 'play')
      const v = s.product_variants[0]
      v.id = '11111111-1111-4111-8111-111111111111'
      v.stock = 3
      s.cart_items = []
      const [r] = answer(s, t, 'Add to cart', 'add:' + v.id)
      expect(r.text).toContain('× 1')
    },
    false,
  )
})
it('keeps ordinary replies conversational and resolves model placeholders from the shop', async () => {
  const { answer } = await import('../server/ai/graph/index.js')
  await store(
    key,
    (s) => {
      const t = s.conversations.find((t) => t.channel === 'play')
      const v = s.product_variants.find((v) => v.colour === 'Red')
      const [chat] = answer(s, t, 'can you help me', '', {
        intent: 'chat',
        answer: 'Happy to help!',
      })
      expect(chat).toMatchObject({ text: 'Happy to help!', buttons: [] })
      const [result] = answer(s, t, 'red shirt', '', {
        intent: 'search',
        picked: v.id,
        answer: 'I’d suggest {item} for {price}.',
      })
      expect(result.text).toContain('I’d suggest Oversized T-shirt')
      expect(result.text).toContain('LKR')
      expect(result.buttons).toEqual([])
    },
    false,
  )
})
it('asks about preferences instead of listing arbitrary recommendations', async () => {
  const { answer } = await import('../server/ai/graph/index.js')
  await store(
    key,
    (s) => {
      const t = s.conversations.find((t) => t.channel === 'play')
      const replies = answer(s, t, 'suggest a gift', '', { intent: 'recommend' })
      expect(replies).toHaveLength(1)
      expect(replies[0].buttons).toEqual([])
      expect(replies[0].text).toContain('?')
    },
    false,
  )
})
