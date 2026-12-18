import 'dotenv/config'
import { createServer } from 'vite'
import { createServer as http } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import app from './app.js'
import { demo } from './demo.js'
process.env.LOCAL_DEV = '1'
await demo()
const api = getRequestListener(app.fetch)
const server = http((req, res) =>
  req.url?.startsWith('/api/') ? api(req, res) : vite.middlewares(req, res),
)
const vite = await createServer({
  server: { middlewareMode: true, hmr: { server } },
  appType: 'spa',
})
server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log('Relay ready'))
