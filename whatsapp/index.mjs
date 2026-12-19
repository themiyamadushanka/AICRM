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
import { mkdir } from 'node:fs/promises'
const { STORE_ID, WORKER_KEY } = process.env
if (!STORE_ID || !WORKER_KEY) throw Error('Configure STORE_ID and WORKER_KEY')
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
  const { replies } = await api({ bot, from, id: m.key.id, text, choice })
  if (!replies.length) return
  await sleep(randomInt(cfg.min * 1000, cfg.max * 1000 + 1))
  for (const r of replies) {
    const live = await status()
    if (!live.allowed.includes(from) || bot !== live.number) return
    for (const data of r.images) await sock.sendMessage(jid, { image: Buffer.from(data, 'base64') })
    const body = [r.text, ...r.buttons.map((b) => b.index + '. ' + b.text)].join('\n')
    if (live.buttons && r.buttons.length && r.buttons.length <= 3) {
      try {
        await sock.sendMessage(jid, {
          replyButtons: {
            body,
            buttons: r.buttons.map((b) => ({ id: b.id, text: b.text.slice(0, 20) })),
          },
        })
        continue
      } catch {
        console.warn('Using text menu')
      }
    }
    await sock.sendMessage(jid, { text: body })
  }
}
async function connect(config) {
  const dir = '/data/' + STORE_ID + '/' + config.number.slice(1)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const { state, saveCreds } = await useMultiFileAuthState(dir)
  if (!state.creds.registered && !config.pair) {
    await status('Waiting')
    return
  }
  const sock = make({
    auth: state,
    logger: pino({ level: 'silent' }),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  })
  let ready = false,
    queue = Promise.resolve()
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (!ready || type !== 'notify') return
    for (const m of messages)
      queue = queue.then(() => handle(sock, m)).catch(() => console.warn('Reply failed'))
  })
  await new Promise((resolve) => {
    const timer = setInterval(async () => {
      try {
        const c = await status(ready ? 'Connected' : undefined)
        if (!c.enabled || (!ready && !c.pair && !state.creds.registered)) sock.end(undefined)
      } catch {
        sock.end(undefined)
      }
    }, 20000)
    sock.ev.on('connection.update', async (u) => {
      try {
        if (u.qr) await status('Scan QR', await qr.toDataURL(u.qr, { width: 320 }))
        if (u.connection === 'open') {
          if (phone(jidNormalizedUser(sock.user.id)) !== config.number) {
            await status('Wrong account')
            await sock.logout()
            return
          }
          ready = true
          await status('Connected')
        }
        if (u.connection === 'close') {
          ready = false
          clearInterval(timer)
          if (u.lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut) {
            const { rename } = await import('node:fs/promises')
            await rename(dir, dir + '-revoked-' + Date.now())
            await status('Logged out')
          } else await status('Disconnected')
        }
      } catch {
        if (u.connection !== 'close') sock.end(undefined)
      } finally {
        if (u.connection === 'close') resolve()
      }
    })
  })
}
console.log('Starting restricted WhatsApp worker')
while (true) {
  try {
    const c = await status()
    if (c.enabled) await connect(c)
  } catch {
    console.warn('Worker unavailable, retrying')
  }
  await sleep(10000)
}
