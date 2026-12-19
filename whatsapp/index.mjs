import make, {
  useMultiFileAuthState,
  getInteractiveResponse,
  DisconnectReason,
  jidNormalizedUser,
} from 'baileys'
import pino from 'pino'
import { azureConfigured, azureAuth } from './azure-auth.mjs'
import qr from 'qrcode'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomInt } from 'node:crypto'
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { hasSessionCredentials, sessionDirectory } from './session.mjs'
const { STORE_ID, WORKER_KEY } = process.env
const log = (event, details = {}) =>
  console.info('[wa] ' + JSON.stringify({ event, ...details, at: new Date().toISOString() }))
log('whatsapp.worker.config', {
  storeIdConfigured: !!STORE_ID,
  workerKeyConfigured: !!WORKER_KEY,
})
if (!STORE_ID || !WORKER_KEY) throw Error('Configure STORE_ID and WORKER_KEY')
const diagnostic = (error) => ({
  name: error?.name,
  code: error?.code || error?.cause?.code,
  status: error?.status || error?.output?.statusCode,
  message: String(error?.message || 'Unknown error')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\b\d{7,15}\b/g, '[number]')
    .replace(/(?:WORKER_KEY|STORE_ID)=\S+/g, '[redacted]')
    .slice(0, 240),
})
const api = async (data) => {
  const started = Date.now()
  try {
    const res = await fetch('https://aicrm-woad.vercel.app/api/hook/wa/' + STORE_ID, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-worker-key': WORKER_KEY },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(35000),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      const error = new Error(body.error || 'Bridge request failed')
      Object.assign(error, { status: res.status })
      throw error
    }
    return await res.json()
  } catch (error) {
    log('whatsapp.api.failed', {
      operation: data.op || 'message',
      ...diagnostic(error),
      durationMs: Date.now() - started,
    })
    throw error
  }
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
  let from = phone(jidNormalizedUser(jid))
  if (!from && jid.endsWith('@lid')) {
    from = phone(jidNormalizedUser(m.key.remoteJidAlt || ''))
    if (!from) {
      const mapped = await sock.signalRepository?.lidMapping?.getPNForLID?.(jid)
      from = phone(jidNormalizedUser(mapped || ''))
    }
  }
  if (!from) {
    log('whatsapp.message.skipped', { reason: 'unresolved_sender', lid: jid.endsWith('@lid') })
    return
  }
  const bot = phone(jidNormalizedUser(sock.user?.id))
  const cfg = await status()
  if (!cfg.allowed.includes(from) || cfg.number !== bot) {
    log('whatsapp.message.skipped', { reason: cfg.number !== bot ? 'bot_number_mismatch' : 'sender_not_allowed' })
    return
  }
  const choice = getInteractiveResponse(m)?.id
  const text = m.message.conversation || m.message.extendedTextMessage?.text
  if (!choice && !text) {
    log('whatsapp.message.skipped', { reason: 'unsupported_content' })
    return
  }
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
        log('whatsapp.delivery.failed', { type: 'image', ...diagnostic(error) })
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
      } catch (error) {
        log('whatsapp.delivery.interactive_failed', {
          type: 'reply-buttons',
          ...diagnostic(error),
        })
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
          ...diagnostic(error),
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
      log('whatsapp.delivery.failed', { type: 'text', ...diagnostic(error) })
      throw error
    }
  }
}
async function connect(config) {
  const dir = sessionDirectory(STORE_ID, config.number)
  let cloud = null
  if (azureConfigured()) {
    log('whatsapp.azure.startup')
    await status('Restoring session')
    let pending
    const heartbeat = setInterval(() => {
      if (!pending) pending = status('Restoring session')
        .catch(error => log('whatsapp.azure.heartbeat_failed', diagnostic(error)))
        .finally(() => { pending = undefined })
    }, 10000)
    try {
      cloud = await azureAuth(STORE_ID, config.number, dir, process.env, log)
    } finally {
      clearInterval(heartbeat)
      await pending
    }
    log('whatsapp.azure.ready')
  }
  let auth
  if (cloud) {
    log('whatsapp.session.storage', { provider: 'azure' })
    if (cloud.revoked && !config.pair) {
      await status('Logged out')
      return null
    }
    if (cloud.revoked) await cloud.resetRevoked()
    auth = cloud
  } else {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const files = await readdir(dir)
    const revoked = files.includes('.revoked')
    if (revoked && !config.pair) {
      await status('Logged out')
      return null
    }
    if (revoked) await unlink(dir + '/.revoked')
    auth = await useMultiFileAuthState(dir)
  }
  const { state, saveCreds } = auth
  const sessionPresent = hasSessionCredentials(state.creds)
  log('whatsapp.session.credentials', {
    registered: !!state.creds.registered,
    hasIdentity: !!state.creds.me?.id,
    sessionPresent,
  })
  if (!sessionPresent && !config.pair) {
    await status('Waiting')
    return null
  }
  if (sessionPresent) await status('Restoring session')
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
    credentialSaveFailed = false,
    readyAt = 0,
    lastQr,
    queue = Promise.resolve(),
    credentialWrites = Promise.resolve()
  const persistCredentials = async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await saveCreds()
        credentialSaveFailed = false
        log('whatsapp.session.saved')
        return
      } catch (error) {
        credentialSaveFailed = true
        log('whatsapp.session.save_failed', { ...diagnostic(error), attempt })
        if (attempt === 3) throw error
        await sleep(250 * attempt)
      }
    }
  }
  sock.ev.on('creds.update', () => {
    credentialWrites = credentialWrites.then(persistCredentials).catch((error) => {
      log('whatsapp.session.persistence_failed', diagnostic(error))
    })
  })
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    log('whatsapp.message.upsert', { type, ready, count: messages.length })
    if (!ready || type !== 'notify') return
    for (const m of messages)
      queue = queue
        .then(() => handle(sock, m))
        .catch((error) => {
          log('whatsapp.message.failed', diagnostic(error))
        })
  })
  const connectedDuration = await new Promise((resolve) => {
    const timer = setInterval(async () => {
      try {
        const heartbeatState = ready
          ? 'Connected'
          : lastQr && config.pair
            ? 'Scan QR'
            : sessionPresent
              ? 'Restoring session'
              : 'Waiting'
        const c = await status(heartbeatState, heartbeatState === 'Scan QR' ? lastQr : undefined)
        if (!c.enabled || c.number !== config.number || (!ready && !c.pair && !sessionPresent))
          sock.end(undefined)
      } catch (error) {
        log('whatsapp.status.poll_failed', diagnostic(error))
        if ([401, 403].includes(error?.status || error?.output?.statusCode)) sock.end(undefined)
      }
    }, 20000)
    sock.ev.on('connection.update', async (u) => {
      try {
        if (u.qr && config.pair && !sessionPresent) {
          lastQr = await qr.toDataURL(u.qr, { width: 320 })
          await status('Scan QR', lastQr)
        }
        else if (u.qr) {
          log('whatsapp.session.qr_ignored', {
            registered: !!state.creds.registered,
            hasIdentity: !!state.creds.me?.id,
            pairingRequested: !!config.pair,
          })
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
          await credentialWrites
          if (credentialSaveFailed) {
            sock.end(undefined)
            return
          }
          ready = true
          readyAt = Date.now()
          await status('Connected')
          log('whatsapp.connection.open', { restored: sessionPresent })
        }
        if (u.connection === 'close') {
          ready = false
          clearInterval(timer)
          await credentialWrites
          const disconnectCode = u.lastDisconnect?.error?.output?.statusCode
          log('whatsapp.connection.disconnect', { disconnectCode, restartRequired: disconnectCode === DisconnectReason.restartRequired })
          if (disconnectCode === DisconnectReason.loggedOut) {
            revokedSession = true
            if (cloud) await cloud.revoke()
            else {
              await rename(dir, dir + '-revoked-' + Date.now())
              await mkdir(dir, { recursive: true, mode: 0o700 })
              await writeFile(dir + '/.revoked', '1', { mode: 0o600 })
            }
            await status('Logged out')
            log('whatsapp.session.revoked', {
              ...diagnostic(u.lastDisconnect?.error),
              disconnectCode,
              archived: true,
            })
          } else if (!wrongAccount) {
            await status('Disconnected')
            log('whatsapp.connection.closed', {
              ...diagnostic(u.lastDisconnect?.error),
              disconnectCode,
              reason: Object.entries(DisconnectReason).find(
                ([, code]) => typeof code === 'number' && code === disconnectCode,
              )?.[0],
              registered: !!state.creds.registered,
              hasIdentity: !!state.creds.me?.id,
            })
          }
          resolve(readyAt ? Date.now() - readyAt : 0)
        }
      } catch (error) {
        log('whatsapp.connection.error', diagnostic(error))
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
    log('whatsapp.worker.unavailable', diagnostic(error))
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
