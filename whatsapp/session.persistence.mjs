import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import test from 'node:test'
import { useMultiFileAuthState } from 'baileys'
import { hasSessionCredentials, sessionDirectory } from './session.mjs'

test('uses the same persistent session directory after a worker restart', async () => {
  assert.equal(sessionDirectory('store-123', '+12025550100'), '/data/store-123/12025550100')

  const root = await mkdtemp(join(tmpdir(), 'relay-wa-session-'))
  const dir = sessionDirectory('store-123', '+12025550100', root)
  try {
    const first = await useMultiFileAuthState(dir)
    first.state.creds.registered = true
    first.state.creds.me = { id: '12025550100@s.whatsapp.net' }
    await first.saveCreds()
    await first.state.keys.set({
      'pre-key': { 1: Buffer.from([1, 2, 3]) },
    })

    const restored = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import { useMultiFileAuthState } from 'baileys'; const { state } = await useMultiFileAuthState(process.env.SESSION_DIR); const keys = await state.keys.get('pre-key', ['1']); console.log(JSON.stringify({ registered: state.creds.registered, me: state.creds.me, key: [...keys['1']] }));",
        ],
        {
          cwd: process.cwd(),
          env: { ...process.env, SESSION_DIR: dir },
          encoding: 'utf8',
        },
      ),
    )
    assert.equal(restored.registered, true)
    assert.equal(restored.me.id, '12025550100@s.whatsapp.net')
    assert.deepEqual(restored.key, [1, 2, 3])
    assert.equal(hasSessionCredentials(restored), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects unsafe values in the session path', () => {
  assert.throws(() => sessionDirectory('../other', '+12025550100'))
  assert.throws(() => sessionDirectory('store-123', 'not-a-phone'))
})

test('only enables QR pairing when there is no restorable session identity', () => {
  assert.equal(hasSessionCredentials({ registered: false }), false)
  assert.equal(
    hasSessionCredentials({ registered: false, me: { id: 'paired@s.whatsapp.net' } }),
    true,
  )
})
