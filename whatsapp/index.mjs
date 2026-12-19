import make, {
  useMultiFileAuthState,
  getInteractiveResponse,
  DisconnectReason,
  jidNormalizedUser,
} from 'baileys'
import pino from 'pino'
import qr from 'qrcode'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomInt } from 'node:crypto'
import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { sessionDirectory } from './session.mjs'
const { STORE_ID, WORKER_KEY } = process.env
if (!STORE_ID || !WORKER_KEY) throw Error('Configure STORE_ID and WORKER_KEY')
const log = (event, details = {}) =>
  console.info(JSON.stringify({ event, ...details, at: new Date().toISOString() }))
const api = async (data) => {
  const res = await fetch('https://aicrm-woad.vercel.app/api/hook/wa/' + STORE_ID, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-worker-key': WORKER_KEY },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(35000),
  })
  if (!res.ok) throw Error('Bridge HTTP ' + res.status)
  return res.json()
}
const status = (state, qr) => api({ op: 'status', state, qr })
const phone = (jid) => (/^\d+@s\.whatsapp\.net$/.test(jid || '') ? '+' + jid.split('@')[0] : null)
async function handle(sock, m) {
  const jid = m.key.remoteJid
  if (
    !jid ||
    m.key.fromMe ||
    !m.message ||
    !m.key.id ||
    Number(m.messageTimestamp) < Date.now() / 1000 - 120
  )
    return
  const from = phone(jid) || (jid.endsWith('@lid') ? phone(m.key.remoteJidAlt) : null)
  if (!from) return
  const bot = phone(jidNormalizedUser(sock.user?.id))
  const cfg = await status()
  if (!cfg.allowed.includes(from) || cfg.number !== bot) return
  const choice = getInteractiveResponse(m)?.id
  const text = m.message.conversation || m.message.extendedTextMessage?.text
  if (!choice && !text) return
  log('whatsapp.message.received', { interactive: !!choice, hasText: !!text })
  const processingStarted = Date.now()
  const { replies } = await api({ bot, from, id: m.key.id, text, choice })
  log('whatsapp.message.processed', {
    replies: replies.length,
    durationMs: Date.now() - processingStarted,
  })
  if (!replies.length) return
  await sleep(randomInt(cfg.min * 1000, cfg.max * 1000 + 1))
  for (const r of replies) {
    const live = await status()
    if (!live.allowed.includes(from) || bot !== live.number) return
    let captioned = false
    for (const [index, data] of r.images.entries()) {
      try {
        const caption = r.view === 'product' && index === 0 && r.text.length <= 1024
        await sock.sendMessage(jid, {
          image: Buffer.from(data, 'base64'),
          ...(caption ? { caption: r.text } : {}),
        })
        captioned ||= caption
      } catch (error) {
        log('whatsapp.delivery.failed', { type: 'image', code: error?.output?.statusCode })
      }
    }
    if (captioned && !r.buttons.length) continue
    let textMenu = !live.buttons
    if (live.buttons && r.buttons.length && r.buttons.length <= 3) {
      try {
        await sock.sendMessage(jid, {
          replyButtons: {
            body: captioned ? 'Choose an action' : r.text,
            buttons: r.buttons.map((b) => ({ id: b.id, text: b.text.slice(0, 20) })),
          },
        })
        continue
      } catch {
        log('whatsapp.delivery.interactive_failed', { type: 'reply-buttons' })
        textMenu = true
      }
    }
    if (live.buttons && r.buttons.length > 3) {
      const pages = Array.from({ length: Math.ceil(r.buttons.length / 10) }, (_, page) =>
        r.buttons.slice(page * 10, page * 10 + 10),
      )
      try {
        for (let page = 0; page < pages.length; page++) {
          await sock.sendMessage(jid, {
            text:
              r.view === 'page'
                ? (r.text.split('\n')[0] || 'Products') +
                  (pages.length > 1 ? ` · Options ${page + 1} of ${pages.length}` : '')
                : pages.length > 1
                  ? `${r.text}\nOptions ${page + 1} of ${pages.length}`
                  : r.text,
            title: 'Choose an option',
            buttonText: 'View options',
            sections: [
              {
                title: 'Options',
                rows: pages[page].map((b) => {
                  const label = b.text.replace(/^\s*\d+[.)-]\s*/, '').trim(),
                    compact = label.length > 18 ? label.slice(0, 10) + '…' + label.slice(-7) : label
                  return { rowId: b.id, title: `${b.index}. ${compact}`.slice(0, 24) }
                }),
              },
            ],
          })
        }
        continue
      } catch (error) {
        log('whatsapp.delivery.interactive_failed', {
          type: 'list',
          code: error?.output?.statusCode,
        })
        textMenu = true
      }
    }
    const body =
      r.view === 'page'
        ? [
            r.text,
            ...r.buttons
              .filter((b) => !/^\s*\d+[.)-]\s*/.test(b.text))
              .map((b) => b.index + '. ' + b.text),
          ].join('\n')
        : [
            ...(captioned ? [] : [r.text]),
            ...(textMenu ? r.buttons.map((b) => b.index + '. ' + b.text) : []),
          ].join('\n')
    if (!body) continue
    try {
      await sock.sendMessage(jid, { text: body })
    } catch (error) {
      log('whatsapp.delivery.failed', { type: 'text', code: error?.output?.statusCode })
      throw error
    }
  }
}
async function connect(config) {
  const dir = sessionDirectory(STORE_ID, config.number)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const files = await readdir(dir)
  const revoked = files.includes('.revoked')
  log('whatsapp.session.restore', { revoked, authFiles: files.length })
  if (revoked && !config.pair) {
    await status('Logged out')
    return null
  }
  if (revoked) {
    await unlink(dir + '/.revoked')
    log('whatsapp.session.repair_requested')
  }
  const { state, saveCreds } = await useMultiFileAuthState(dir)
  log('whatsapp.session.credentials', { registered: state.creds.registered })
  if (!state.creds.registered && !config.pair) {
    await status('Waiting')
    return null
  }
  if (state.creds.registered) await status('Restoring session')
  const sock = make({
    auth: state,
    logger: pino({ level: 'silent' }),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  })
  active = sock
  let ready = false,
    revokedSession = false,
    wrongAccount = false,
    readyAt = 0,
    queue = Promise.resolve(),
    credentialWrites = Promise.resolve()
  sock.ev.on('creds.update', () => {
    credentialWrites = credentialWrites.then(saveCreds).catch((error) => {
      log('whatsapp.session.save_failed', { code: error?.code })
    })
  })
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (!ready || type !== 'notify') return
    for (const m of messages)
      queue = queue
        .then(() => handle(sock, m))
        .catch((error) => {
          log('whatsapp.message.failed', { code: error?.output?.statusCode })
        })
  })
  const connectedDuration = await new Promise((resolve) => {
    const timer = setInterval(async () => {
      try {
        const c = await status(ready ? 'Connected' : undefined)
        if (
          !c.enabled ||
          c.number !== config.number ||
          (!ready && !c.pair && !state.creds.registered)
        )
          sock.end(undefined)
      } catch {
        sock.end(undefined)
      }
    }, 20000)
    sock.ev.on('connection.update', async (u) => {
      try {
        if (u.qr && !state.creds.registered)
          await status('Scan QR', await qr.toDataURL(u.qr, { width: 320 }))
        else if (u.qr) {
          log('whatsapp.session.unexpected_qr')
          sock.end(undefined)
        }
        if (u.connection === 'open') {
          if (phone(jidNormalizedUser(sock.user.id)) !== config.number) {
            wrongAccount = true
            log('whatsapp.session.wrong_account')
            await status('Wrong account')
            sock.end(undefined)
            return
          }
          ready = true
          readyAt = Date.now()
          await status('Connected')
          log('whatsapp.connection.open', { restored: state.creds.registered })
        }
        if (u.connection === 'close') {
          ready = false
          clearInterval(timer)
          await credentialWrites
          if (u.lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut) {
            revokedSession = true
            await rename(dir, dir + '-revoked-' + Date.now())
            await mkdir(dir, { recursive: true, mode: 0o700 })
            await writeFile(dir + '/.revoked', '1', { mode: 0o600 })
            await status('Logged out')
            log('whatsapp.session.revoked', { archived: true })
          } else if (!wrongAccount) {
            await status('Disconnected')
            log('whatsapp.connection.closed', {
              code: u.lastDisconnect?.error?.output?.statusCode,
            })
          }
          resolve(readyAt ? Date.now() - readyAt : 0)
        }
      } catch (error) {
        log('whatsapp.connection.error', { code: error?.code })
        if (u.connection !== 'close') sock.end(undefined)
        else resolve(readyAt ? Date.now() - readyAt : 0)
      } finally {
        if (u.connection === 'close') clearInterval(timer)
      }
    })
  })
  if (active === sock) active = undefined
  return revokedSession || wrongAccount ? null : connectedDuration
}
console.log('Starting restricted WhatsApp worker')
let stopping = false,
  active,
  shutdown = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    stopping = true
    active?.end(undefined)
    shutdown.abort()
  })
let retries = 0
while (!stopping) {
  let c,
    reconnecting = false
  try {
    c = await status()
    if (c.enabled) {
      const duration = await connect(c)
      reconnecting = duration !== null
      if (duration !== null && duration > 60000) retries = 0
    }
  } catch (error) {
    log('whatsapp.worker.unavailable', { code: error?.code })
    reconnecting = !!c?.enabled
  }
  if (stopping) break
  const delay = reconnecting
    ? Math.min(60000, 2000 * 2 ** Math.min(retries++, 5)) + randomInt(0, 1000)
    : 10000
  if (reconnecting)
    await status('Reconnecting').catch((error) =>
      log('whatsapp.status.update_failed', { code: error?.code }),
    )
  log('whatsapp.worker.reconnect_wait', { delay })
  await sleep(delay, undefined, { signal: shutdown.signal }).catch(() => {})
}
