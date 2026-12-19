import { trace, timed, metrics, mark, elapsed } from '../../perf.js'
import { store, query, id, check, now, add, get, env, local } from '../../db.js'
import { seal, open, hash, supa } from '../../auth/index.js'
import { converse, type Reply } from '../../ai/graph/index.js'
export interface Channel {
  send(chat: string, r: Reply, thread: string): Promise<void>
}
export async function bytes(key: string, file: string) {
  if (local) {
    const [f] = await query('select bytes from files where store_id=$1 and id=$2', [key, file])
    check(f, 'Image not found', 404)
    return Buffer.from(f.bytes)
  }
  const { data } = await supa()
    .storage.from('relay-private')
    .download(key + '/' + file + '.webp')
  check(data, 'Image not found', 404)
  return Buffer.from(await data.arrayBuffer())
}
async function api(token: string, method: string, data: any = {}) {
  return timed(method === 'sendChatAction' ? 'typing' : 'telegram', async () => {
    const form = data instanceof FormData
    const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: form ? {} : { 'content-type': 'application/json' },
      body: form ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(5500),
    }).catch(() => null)
    check(response?.ok, 'Telegram rejected ' + method, 502)
    return ((await response.json()) as any).result
  })
}
export async function connection(key: string, op: string, value: string) {
  const old = await store(key, (s) => s.channel_connections[0], false)
  if (op === 'disconnect') {
    check(old)
    await api(open(old.token), 'deleteWebhook')
    await store(key, (s) => {
      s.channel_connections = []
      s.callback_actions = []
    })
    return
  }
  const token = value || open(old.token)
  check(/^\d+:[\w-]{20,}$/.test(token), 'Invalid bot token')
  const bot = await api(token, 'getMe')
  if (op === 'test') {
    check(old?.bot === bot.id)
    return bot.username
  }
  check(env.PUBLIC_URL?.startsWith('https://'), 'Configure PUBLIC_URL first')
  const secret = id(),
    link = {
      id: old?.id || id(),
      bot: bot.id,
      username: bot.username,
      token: seal(token),
      secret: hash(secret),
      status: 'Connecting',
    }
  check(!old || old.bot === bot.id, 'Disconnect your current bot first')
  await store(key, (s) => {
    s.channel_connections = [link]
  })
  try {
    await api(token, 'setWebhook', {
      url: env.PUBLIC_URL + '/api/hook/' + link.id,
      secret_token: secret,
      allowed_updates: ['message', 'callback_query'],
    })
    await api(token, 'setMyCommands', {
      commands: ['start', 'shop', 'cart', 'checkout', 'orders', 'support'].map((command) => ({
        command,
        description: command,
      })),
    })
    await store(key, (s) => {
      get(s.channel_connections, link.id).status = 'Connected'
    })
  } catch (e) {
    await store(key, (s) => {
      get(s.channel_connections, link.id).status = 'Failed'
    })
    throw e
  }
}
export class Telegram implements Channel {
  constructor(
    public key: string,
    public link: any,
  ) {}
  async send(chat: string, r: Reply, thread: string, human = false, revision = '') {
    const token = open(this.link.token),
      chat_id = chat
    const buttons = await store(this.key, (s) => {
      const t = get(s.conversations, thread)
      check(t.channel === this.link.id && get(s.customers, t.customer).external === chat)
      if (!human && revision && revision !== t.revision) return null
      if (!human && t.paused && !r.text.startsWith('I’ve asked') && !r.text.startsWith('The team'))
        return null
      s.callback_actions = s.callback_actions.filter((a) => a.expires > Date.now())
      return r.buttons.map((b) => [
        {
          text: b.title,
          callback_data: add(s.callback_actions, {
            thread,
            action: b.action,
            title: b.title,
            chat,
            expires: Date.now() + 1800000,
          }).id,
        },
      ])
    })
    if (!buttons) return
    if (r.images.length) {
      try {
        const form = new FormData()
        form.set('chat_id', chat_id)
        const group = r.images.length > 1
        for (const [i, file] of r.images.entries())
          form.set(
            group ? 'file' + i : 'photo',
            new Blob([new Uint8Array(await bytes(this.key, file))], { type: 'image/webp' }),
            'image.webp',
          )
        if (group)
          form.set(
            'media',
            JSON.stringify(r.images.map((_, i) => ({ type: 'photo', media: 'attach://file' + i }))),
          )
        await api(token, group ? 'sendMediaGroup' : 'sendPhoto', form)
      } catch {
        console.warn('Telegram media delivery failed')
        r = { ...r, text: r.text.slice(0, 3800) + '\nI couldn’t send the photo just now.' }
      }
    }
    const reply_markup = r.share
      ? {
          keyboard: [
            [{ text: 'Share ' + r.share, ['request_' + r.share]: true }],
            ['Cancel checkout'],
          ],
          resize_keyboard: true,
          one_time_keyboard: true,
        }
      : buttons.length
        ? { inline_keyboard: buttons }
        : { remove_keyboard: true }
    await api(token, 'sendMessage', { chat_id, text: r.text, reply_markup })
  }
}
export const hook = (...args: Parameters<typeof receive>) => trace(() => receive(...args))
async function receive(linkId: string, secret: string, u: any) {
  const [row] = await query('select store_id,data from channel_connections where id=$1', [linkId])
  check(row && hash(secret) === row.data.secret, 'Access denied', 403)
  const key = row.store_id,
    link = row.data,
    cb = u.callback_query,
    m = cb?.message || u.message,
    user = cb?.from || m?.from
  if (m?.chat?.type !== 'private' || m.chat.id !== user?.id) return
  const chat = String(user.id),
    event = linkId + '-' + u.update_id
  if (cb)
    await api(open(link.token), 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {})
  const job = await store(key, (s) => {
    const prior = s.background_jobs.find((j) => j.id === event)
    if (prior) {
      if (prior.stage === 'done') return
      check(prior.lease <= Date.now(), 'Still processing', 503)
      prior.lease = Date.now() + 55000
      return prior
    }
    let action = '',
      text =
        m.text ||
        m.contact?.phone_number ||
        (m.location ? 'Location ' + m.location.latitude + ', ' + m.location.longitude : '')
    if (cb) {
      const a = s.callback_actions.find(
        (a) => a.id === cb.data && a.chat === chat && !a.used && a.expires > Date.now(),
      )
      if (!a || get(s.conversations, a.thread).channel !== link.id) return
      action = a.action
      text = a.title
      a.used = true
    }
    if (!text) return
    add(s.webhook_events, { id: event, channel: link.id })
    return add(s.background_jobs, {
      id: event,
      chat,
      text: text.slice(0, 1400),
      action,
      stage: 'received',
      lease: Date.now() + 55000,
      profile: { name: user.first_name, username: user.username },
    })
  })
  if (!job) return
  try {
    if (cb)
      await api(open(link.token), 'editMessageReplyMarkup', {
        chat_id: chat,
        message_id: m.message_id,
        reply_markup: { inline_keyboard: [] },
      }).catch(() => {})
    const replies =
      job.replies || (await converse(key, link.id, chat, job.text, job.action, job.profile, event))
    const thread =
      job.thread || (await store(key, (s) => get(s.background_jobs, event).thread, false))
    const revision =
      job.revision || (await store(key, (s) => get(s.background_jobs, event).revision, false))
    for (let index = job.sent || 0; index < replies.length; index++) {
      await new Telegram(key, link).send(chat, replies[index], thread, false, revision)
      mark('delivered', elapsed())
      await store(key, (s) => {
        get(s.background_jobs, event).sent = index + 1
      })
    }
    await store(key, (s) => {
      const j = get(s.background_jobs, event)
      j.stage = 'done'
      j.perf = structuredClone(metrics())
      delete j.replies
      delete j.text
      delete j.ctx
      delete j.profile
      get(s.channel_connections, link.id).last = now()
    })
  } catch (e) {
    await store(key, (s) => {
      const j = get(s.background_jobs, event)
      j.lease = 0
      j.failed = true
      get(s.channel_connections, link.id).error = now()
    })
    throw e
  }
}
