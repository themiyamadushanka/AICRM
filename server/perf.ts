import { AsyncLocalStorage } from 'node:async_hooks'
const started = performance.now()
let initialized = 0,
  first = true
export function ready() {
  initialized = performance.now() - started
}
const current = new AsyncLocalStorage<{ start: number; data: Record<string, any> }>()
export const metrics = () => current.getStore()?.data
export function mark(key: string, value: number) {
  const m = metrics()
  if (m) m[key] = value
}
export function elapsed() {
  const t = current.getStore()
  return t ? Math.round(performance.now() - t.start) : 0
}
export async function timed<T>(key: string, fn: () => PromiseLike<T>): Promise<T> {
  const m = metrics()
  if (!m) return fn()
  const t = performance.now()
  try {
    return await fn()
  } finally {
    const ms = Math.round(performance.now() - t)
    m[key] = (m[key] || 0) + ms
    if (['db', 'sql', 'azure', 'telegram'].includes(key)) {
      const calls = (m[key + 'Calls'] ??= [])
      calls.push(ms)
    }
  }
}
export function trace<T>(fn: () => Promise<T>) {
  const cold = first
  first = false
  const data: any = {
    cold,
    region: process.env.VERCEL_REGION || 'local',
    init: cold ? Math.round(initialized) : 0,
    azureCalls: [],
    reasoning: 0,
    embedding: 0,
    rag: 0,
  }
  return current.run({ start: performance.now(), data }, async () => {
    try {
      return await fn()
    } finally {
      data.total = elapsed()
      data.llmCount = data.azureCalls.length
      console.info('relay.latency ' + JSON.stringify(data))
    }
  })
}
