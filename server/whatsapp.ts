import { z } from 'zod'
import { hash } from './auth/index.js'
import { store, query, check, add, id, get } from './db.js'
import { prepare, respond } from './ai/graph/index.js'
import { bytes } from './integrations/telegram/index.js'
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/)
const menuText = (value: string) =>
  value
    .replace(/^\s*\d+[.)-]\s*/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
function menuChoice(items: any[], text: string) {
  const wanted = menuText(text)
  const exact = items.filter((item) => menuText(item.title) === wanted)
  if (exact.length === 1) return exact[0]
  const alias = (pattern: RegExp, title: string) =>
    pattern.test(wanted) ? items.filter((item) => menuText(item.title) === title) : []
  for (const match of [
    alias(
      /^(?:next|next page|more|show more|show me more|see more|more products|more items)$/,
      'next',
    ),
    alias(/^(?:previous|previous page|back|go back)$/, 'previous'),
    alias(/^(?:cart|my cart|show my cart|show me my cart|view my cart|open my cart)$/, 'view cart'),
  ]) {
    if (match.length === 1) return match[0]
  }
  return undefined
}
export const config = z
  .object({
    number: phone,
    allowed: z.array(phone).max(30),
    blocked: z.array(phone).max(100),
    enabled: z.boolean(),
    buttons: z.boolean(),
    min: z.number().int().min(0).max(30),
    max: z.number().int().min(0).max(30),
  })
  .refine((x) => x.max >= x.min && !x.allowed.includes(x.number))
export const permitted = (w: any, n: string) =>
  w.enabled && !w.revoked && n !== w.number && w.allowed.includes(n) && !w.blocked.includes(n)
export async function bridge(key: string, token: string, b: any) {
  const read = async () => {
    const [row] = await query("select status, settings->'wa' as wa from stores where id=$1", [key])
    const w = row?.wa
    const reason = !row
      ? 'store_not_found'
      : row.status !== 'Active'
        ? 'store_not_active'
        : !w?.digest
          ? 'whatsapp_config_missing'
          : !token
            ? 'worker_key_missing'
            : w.digest !== hash(token)
              ? 'worker_key_mismatch'
              : undefined
    if (reason) {
      console.warn(JSON.stringify({ event: 'whatsapp.auth.rejected', reason }))
      check(false, 'Unauthorized', 401)
    }
    return w
  }
  const w = await read()
  if (b.op === 'status') {
    if (
      b.resetId === w.resetId &&
      !w.revoked &&
      b.state &&
      (b.state === 'Connected' || w.state !== b.state || b.qr || Date.now() - (w.seen || 0) > 60000)
    ) {
      const state = z
        .enum([
          'Waiting',
          'Restoring session',
          'Scan QR',
          'Connected',
          'Reconnecting',
          'Disconnected',
          'Wrong account',
          'Logged out',
        ])
        .parse(b.state)
      await store(
        key,
        (s) => {
          const live = s.settings.wa
          check(live?.digest === w.digest)
          if (live.resetId !== b.resetId || live.revoked) return
          Object.assign(live, {
            state,
            seen: Date.now(),
            qr:
              state === 'Scan QR' && live.pairUntil > Date.now()
                ? z
                    .string()
                    .regex(/^data:image\/png;base64,[\w+/=]+$/)
                    .max(40000)
                    .parse(b.qr)
                : null,
          })
          if (state === 'Connected') live.pairUntil = 0
        },
        true,
        { event: '' },
      )
    }
    return {
      resetId: w.resetId,
      revoked: w.revoked,
      number: w.number,
      enabled: w.enabled,
      pair: w.pairUntil > Date.now(),
      allowed: w.allowed.filter((n) => permitted(w, n)),
      min: w.min,
      max: w.max,
      buttons: w.buttons,
    }
  }
  const n = phone.parse(b.from)
  check(b.resetId === w.resetId && b.bot === w.number && permitted(w, n), 'Restricted', 403)
  console.info(
    JSON.stringify({
      event: 'whatsapp.incoming',
      interactive: !!b.choice,
      hasText: !!b.text,
    }),
  )
  const channel = 'wa:' + w.number
  const event = channel + ':' + hash(n + ':' + z.string().min(1).max(128).parse(b.id))
  const ctx = await store(
    key,
    (s) => {
      check(
        b.resetId === s.settings.wa.resetId &&
          s.settings.wa.digest === w.digest &&
          permitted(s.settings.wa, n),
      )
      if (s.background_jobs.length) return
      const customer = s.customers.find((c) => c.channel === channel && c.external === n)
      const thread = customer && s.conversations.find((t) => t.customer === customer.id)
      const menu = thread?.waMenu
      let text = z
          .string()
          .max(1400)
          .parse(b.text || '')
          .trim(),
        action = ''
      const numeric = menu?.items.length && /^[1-9]\d?$/.test(text)
      const currentMenu =
        menu && menu.until >= Date.now() && menu.revision === thread.revision ? menu : undefined
      const item = b.choice
        ? currentMenu?.items.find((x) => x.id === b.choice)
        : numeric
          ? currentMenu?.items[Number(text) - 1]
          : menuChoice(currentMenu?.items || [], text)
      if (b.choice || numeric || item) {
        if (!item) return
        text = item.title
        action = item.action
      }
      if (!text) return
      if (thread) delete thread.waMenu
      add(s.background_jobs, { id: event, stage: 'received' })
      return prepare(s, key, channel, n, text, action, {}, event)
    },
    true,
    { event },
  )
  if (!ctx) return { replies: [] }
  const started = Date.now()
  const replies = await respond(ctx)
  console.info(
    JSON.stringify({
      event: 'whatsapp.processed',
      replies: replies.length,
      durationMs: Date.now() - started,
    }),
  )
  const output = await store(
    key,
    (s) => {
      const job = get(s.background_jobs, event)
      job.stage = 'done'
      delete job.ctx
      delete job.replies
      const t = get(s.conversations, ctx.thread)
      if (
        b.resetId !== s.settings.wa.resetId ||
        t.revision !== ctx.revision ||
        !permitted(s.settings.wa, n)
      )
        return []
      const items: any[] = []
      const result = replies.map((r) => ({
        ...r,
        buttons: r.buttons.map((btn) => {
          const item = { ...btn, id: id() }
          items.push(item)
          return { id: item.id, text: btn.title, index: items.length }
        }),
      }))
      t.waMenu = { items, revision: t.revision, until: Date.now() + 1800000 }
      return result
    },
    true,
    { event },
  )
  let budget = 2800000
  for (const r of output) {
    const media: string[] = []
    for (const f of r.images) {
      const image = await bytes(key, f).catch(() => null)
      if (image && image.length <= budget) {
        budget -= image.length
        media.push(image.toString('base64'))
      }
    }
    r.images = media
  }
  return { replies: output }
}
