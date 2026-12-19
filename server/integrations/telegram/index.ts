import { editPayload, delivery, rows, type View } from './lifecycle.js'
import { trace, timed, metrics, mark, elapsed } from '../../perf.js'
import { store, query, id, check, now, add, get, env, local } from '../../db.js'
import { seal, open, hash, supa } from '../../auth/index.js'
import { prepare, respond, requiresModel, type Reply } from '../../ai/graph/index.js'
export interface Channel {
  send(chat: string, r: Reply, thread: string): Promise<boolean>
}
export async function bytes(key: string, file: string) {
  // Imported demo illustrations live in files. Normal uploads use private storage.
  const [f] = await query('select bytes from files where store_id=$1 and id=$2', [key, file])
  check(f && (f.bytes || !local), 'Image not found', 404)
  if (f.bytes) return Buffer.from(f.bytes)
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
      signal: AbortSignal.timeout(method === 'sendChatAction' ? 1200 : 5500),
    }).catch(() => null)
    check(response, 'Telegram unavailable', 502)
    const body = (await response.json()) as any
    if (!response.ok || body.ok === false) {
      if (method.startsWith('editMessage') && response.status === 400) {
        if (/message is not modified/i.test(body.description)) return true
        if (
          /message to edit not found|message can.t be edited|message_id_invalid|message identifier is not specified/i.test(
            body.description,
          )
        )
          return null
      }
      check(false, 'Telegram rejected ' + method, 502)
    }
    return body.result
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
    return !!(await this.render(chat, r, thread, human, revision))
  }
  async render(
    chat: string,
    r: Reply,
    thread: string,
    human: boolean,
    revision: string,
    source?: View,
  ): Promise<View | undefined> {
    const token = open(this.link.token),
      chat_id = chat
    const group = id()
    const buttons = await store(
      this.key,
      (s) => {
        const t = get(s.conversations, thread)
        check(t.channel === this.link.id && get(s.customers, t.customer).external === chat)
        if (!human && revision && revision !== t.revision) return null
        if (
          !human &&
          t.paused &&
          r.view !== 'handoff' &&
          !r.text.startsWith('I’ve asked') &&
          !r.text.startsWith('The team')
        )
          return null
        s.callback_actions = s.callback_actions.filter((a) => a.expires > Date.now())
        if (r.share) return []
        return r.buttons.map((b) => ({
          text: b.title,
          callback_data: add(s.callback_actions, {
            thread,
            action: b.action,
            title: b.title,
            chat,
            revision,
            group,
            expires: Date.now() + 1800000,
          }).id,
        }))
      },
      true,
      { event: '' },
    )
    if (!buttons) return
    const keyboard = rows(buttons, r)
    const view = (result: any, photo = false) => ({
      id: result.message_id,
      photo,
      kind: r.view,
      // Only prompt text is needed to recognize a repeated question. Never
      // copy a checkout summary with contact details into thread metadata.
      text: r.view === 'checkout' ? r.text : undefined,
      group,
    })
    if (source) {
      const edit = editPayload(chat, source, r.text, keyboard)
      const result = await api(token, edit.method, edit.data)
      if (result !== null) return view({ message_id: source.id }, source.photo)
      // An inaccessible source cannot be repaired. Deliver the next view once.
      if (!buttons.length && !r.view) return { ...source, kind: undefined }
    }
    if (r.images.length) {
      try {
        const form = new FormData()
        form.set('chat_id', chat_id)
        const group = r.images.length > 1
        const files = await timed('images', () =>
          Promise.all(r.images.map((file) => bytes(this.key, file))),
        )
        for (const [i, file] of files.entries())
          form.set(
            group ? 'file' + i : 'photo',
            new Blob([new Uint8Array(file)], { type: 'image/webp' }),
            'image.webp',
          )
        if (group)
          form.set(
            'media',
            JSON.stringify(r.images.map((_, i) => ({ type: 'photo', media: 'attach://file' + i }))),
          )
        const card = !group && r.text.length <= 1024
        if (card) {
          form.set('caption', r.text)
          if (buttons.length)
            form.set('reply_markup', JSON.stringify({ inline_keyboard: keyboard }))
        }
        const result = await api(token, group ? 'sendMediaGroup' : 'sendPhoto', form)
        if (card) return view(result, true)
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
        ? { inline_keyboard: keyboard }
        : { remove_keyboard: true }
    return view(await api(token, 'sendMessage', { chat_id, text: r.text, reply_markup }))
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
  const ack = cb
    ? api(open(link.token), 'answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {})
    : undefined
  const job = await store(
    key,
    (s) => {
      const prior = s.background_jobs.find((j) => j.id === event)
      if (prior) {
        if (prior.stage === 'done') return
        check(prior.lease <= Date.now(), 'Still processing', 503)
        prior.lease = Date.now() + 55000
        if (!prior.replies && !prior.ctx)
          prepare(s, key, link.id, chat, prior.text, prior.action, prior.profile, event)
        return prior
      }
      let source: View | undefined
      let action = '',
        text =
          m.text ||
          m.contact?.phone_number ||
          (m.location ? 'Location ' + m.location.latitude + ', ' + m.location.longitude : '')
      if (cb) {
        const a = s.callback_actions.find(
          (a) =>
            a.id === cb.data && a.chat === chat && !a.used && !a.claim && a.expires > Date.now(),
        )
        if (!a) return
        const thread = get(s.conversations, a.thread)
        if (
          thread.channel !== link.id ||
          thread.paused ||
          s.ai_settings[0]?.enabled === false ||
          (a.revision ? a.revision !== thread.revision : !!thread.telegramViews) ||
          (a.messageId && a.messageId !== m.message_id) ||
          !Number.isInteger(m.message_id)
        )
          return
        source = {
          id: m.message_id,
          photo: !!m.photo?.length || m.caption !== undefined,
          text: m.caption ?? m.text,
          kind: a.kind,
        }
        action = a.action
        text = a.title
        a.claim = event
      }
      if (!text) return
      add(s.webhook_events, { id: event, channel: link.id })
      const created = add(s.background_jobs, {
        id: event,
        chat,
        text: text.slice(0, 1400),
        action,
        stage: 'received',
        lease: Date.now() + 55000,
        profile: { name: user.first_name, username: user.username },
      })
      const ctx = prepare(s, key, link.id, chat, created.text, action, created.profile, event)
      const t = get(s.conversations, ctx.thread)
      created.previous = t.telegramViews || []
      if (source) {
        created.source = source
        created.callbackId = cb.data
      }
      return created
    },
    true,
    { event },
  )
  if (!job) {
    await ack
    return
  }
  console.info(JSON.stringify({ event: 'telegram.incoming', interactive: !!cb, hasText: !!m.text }))
  try {
    if (!job.replies && requiresModel(job.ctx))
      void api(open(link.token), 'sendChatAction', { chat_id: chat, action: 'typing' }).catch(
        () => {},
      )
    const replies: Reply[] = job.replies || (await respond(job.ctx))
    const thread = job.thread,
      revision = job.revision || job.ctx?.revision
    const telegram = new Telegram(key, link)
    const previous: View[] = job.previous || []
    const { source, steps } = delivery(previous, job.source, job.action, job.text, replies)
    const views: View[] = job.views || []
    const save = (s: any, j: any, count: number) => {
      j.sent = count
      j.views = views
      const t = get(s.conversations, thread)
      if (t.revision !== revision) return
      t.telegramViews = views
      for (const v of views) {
        const group = v.group
        if (group)
          for (const a of s.callback_actions)
            if (a.group === group && a.thread === thread) {
              a.messageId = v.id
              a.kind = v.kind
            }
      }
    }
    let delivered = false
    for (let index = job.sent || 0; index < steps.length; index++) {
      const step = steps[index]
      const result = await telegram.render(chat, step.reply, thread, false, revision, step.target)
      if (!result) break
      if (step.reply.buttons.length && !step.reply.share && result.id) views.push(result)
      delivered = true
      mark('delivered', elapsed())
      if (!cb && Number.isInteger(m.date)) mark('messageToAckApprox', Date.now() - 1000 * m.date)
      if (index + 1 < steps.length)
        await store(key, (s) => save(s, get(s.background_jobs, event), index + 1), true, { event })
    }
    if (delivered)
      await Promise.all(
        previous
          .filter((v) => v.id !== source?.id)
          .map(async (v) => {
            const edit = editPayload(chat, v, undefined, [])
            await api(open(link.token), edit.method, edit.data).catch(() =>
              console.warn('Could not retire older controls'),
            )
          }),
      )
    await ack
    await store(
      key,
      (s) => {
        const j = get(s.background_jobs, event)
        save(s, j, steps.length)
        delete j.callbackId
        delete j.source
        delete j.previous
        delete j.views
        j.stage = 'done'
        j.perf = structuredClone(metrics())
        delete j.replies
        delete j.text
        delete j.ctx
        delete j.profile
        get(s.channel_connections, link.id).last = now()
      },
      true,
      { event },
    )
  } catch (e) {
    console.warn(JSON.stringify({ event: 'telegram.delivery.failed', stage: job.stage }))
    await store(
      key,
      (s) => {
        const j = get(s.background_jobs, event)
        j.lease = 0
        j.failed = true
        get(s.channel_connections, link.id).error = now()
      },
      true,
      { event },
    )
    throw e
  }
}
