import { api } from '../../lib/ui'
import { useState, useEffect, useRef } from 'react'
import { Plus, Send, RotateCcw, MessageCircle, Pause, Play, BookOpen, Plug } from 'lucide-react'
import {
  Button,
  Fields,
  Field,
  Modal,
  Table,
  Empty,
  find,
  byDate,
  fmt,
  date,
  Badge,
} from '../../lib/ui'
import { importText } from './importText'
import { Catalog } from './Catalog'
import { Chart } from './Overview'
function Chat({ s, play, act, pending }) {
  const threads = s.conversations
    .filter((t) => (play ? t.channel === 'play' : t.channel !== 'play'))
    .sort((a, b) => b.last.localeCompare(a.last))
  const [key, K] = useState(''),
    [text, T] = useState(''),
    [search, Q] = useState('')
  const t = threads.find((t) => t.id === key) || threads[0] || {},
    person = (id) => find(s.customers, id),
    customer = person(t.customer)
  const messages = s.messages
    .filter((m) => m.thread === t.id)
    .sort((a, b) => a.date.localeCompare(b.date))
  const cart = s.carts.find((c) => c.customer === t.customer)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [messages.length, t.id])
  const send = async (text, action = '') => {
    if (text.trim() && (await act({ op: play ? 'chat' : 'reply', id: t.id, text, action }, '')))
      T('')
  }
  return (
    <div className={'panel ' + (play ? '' : 'inbox')}>
      {!play && (
        <div className="threads">
          <div className="p-3">
            <input
              placeholder="Search conversations"
              value={search}
              onChange={(e) => Q(e.target.value)}
            />
          </div>
          {threads
            .filter((x) => person(x.customer).name.toLowerCase().includes(search.toLowerCase()))
            .map((x) => (
              <button
                key={x.id}
                onClick={() => {
                  K(x.id)
                  act({ op: 'thread', id: x.id }, '')
                }}
                className={t.id === x.id ? 'active' : ''}
              >
                <b>
                  {person(x.customer).name} {x.unread ? ' •' : ''}
                </b>
                <small>{s.messages.filter((m) => m.thread === x.id).at(-1)?.text}</small>
              </button>
            ))}
        </div>
      )}
      {!play && !t.id ? (
        <Empty text="Connect Telegram to receive conversations" />
      ) : (
        <div className="min-w-0">
          <div className="row heading">
            <div>
              <h2>{play ? s.ai_settings[0]?.name || 'AI Playground' : customer.name}</h2>
              <p>
                {play
                  ? 'Test the assistant without placing real orders.'
                  : (customer.phone || customer.username || '') +
                    ' · ' +
                    (t.paused ? 'AI paused' : 'AI active')}
              </p>
            </div>
            {play ? (
              <Button variant="outline" onClick={() => act({ op: 'resetPlay' }, 'Chat reset')}>
                <RotateCcw />
                Reset
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => act({ op: 'thread', id: t.id, paused: !t.paused })}
              >
                {t.paused ? (
                  <>
                    <Play />
                    Resume AI
                  </>
                ) : (
                  <>
                    <Pause />
                    Take over
                  </>
                )}
              </Button>
            )}
          </div>
          <div className="chat" ref={ref}>
            {!messages.length && (
              <div className="empty">
                <MessageCircle />
                Start a conversation<Button onClick={() => send('Hi')}>Say hello</Button>
              </div>
            )}
            {messages.map((m, i) => (
              <div
                key={m.id}
                className={'bubble ' + ((m.role === 'customer') === play ? 'mine' : '')}
              >
                <small>
                  {m.role} ·{' '}
                  {new Date(m.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </small>
                <div className="flex gap-2 flex-wrap">
                  {m.images?.map((f) => (
                    <img key={f} src={'/api/image/' + f} />
                  ))}
                </div>
                {m.text}
                {play && m.buttons?.length > 0 && (
                  <div className="flex gap-2 mt-3 flex-wrap">
                    {m.buttons.map((b, n) => (
                      <Button
                        variant="outline"
                        key={n}
                        disabled={pending}
                        onClick={() => send(b.title, b.action)}
                      >
                        {b.title}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {pending && <p>Working…</p>}
          </div>
          <form
            className="inline p-4"
            onSubmit={(e) => {
              e.preventDefault()
              send(text)
            }}
          >
            <input
              placeholder={play ? 'Ask about your products…' : 'Reply as seller…'}
              value={text}
              onChange={(e) => T(e.target.value)}
            />
            <Button disabled={pending || !text.trim() || (t.channel === 'fixture' && !play)}>
              <Send />
              Send
            </Button>
          </form>
          {!play && (
            <div className="p-4">
              <b>Cart</b>{' '}
              {s.cart_items
                .filter((i) => i.cart === cart?.id)
                .map((i) => find(s.product_variants, i.variant).sku + ' × ' + i.quantity)
                .join(', ') || 'Empty'}
              <p>
                Orders ·{' '}
                {s.orders
                  .filter((o) => o.customer === customer.id)
                  .map((o) => o.ref + ' ' + o.status)
                  .join(', ') || 'None'}
              </p>
              {t.channel === 'fixture' && (
                <small>Demo conversation · Telegram delivery disabled</small>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
const aiFields = [
  ['name', 'Assistant name'],
  ['language', 'Preferred language', ['English', 'Sinhala', 'Tamil', 'Singlish']],
  ['greeting', 'Greeting', 'textarea'],
  ['tone', 'Tone'],
  ['strategy', 'Sales strategy'],
  ['preferences', 'Recommendation preferences'],
  ['unavailable', 'Out-of-stock message'],
  ['instructions', 'Custom instructions', 'textarea'],
  ['escalation', 'Human escalation rules'],
  ['fallback', 'Fallback message'],
  ['enabled', 'AI enabled', 'checkbox'],
]
const defaults = Object.fromEntries(aiFields.map(([k]) => [String(k), '']))
function DocumentImport({ value, limit, apply, disabled, reading, setReading }) {
  const [message, show] = useState('')
  return (
    <div className="stack">
      <label>
        Import searchable PDF, TXT or Markdown · 3 MB · up to 40 PDF pages
        <input
          type="file"
          accept=".pdf,.txt,.md"
          disabled={disabled || reading}
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            show('')
            setReading(true)
            try {
              const text = await importText(f)
              if (text.length > limit)
                throw Error(
                  'This file has ' +
                    text.length +
                    ' characters. Limit ' +
                    limit +
                    '. ' +
                    (limit === 1500
                      ? 'Put longer reference material in Knowledge Base.'
                      : 'Split the document into smaller parts.'),
                )
              if (
                value?.trim() &&
                !confirm(
                  'Replace the current text with this file? You can review it before saving.',
                )
              )
                return
              apply(text, f.name)
              show('Imported ' + f.name + '. Review the text before saving.')
            } catch (error) {
              show(error instanceof Error ? error.message : 'Could not read this file.')
            } finally {
              setReading(false)
            }
          }}
        />
      </label>
      <small role="status">
        {reading ? 'Reading file…' : message} {(value || '').length} / {limit} characters
      </small>
    </div>
  )
}
export function Seller(props) {
  const { view, act, s, pending } = props
  const [d, set] = useState<any>(
    view === 'AI Settings'
      ? { ...defaults, name: 'Assistant', language: 'English', enabled: true, ...s.ai_settings[0] }
      : {
          info: '',
          currency: 'LKR',
          pickup: false,
          ...s.settings,
          name: s.name,
          fee: (s.settings.fee || 0) / 100,
          freeAbove: (s.settings.freeAbove || 0) / 100,
        },
  )
  const [reading, setReading] = useState(false)
  const [row, R] = useState<any>(),
    [filter, F] = useState('')
  const money = (n) => fmt(n, s.settings.currency)
  const close = () => {
    if (!reading) R(null)
  }
  const submit = async (body) => {
    if (await act(body)) close()
  }
  const orders = view === 'Orders',
    docs = view === 'Knowledge Base',
    ai = view === 'AI Settings'
  if (['Products', 'Categories', 'Inventory'].includes(view)) return <Catalog {...props} />
  const orderStates = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled']
  const usage = s.token_usage.sort(byDate),
    total = (a) => a.reduce((n, u) => n + (u.total || 0), 0),
    cost = usage.reduce((n, u) => n + (u.cost || 0), 0)
  const iso = new Date().toISOString(),
    daily = Array.from({ length: 30 }, (_, i) => {
      const day = new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10)
      return { day: day.slice(5), Tokens: total(usage.filter((u) => u.date.startsWith(day))) }
    })
  const customerOrders = (id) => s.orders.filter((o) => o.customer === id)
  return (
    <>
      <div className="pagehead">
        <h1>{view}</h1>
        {docs && (
          <Button onClick={() => R({ type: 'FAQ', text: '' })}>
            <Plus />
            Add knowledge
          </Button>
        )}
      </div>
      {['Conversations', 'AI Playground'].includes(view) && (
        <Chat {...props} play={view === 'AI Playground'} />
      )}
      {(orders || view === 'Customers') && (
        <div className="panel">
          <Table
            extra={
              <select aria-label="Filter" value={filter} onChange={(e) => F(e.target.value)}>
                <option value="">All {view.toLowerCase()}</option>
                {(orders ? orderStates : ['With orders', 'No orders']).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            }
            headers={
              orders
                ? ['Order', 'Customer', 'Date', 'Status', 'Payment', 'Total', '']
                : ['Customer', 'Contact', 'Tags', 'Orders', 'Paid', 'Last seen', '']
            }
            rows={
              orders
                ? [...s.orders]
                    .sort(byDate)
                    .filter((o) => !filter || o.status === filter)
                    .map((o) => ({
                      search: o.name + ' ' + o.ref,
                      cells: [
                        o.ref,
                        o.name,
                        date(o.date),
                        <Badge>{o.status}</Badge>,
                        <Badge>{o.paid ? 'Paid' : 'Unpaid'}</Badge>,
                        money(o.total),
                        <button className="link" onClick={() => R(o)}>
                          Manage
                        </button>,
                      ],
                    }))
                : s.customers
                    .filter(
                      (c) =>
                        c.channel !== 'play' &&
                        (!filter || !!customerOrders(c.id).length === (filter === 'With orders')),
                    )
                    .sort((a, b) => b.last.localeCompare(a.last))
                    .map((c) => ({
                      search: [c.name, c.phone, c.username, c.tags].join(' '),
                      cells: [
                        c.name,
                        c.phone || c.username || '—',
                        c.tags,
                        customerOrders(c.id).length,
                        money(
                          customerOrders(c.id).reduce(
                            (n, o) => n + (o.paid && o.status !== 'Cancelled' ? o.total : 0),
                            0,
                          ),
                        ),
                        date(c.last),
                        <button className="link" onClick={() => R(c)}>
                          View
                        </button>,
                      ],
                    }))
            }
          />
          {row && (
            <Modal title={row.ref || row.name} close={close}>
              <div className="stack">
                <p>{[row.name, row.phone, row.address, row.payment].filter(Boolean).join(' · ')}</p>
                {orders ? (
                  <>
                    {row.cancelRequested && (
                      <p className="error">Customer requested cancellation</p>
                    )}
                    {s.order_items
                      .filter((i) => i.order === row.id)
                      .map((i) => (
                        <div key={i.id} className="row">
                          <span>
                            {i.name} {i.option} × {i.quantity}
                          </span>
                          {money(i.price * i.quantity)}
                        </div>
                      ))}
                    <b>Total {money(row.total)}</b>
                    <Fields
                      d={row}
                      set={R}
                      list={[
                        ['status', 'Order status', orderStates],
                        ['paid', 'Payment received', 'checkbox'],
                      ]}
                    />
                  </>
                ) : (
                  <>
                    <Fields
                      d={row}
                      set={R}
                      list={[
                        ['tags', 'Tags'],
                        ['notes', 'Private notes', 'textarea'],
                      ]}
                    />
                    <b>Order history</b>
                    {customerOrders(row.id).map((o) => (
                      <div key={o.id}>
                        {o.ref} · {o.status} · {money(o.total)}
                      </div>
                    ))}
                    <b>Messages</b>
                    {s.messages
                      .filter((m) => find(s.conversations, m.thread).customer === row.id)
                      .slice(-10)
                      .map((m) => (
                        <p key={m.id}>
                          {m.role} · {m.text}
                        </p>
                      ))}
                  </>
                )}
                <Button
                  disabled={pending}
                  onClick={() => {
                    if (row.status !== 'Cancelled' || confirm('Cancel and return units to stock?'))
                      submit({ ...row, op: orders ? 'order' : 'customer' })
                  }}
                >
                  Save changes
                </Button>
              </div>
            </Modal>
          )}
        </div>
      )}
      {(ai || view === 'Business Settings') && (
        <form
          className="panel pad stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (reading) return
            act(
              ai
                ? { ...d, op: 'ai' }
                : {
                    ...d,
                    op: 'business',
                    fee: Math.round(d.fee * 100),
                    freeAbove: Math.round(d.freeAbove * 100),
                  },
            )
          }}
        >
          {ai && (
            <div>
              <h2>Bot instructions</h2>
              <DocumentImport
                value={d.instructions}
                limit={1500}
                disabled={pending}
                reading={reading}
                setReading={setReading}
                apply={(text) => set((old) => ({ ...old, instructions: text }))}
              />
              <p>
                Set the tone and shopping advice for this store. In Custom instructions, describe
                what to ask before recommending an item. Add store policies in Knowledge Base.
              </p>
            </div>
          )}
          <Fields
            d={d}
            set={set}
            list={
              ai
                ? aiFields
                : [
                    ['name', 'Store name'],
                    ['currency', 'Currency (ISO code)'],
                    ['info', 'Business description and contact information', 'textarea'],
                    ['fee', 'Delivery fee', 'number'],
                    ['freeAbove', 'Free delivery threshold (0 disables)', 'number'],
                    ['pickup', 'Offer pickup', 'checkbox'],
                  ]
            }
          />
          <div>
            <Button disabled={pending || reading || (ai && d.instructions?.length > 1500)}>
              Save changes
            </Button>
          </div>
        </form>
      )}
      {docs && (
        <div className="panel">
          <Table
            headers={['Document', 'Type', 'Status', '']}
            rows={s.knowledge_documents.map((k) => ({
              cells: [
                k.title,
                k.type,
                <Badge>{k.status}</Badge>,
                <button className="link" onClick={() => R(k)}>
                  Edit
                </button>,
              ],
            }))}
          />
          {row && (
            <Modal title="Knowledge document" close={close}>
              <div className="stack">
                <Fields
                  d={row}
                  set={R}
                  list={[
                    ['title', 'Title'],
                    [
                      'type',
                      'Type',
                      [
                        'FAQ',
                        'Returns',
                        'Refunds',
                        'Delivery',
                        'Payment',
                        'Warranty',
                        'Size guide',
                        'Hours',
                        'Contact',
                        'Custom',
                      ],
                    ],
                    ['text', 'Content', 'textarea'],
                  ]}
                />
                <DocumentImport
                  value={row.text}
                  limit={32000}
                  disabled={pending}
                  reading={reading}
                  setReading={setReading}
                  apply={(text, title) =>
                    R((old) => old && { ...old, text, title: old.title || title })
                  }
                />
                <div className="row">
                  <Button
                    disabled={
                      pending ||
                      reading ||
                      !row.title?.trim() ||
                      !row.text?.trim() ||
                      row.text.length > 32000
                    }
                    onClick={() => submit({ ...row, op: 'document' })}
                  >
                    {pending ? 'Indexing…' : 'Save and index'}
                  </Button>
                  {row.id && (
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm('Delete document?') && submit({ op: 'delete', id: row.id })
                      }
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            </Modal>
          )}
        </div>
      )}
      {view === 'Integrations' && (
        <div className="grid2">
          <div className="panel pad stack">
            <h2 className="inline">
              <Send />
              Telegram <Badge>{s.bot?.status || 'Available'}</Badge>
            </h2>
            {s.bot && (
              <p>
                @{s.bot.username} · Last interaction {s.bot.last ? date(s.bot.last) : 'none'}{' '}
                {s.bot.error && '· Error ' + date(s.bot.error)}
              </p>
            )}
            <Field d={d} set={set} k="token" label="BotFather API token" type="password" />
            <div className="flex gap-2 flex-wrap">
              {(s.bot ? ['connect', 'test', 'disconnect'] : ['connect']).map((mode) => (
                <Button
                  key={mode}
                  disabled={pending}
                  variant={mode === 'connect' ? 'default' : 'outline'}
                  onClick={async () => {
                    if (mode === 'disconnect' && !confirm('Disconnect Telegram?')) return
                    if (
                      await act(
                        { op: 'bot', mode, token: d.token || '' },
                        mode === 'test' ? 'Connection verified' : 'Updated',
                      )
                    )
                      set({ ...d, token: '' })
                  }}
                >
                  {mode === 'connect'
                    ? s.bot
                      ? 'Reconnect'
                      : 'Connect bot'
                    : mode === 'test'
                      ? 'Test'
                      : 'Disconnect'}
                </Button>
              ))}
            </div>
          </div>
          {<WhatsApp current={s.settings.wa} pending={pending} />}
          {['Instagram', 'Messenger'].map((name) => (
            <div className="panel pad" key={name}>
              <h2 className="inline">
                <Plug />
                {name}
              </h2>
              <p>Coming soon</p>
            </div>
          ))}
        </div>
      )}
      {view === 'Token Usage' && (
        <>
          {s.balance < 5000 && (
            <p className="error pad">Low balance. Contact your platform administrator.</p>
          )}
          <div className="panel summary">
            {Object.entries({
              Remaining: s.balance,
              Allocated: s.allocated,
              Today: daily.at(-1)?.Tokens,
              'This month': total(usage.filter((u) => u.date.startsWith(iso.slice(0, 7)))),
              'Estimated USD': cost.toFixed(5),
              'Estimated LKR': (cost * s.pricing.exchange).toFixed(2),
            }).map(([k, v]: any) => (
              <div key={k}>
                {k}
                <b>{v}</b>
              </div>
            ))}
          </div>
          <div className="panel pad stack">
            <h2>Daily tokens</h2>
            <div className="plot">
              <Chart data={daily} field="Tokens" previous={false} />
            </div>
          </div>
          <div className="panel">
            <h2 className="heading">Model requests</h2>
            <Table
              headers={[
                'Time',
                'Model',
                'Status',
                'Input',
                'Cached',
                'Output',
                'Reasoning',
                'Total',
                'USD',
              ]}
              rows={usage.map((u) => ({
                cells: [
                  new Date(u.date).toLocaleString(),
                  u.model,
                  u.status,
                  u.input,
                  u.cached,
                  u.output,
                  u.reasoning,
                  u.total,
                  u.cost?.toFixed(6),
                ],
              }))}
            />
          </div>
          <div className="panel">
            <h2 className="heading">Token ledger</h2>
            <Table
              headers={['Time', 'Type', 'Reference', 'Amount']}
              rows={s.token_ledger.sort(byDate).map((l) => ({
                cells: [
                  new Date(l.date).toLocaleString(),
                  l.reason || 'Allocation',
                  l.request || '—',
                  l.amount,
                ],
              }))}
            />
          </div>
        </>
      )}
    </>
  )
}

function WhatsApp({ current, pending }) {
  const [d, set] = useState<any>({
    number: current?.number || '',
    enabled: current?.enabled ?? false,
    buttons: current?.buttons ?? true,
    min: current?.min ?? 1,
    max: current?.max ?? 3,
    allowed: current?.allowed.join('\n') || '',
    blocked: current?.blocked.join('\n') || '',
  })
  const [msg, show] = useState('')
  const [busy, wait] = useState(false)
  const numbers = (x: string) => [...new Set(x.split(/[\s,]+/).filter(Boolean))]
  async function save(pair = false, rotate = false, revoke = false) {
    if (
      pair &&
      !confirm('Replace the saved session and request a new QR? You will need your bot phone.')
    )
      return
    if (
      revoke &&
      !confirm(
        'Stop replies and clear the saved session? Also remove this device in WhatsApp if it remains listed.',
      )
    )
      return
    if (rotate && !confirm('Replace your worker key? Existing workers will stop until updated.'))
      return
    wait(true)
    try {
      const r = await api('whatsapp', {
        ...d,
        allowed: numbers(d.allowed),
        blocked: numbers(d.blocked),
        min: Number(d.min),
        max: Number(d.max),
        pair,
        revoke,
        rotate,
      })
      show(
        r.token
          ? 'Private worker settings (shown once)\nSTORE_ID=' + r.key + '\nWORKER_KEY=' + r.token
          : pair
            ? 'Waiting for the worker. Open Linked devices on your bot phone.'
            : revoke
              ? 'Session blocked. Check Linked devices on the bot phone.'
              : 'Saved',
      )
    } catch (e: any) {
      show(e.message)
    } finally {
      wait(false)
    }
  }
  const live = Date.now() - current?.seen < 100000
  return (
    <div className="panel pad stack">
      <h2 className="inline">
        <Plug /> WhatsApp{' '}
        <Badge>
          {current?.revoked
            ? 'Revoked'
            : !current?.enabled
              ? 'Disabled'
              : live
                ? current.state
                : current?.state
                  ? 'Worker offline'
                  : 'Waiting for worker'}
        </Badge>
      </h2>
      <p>
        Baileys · Unofficial connection. Use a test account. WhatsApp may restrict it. Only
        permitted direct chats get replies.
      </p>
      <Field
        d={d}
        set={set}
        k="number"
        label="Bot phone with country code"
        placeholder="+12345678900"
      />
      <Field
        d={d}
        set={set}
        k="allowed"
        type="textarea"
        label="Allowed numbers · one per line, empty blocks everyone"
      />
      <Field
        d={d}
        set={set}
        k="blocked"
        type="textarea"
        label="Blocked numbers · overrides allowed"
      />
      <div className="grid2">
        <Field d={d} set={set} k="min" label="Min delay (s)" type="number" />
        <Field d={d} set={set} k="max" label="Max delay (s)" type="number" />
      </div>
      <Field
        d={d}
        set={set}
        k="buttons"
        label="Quick replies with numbered fallback"
        type="checkbox"
      />
      <Field d={d} set={set} k="enabled" label="Enable WhatsApp" type="checkbox" />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || pending} onClick={() => save()}>
          Save WhatsApp
        </Button>
        <Button disabled={busy || !d.enabled} onClick={() => save(true)}>
          New QR &amp; link
        </Button>
        {current?.configured && (
          <Button
            variant="danger"
            disabled={busy || current.revoked}
            onClick={() => save(false, false, true)}
          >
            Revoke session
          </Button>
        )}
      </div>
      {current?.qr && current.pairUntil > Date.now() && (
        <img alt="Scan privately from WhatsApp Linked devices" src={current.qr} width={280} />
      )}
      <small>
        Sessions save automatically. On the bot phone, open WhatsApp → Linked devices → Link a
        device. Remove any old entry there if needed.
      </small>
      <details>
        <summary>Worker setup</summary>
        <p>One persistent worker per store. Only replace the key when setting up a new worker.</p>
        <Button variant="outline" disabled={busy} onClick={() => save(false, true)}>
          Generate worker key
        </Button>
      </details>
      {msg && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{msg}</p>}
    </div>
  )
}
