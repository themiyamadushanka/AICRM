import { ready } from '../server/perf.js'
import app from '../server/app.js'
import { getRequestListener } from '@hono/node-server'
ready()
export default getRequestListener(app.fetch)
