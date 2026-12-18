import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AreaChart,
  Area,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts'
import {
  CalendarDays,
  ChevronDown,
  Download,
  ArrowRight,
  Wallet,
  ShoppingBag,
  Users,
  MessagesSquare,
  TrendingUp,
  TrendingDown,
} from 'lucide-react'
import { Button, Table, Product, fmt, find, byDate, Badge, date, Empty } from '../../lib/ui'
const colors = ['#7158e8', '#20b897', '#f5ad43', '#659cf5', '#e583a8', '#bac0ce']
const sum = (a, k) => a.reduce((n, x) => n + Number(x[k] || 0), 0)
const compact = (n: number) =>
  Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export function Chart({ data, field, color = '#7158e8', mini = false, previous = true }) {
  const gradient = 'area' + field + (mini ? 'small' : 'big')
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart
        data={data}
        margin={
          mini
            ? { top: 4, bottom: 1, left: 0, right: 0 }
            : { top: 8, bottom: 3, left: 0, right: 16 }
        }
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={mini ? 0.23 : 0.19} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {!mini && (
          <>
            <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--border)" />
            <XAxis
              dataKey="day"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              minTickGap={25}
              fontSize={11}
              stroke="var(--muted)"
            />
            <YAxis
              width={46}
              tickFormatter={compact}
              tickLine={false}
              axisLine={false}
              fontSize={11}
              stroke="var(--muted)"
            />
            <Tooltip
              contentStyle={{
                borderRadius: 10,
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
              formatter={(v: any, key: any) => [
                Number(v).toLocaleString(),
                key === 'previous' ? 'Previous period' : field,
              ]}
            />
          </>
        )}
        {!mini && previous && (
          <Area
            dataKey="previous"
            stroke="#acb7ca"
            type="monotone"
            strokeWidth={1.8}
            strokeDasharray="5 5"
            fill="none"
            isAnimationActive={false}
          />
        )}
        <Area
          dataKey={field}
          type="monotone"
          strokeWidth={mini ? 1.8 : 2.6}
          stroke={color}
          fill={'url(#' + gradient + ')'}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}
export function Overview({ s }) {
  const [days, D] = useState(30),
    [metric, M] = useState('Revenue'),
    [gran, G] = useState('Daily')
  const money = (n) => fmt(n, s.settings.currency),
    today = new Date().setHours(0, 0, 0, 0)
  const day = (x) => Math.ceil((today - Date.parse(x.date)) / 86400000)
  const aggregate = (start, end) => {
    const between = (x) => day(x) >= start && day(x) < end
    const orders = s.orders.filter(between),
      paid = orders.filter((o) => o.paid && o.status !== 'Cancelled')
    return {
      orders,
      Revenue: sum(paid, 'total') / 100,
      Orders: orders.length,
      Customers: s.customers.filter((c) => c.channel !== 'play' && between(c)).length,
      Conversations: s.conversations.filter((t) => t.channel !== 'play' && between(t)).length,
      'AI tokens': sum(s.token_usage.filter(between), 'total'),
      cost: sum(s.token_usage.filter(between), 'cost'),
      paid,
    }
  }
  const current = aggregate(0, days),
    prior = aggregate(days, days * 2),
    orders = current.orders.sort(byDate)
  const step = gran === 'Daily' ? 1 : 7
  function series(step) {
    return Array.from({ length: Math.ceil(days / step) }, (_, i) => {
      const end = days - i * step,
        start = Math.max(0, end - step)
      return {
        ...aggregate(start, end),
        previous: aggregate(start + days, end + days)[metric],
        day: new Date(today - (end - 1) * 86400000).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }),
      }
    })
  }
  const stats = ['Revenue', 'Orders', 'Customers', 'Conversations'],
    points = series(step),
    spark = series(Math.ceil(days / 15))
  const statuses = ['Delivered', 'Confirmed', 'Pending', 'Shipped', 'Processing', 'Cancelled']
    .map((name, i) => ({
      name,
      value: orders.filter((o) => o.status === name).length,
      color: colors[i],
    }))
    .filter((x) => x.value)
  const top = s.products
    .map((p) => {
      const items = s.order_items.filter(
        (l) =>
          current.paid.some((o) => o.id === l.order) &&
          find(s.product_variants, l.variant).product === p.id,
      )
      return {
        p,
        n: sum(items, 'quantity'),
        total: items.reduce((a, i) => a + i.quantity * i.price, 0),
      }
    })
    .filter((p) => p.n)
    .sort((a, b) => b.n - a.n)
  function download() {
    const a = document.createElement('a')
    a.download = 'relay-orders-' + days + 'd.csv'
    a.href = URL.createObjectURL(
      new Blob(
        [
          [
            'Reference,Date,Status,Payment,Amount',
            ...orders.map((o) =>
              [o.ref, o.date, o.status, o.paid ? 'Paid' : 'Unpaid', o.total / 100].join(','),
            ),
          ].join('\n'),
        ],
        { type: 'text/csv' },
      ),
    )
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const low = s.product_variants.filter((v) => v.active && v.stock <= 5)
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Overview</h1>
          <p>Here’s what’s happening with your store today.</p>
        </div>
        <div className="inline actions">
          <label className="date">
            <CalendarDays />
            Last {days} days
            <ChevronDown />
            <select aria-label="Date range" value={days} onChange={(e) => D(+e.target.value)}>
              {[7, 14, 30, 90].map((n) => (
                <option value={n} key={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </label>
          <Button onClick={download}>
            <Download />
            Export
          </Button>
        </div>
      </div>
      <div className="metrics">
        {stats.map((key, i) => {
          const Icon = [Wallet, ShoppingBag, Users, MessagesSquare][i],
            diff = prior[key] ? (current[key] / prior[key] - 1) * 100 : null,
            color = colors[[0, 3, 1, 2][i]]
          return (
            <div className="panel stat" key={key}>
              <div className="inline">
                <i style={{ color, background: color + '17' }}>
                  <Icon />
                </i>
                {['Total revenue', 'Total orders', 'Customers', 'AI conversations'][i]}
              </div>
              <h2>
                {i === 0 ? (
                  <>
                    <small>{s.settings.currency}</small> {current[key].toLocaleString()}
                  </>
                ) : (
                  current[key].toLocaleString()
                )}
              </h2>
              <div className="trend">
                {diff != null ? (
                  <span className={diff < 0 ? 'down' : 'up'}>
                    {diff < 0 ? <TrendingDown /> : <TrendingUp />}
                    {Math.abs(diff).toFixed(1)}%
                  </span>
                ) : (
                  '—'
                )}
                <span>vs prior</span>
              </div>
              <div className="spark">
                <Chart field={key} color={color} data={spark} mini />
              </div>
            </div>
          )
        })}
      </div>
      <div className="charts">
        <div className="panel chart">
          <div className="row">
            <select
              aria-label="Metric"
              className="chartTitle"
              value={metric}
              onChange={(e) => M(e.target.value)}
            >
              {[...stats, 'AI tokens'].map((k) => (
                <option key={k} value={k}>
                  {k} overview
                </option>
              ))}
            </select>
            <select aria-label="Interval" value={gran} onChange={(e) => G(e.target.value)}>
              <option>Daily</option>
              <option>Weekly</option>
            </select>
          </div>
          <div className="legend">
            <span>
              <i />
              This period
            </span>
            <span>
              <i />
              Previous period
            </span>
          </div>
          <div className="plot">
            <Chart data={points} field={metric} />
          </div>
        </div>
        <div className="panel donut">
          <h2>Order status</h2>
          {orders.length ? (
            <>
              <div className="orderRing">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={statuses}
                      dataKey="value"
                      innerRadius="76%"
                      outerRadius="97%"
                      paddingAngle={2}
                      stroke="none"
                      cornerRadius={3}
                      startAngle={90}
                      endAngle={-270}
                      isAnimationActive={false}
                    >
                      {statuses.map((x) => (
                        <Cell key={x.name} fill={x.color} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div>
                  <b>{orders.length}</b>
                  <span>Total orders</span>
                </div>
              </div>
              <div className="keys">
                {statuses.map((x) => (
                  <div key={x.name}>
                    <i style={{ background: x.color }} />
                    {x.name}
                    <b>{x.value}</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Empty text="No orders in this period" />
          )}
        </div>
      </div>
      <div className="charts lower">
        <div className="panel">
          <div className="row heading">
            <h2>Recent orders</h2>
            <Link to="/orders">
              View all <ArrowRight />
            </Link>
          </div>
          <Table
            search={false}
            headers={['Order ID', 'Customer', 'Status', 'Total']}
            rows={orders
              .slice(0, 5)
              .map((o) => ({
                cells: [
                  <strong>#{o.ref}</strong>,
                  o.name,
                  <Badge>{o.status}</Badge>,
                  money(o.total),
                ],
              }))}
          />
        </div>
        <div className="panel">
          <div className="row heading">
            <h2>Top products</h2>
            <Link to="/products">
              View all <ArrowRight />
            </Link>
          </div>
          {top.length ? (
            top.slice(0, 5).map(({ p, n, total }) => (
              <div className="row best" key={p.id}>
                <Product s={s} p={p} />
                <span>{n} sold</span>
              </div>
            ))
          ) : (
            <Empty />
          )}
        </div>
      </div>
      <div className="panel summary">
        {[
          [
            'Unpaid orders',
            money(
              sum(
                orders.filter((o) => !o.paid && o.status !== 'Cancelled'),
                'total',
              ),
            ),
          ],
          ['Average paid order', money((current.Revenue * 100) / (current.paid.length || 1))],
          [
            'Conversion',
            current.Conversations
              ? (
                  (new Set(
                    orders
                      .map((o) => o.customer)
                      .filter((id) =>
                        s.conversations.some((t) => t.customer === id && day(t) < days),
                      ),
                  ).size /
                    current.Conversations) *
                  100
                ).toFixed(1) + '%'
              : '—',
          ],
          ['Tokens left', s.balance.toLocaleString()],
          ['Estimated AI cost', '$' + current.cost.toFixed(4)],
          ['Low stock', <Link to="/inventory">{low.length} variants</Link>],
        ].map(([title, value]: any) => (
          <div key={title}>
            {title}
            <b>{value}</b>
          </div>
        ))}
      </div>
    </>
  )
}
