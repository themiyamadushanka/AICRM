import { readFile, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
const config = await readFile('.env.example', 'utf8')
await writeFile(
  '.env',
  config
    .replace('APP_SECRET=', 'APP_SECRET=' + randomBytes(32).toString('hex'))
    .replace('DEMO_PASSWORD=', 'DEMO_PASSWORD=' + randomBytes(14).toString('hex')),
  { mode: 0o600, flag: 'wx' },
)
console.log('Created .env. The local login password for demo and owner is DEMO_PASSWORD.')
