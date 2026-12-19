import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { BrowserRouter, Link, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  Package,
  Boxes,
  ShoppingBag,
  Users,
  MessagesSquare,
  BookOpen,
  FlaskConical,
  SlidersHorizontal,
  ChartNoAxesColumn,
  Plug,
  Settings,
  PanelLeft,
  ChevronRight,
  Sun,
  Moon,
  Bell,
  Store,
  ChevronsUpDown,
  LogOut,
  ShieldCheck,
  UserPlus,
  Activity,
  FileClock,
  Cpu,
  Coins,
  KeyRound,
  Shapes,
  CheckCircle2,
  TriangleAlert,
} from 'lucide-react'
import { api, Button, Field, slug, Modal } from './lib/ui'
import { Overview } from './pages/seller/Overview'
import { Seller } from './pages/seller/Seller'
import { Admin } from './pages/admin/Admin'
import '@fontsource-variable/inter/index.css'
import './style.css'
const groups: any = [
  [
    'Workspace',
    ['Overview', LayoutDashboard],
    ['Orders', ShoppingBag],
    ['Customers', Users],
    ['Conversations', MessagesSquare],
  ],
  ['Catalog', ['Products', Package], ['Categories', Shapes], ['Inventory', Boxes]],
  [
    'AI assistant',
    ['Knowledge Base', BookOpen],
    ['AI Playground', FlaskConical],
    ['AI Settings', SlidersHorizontal],
    ['Token Usage', ChartNoAxesColumn],
  ],
  ['Settings', ['Integrations', Plug], ['Business Settings', Settings]],
]
const admin: any = [
  [
    'Administration',
    ['Platform Overview', LayoutDashboard],
    ['Sellers', Users],
    ['Create Seller', UserPlus],
    ['Token Management', Coins],
    ['AI Usage', ChartNoAxesColumn],
    ['Model Configuration', Cpu],
    ['Bot Connections', Plug],
    ['System Health', Activity],
    ['Audit Logs', FileClock],
    ['Platform Settings', Settings],
  ],
]
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})
function Logo() {
  return (
    <div className="logo">
      <svg viewBox="0 0 34 34" width="31" height="31" fill="currentColor">
        <path d="M2 11 16 3a2 2 0 0 1 2 0l14 8-15 8z" />
        <path d="m2 17 5-2.7L17 20l10-5.7 5 2.7-15 8z" opacity=".78" />
        <path d="m2 23 5-2.7L17 26l10-5.7 5 2.7-15 8z" opacity=".55" />
      </svg>
      <b>Relay</b>
    </div>
  )
}
function Login({ reset = false }) {
  const [d, set] = useState<any>({}),
    [error, E] = useState('')
  return (
    <div className="login">
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await api(reset ? 'password' : 'login', d)
            location.assign('/')
          } catch (e: any) {
            E(e.message)
          }
        }}
      >
        <Logo />
        <h1>{reset ? 'Set a new password' : 'Sign in'}</h1>
        {!reset && <Field d={d} set={set} k="username" label="Username" required />}
        <Field
          d={d}
          set={set}
          k="password"
          type="password"
          label={reset ? 'New password · at least 10 characters' : 'Password'}
          required
        />
        {error && <p className="error">{error}</p>}
        <Button>{reset ? 'Save and sign in again' : 'Sign in'}</Button>
      </form>
    </div>
  )
}
function App() {
  const [dark, D] = useState(localStorage.theme === 'dark'),
    [collapsed, C] = useState(false),
    [menu, M] = useState(''),
    [toast, T] = useState(''),
    [pending, B] = useState(false)
  const { pathname } = useLocation(),
    nav = useNavigate()
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => T(''), 3600)
      return () => clearTimeout(t)
    }
  }, [toast])
  const user = useQuery({ queryKey: ['me'], queryFn: () => api('me') })
  const me = user.data,
    isAdmin = me?.role === 'admin',
    path = isAdmin ? 'admin' : 'store',
    list = isAdmin ? admin : groups
  const view =
    list.flatMap(([g, ...items]) => items).find(([n]) => '/' + slug(n) === pathname)?.[0] ||
    list[0][1][0]
  const data = useQuery({
    queryKey: [path],
    queryFn: () => api(path),
    enabled: !!me && !me.reset,
    refetchInterval: view === 'Integrations' ? 8000 : view === 'Conversations' ? 6000 : 60000,
  })
  const s = data.data
  async function act(body: any, message = 'Saved') {
    if (pending) return false
    B(true)
    try {
      await api(isAdmin ? 'admin' : 'action', body)
      await data.refetch()
      T(message)
      return true
    } catch (e: any) {
      T('!' + e.message)
      return false
    } finally {
      B(false)
    }
  }
  if (user.error || me?.reset || data.error?.message === 'Please sign in')
    return <Login reset={me?.reset} />
  if (data.error)
    return (
      <div className="empty">
        {data.error.message}
        <Button onClick={() => data.refetch()}>Retry</Button>
      </div>
    )
  if (!s) return <div className="skeleton" />
  const unread = s.conversations?.filter((t) => t.unread).length || 0
  const name = isAdmin ? 'Platform admin' : s.name
  return (
    <div className={'shell ' + (collapsed ? 'collapsed' : '')}>
      {collapsed && (
        <button className="shade" aria-label="Close navigation" onClick={() => C(false)} />
      )}
      <aside>
        <Logo />
        <button className="switch" onClick={() => M('Account')}>
          <i>{isAdmin ? <ShieldCheck /> : <Store />}</i>
          <b>{name}</b>
          <ChevronsUpDown />
        </button>
        <nav>
          {list.map(([g, ...items]) => (
            <section key={g}>
              <small>{g}</small>
              {items.map(([title, Icon]) => (
                <Link
                  title={title}
                  key={title}
                  to={'/' + slug(title)}
                  className={title === view ? 'active' : ''}
                  onClick={() => {
                    if (innerWidth <= 850) C(false)
                    M('')
                  }}
                >
                  <Icon />
                  <span>{title}</span>
                  {title === 'Conversations' && !!unread && <em>{unread}</em>}
                </Link>
              ))}
            </section>
          ))}
        </nav>
        <button className="account" onClick={() => M('Account')}>
          <i className="avatar">{me.username.slice(0, 2).toUpperCase()}</i>
          <span>
            <b>{me.username}</b>
            <small>{me.demo ? 'Demo workspace' : me.role}</small>
          </span>
          <ChevronsUpDown />
        </button>
      </aside>
      <main>
        <header>
          <div className="inline">
            <button aria-label="Toggle navigation" onClick={() => C(!collapsed)}>
              <PanelLeft />
            </button>
            <span className="divider" />
            <span className="muted">{isAdmin ? 'Admin' : 'Workspace'}</span>
            <ChevronRight size={14} />
            <strong>{view}</strong>
          </div>
          <div className="inline">
            <button title="Change theme" onClick={() => D(!dark)}>
              {dark ? <Sun /> : <Moon />}
            </button>
            <button
              title="Notifications"
              className={unread ? 'notify' : ''}
              onClick={() => M('Notifications')}
            >
              <Bell />
            </button>
            <span className="divider" />
            <button className="avatar" title="Account" onClick={() => M('Account')}>
              {me.username.slice(0, 2).toUpperCase()}
            </button>
          </div>
        </header>
        <article key={view}>
          {view === 'Overview' ? (
            <Overview s={s} />
          ) : isAdmin ? (
            <Admin {...{ s, view, act, pending }} />
          ) : (
            <Seller {...{ s, view, act, pending }} />
          )}
        </article>
      </main>
      {menu && (
        <Modal title={menu} close={() => M('')}>
          {menu === 'Notifications' ? (
            <div className="stack">
              {isAdmin ? (
                'Check System Health for failed requests.'
              ) : (
                <>
                  <Link to="/conversations" onClick={() => M('')}>
                    {unread} unread conversations
                  </Link>
                  <Link to="/inventory" onClick={() => M('')}>
                    {s.product_variants.filter((v) => v.stock < 6).length} low-stock variants
                  </Link>
                </>
              )}
            </div>
          ) : menu === 'Password' ? (
            <Login reset />
          ) : (
            <div className="stack">
              <b>
                {name} · {me.username}
              </b>
              <Button variant="outline" onClick={() => M('Password')}>
                <KeyRound />
                Change password
              </Button>
              <Button
                onClick={async () => {
                  await api('logout', {})
                  location.assign('/')
                }}
              >
                <LogOut />
                Sign out
              </Button>
            </div>
          )}
        </Modal>
      )}
      {toast && (
        <div
          role="status"
          className="toast"
          ref={(el) => {
            if (el) {
              el.popover = 'manual'
              el.showPopover()
            }
          }}
        >
          {toast.startsWith('!') ? <TriangleAlert /> : <CheckCircle2 />}
          {toast.replace(/^!/, '')}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
)
