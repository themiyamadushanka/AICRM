import app from '../server/app.js'
import { getRequestListener } from '@hono/node-server'
export default getRequestListener(app.fetch)
