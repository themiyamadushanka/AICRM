import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Fields, Button, Table, Badge, Modal, find } from '../../lib/ui'
export function Admin({ s, view, act, pending }) {
  const [row, R] = useState<any>(),
    [d, set] = useState<any>(view === 'Create Seller' ? { tokens: 100000 } : s.pricing),
    nav = useNavigate()
  const allocation = view === 'Token Management',
    overview = view === 'Platform Overview',
    health = view === 'System Health',
    model = view === 'Model Configuration'
  const store = (id) => find(s.sellers, id).name,
    usage = s.usage.map((u) => ({ ...u.data, name: store(u.store_id) }))
  const change = async (body) => {
    if (await act(body)) R(null)
  }
  return (
    <>
      <div className="pagehead">
        <h1>{view}</h1>
        {(overview || view === 'Sellers') && (
          <Button onClick={() => nav('/create-seller')}>Create seller</Button>
        )}
      </div>
      {(overview || health) && (
        <div className="panel summary">
          {Object.entries(
            health
              ? {
                  Database: s.local ? 'Local PostgreSQL' : 'PostgreSQL',
                  'Azure credentials': s.azure ? 'Configured' : 'Missing',
                  Embeddings: s.embeddings,
                  'Open webhook jobs': s.jobs.length,
                  'Recent AI failures': usage.filter((u) => u.status === 'Failed').length,
                }
              : {
                  'Active stores': s.sellers.filter((x) => x.status === 'Active').length,
                  'Bot connections': s.bots.length,
                  'Recent usage': usage.reduce((n, u) => n + u.total, 0),
                  'Recent estimated cost': '$' + usage.reduce((n, u) => n + u.cost, 0).toFixed(5),
                  'Open webhook jobs': s.jobs.length,
                  'Requests (latest 1,000)': usage.length,
                },
          ).map(([k, v]: any) => (
            <div key={k}>
              {k}
              <b>{v}</b>
            </div>
          ))}
        </div>
      )}
      {view === 'Create Seller' && (
        <form
          className="panel pad stack"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act({ ...d, op: 'create' }, 'Seller created')) nav('/sellers')
          }}
        >
          <Fields
            d={d}
            set={set}
            list={[
              ['name', 'Business name', 'text', true],
              ['username', 'Username', 'text', true],
              ['email', 'Email', 'email', true],
              ['password', 'Temporary password (10+ characters)', 'password', true],
              ['tokens', 'Initial tokens', 'number', true],
            ]}
          />
          <div>
            <Button disabled={pending}>Create seller</Button>
          </div>
        </form>
      )}
      {(model || view === 'Platform Settings') && (
        <div className="panel pad stack">
          <h2>{model ? 'Azure · ' + (s.model || 'Unconfigured') : 'Platform defaults'}</h2>
          <Fields
            d={d}
            set={set}
            list={
              model
                ? [
                    ['input', 'Input USD per million', 'number'],
                    ['cached', 'Cached USD per million', 'number'],
                    ['output', 'Output USD per million', 'number'],
                  ]
                : [
                    ['exchange', 'LKR per USD', 'number'],
                    ['enabled', 'Enable language model', 'checkbox'],
                  ]
            }
          />
          <div>
            <Button onClick={() => act({ ...d, op: 'pricing' })}>Save changes</Button>
          </div>
        </div>
      )}
      {(overview || view === 'Sellers' || allocation) && (
        <div className="panel">
          <Table
            headers={['Store', 'Username', 'Status', 'Allocated', 'Remaining', 'Monthly limit', '']}
            rows={s.sellers.map((x) => ({
              cells: [
                x.name,
                x.username,
                <Badge>{x.status}</Badge>,
                x.allocated,
                x.balance,
                +x.monthly || 'Unlimited',
                <button className="link" onClick={() => R({ ...x, amount: 0 })}>
                  {allocation ? 'Allocate' : 'Manage'}
                </button>,
              ],
            }))}
          />
          {row && (
            <Modal title={row.name} close={() => R(null)}>
              <div className="stack">
                <p>{row.email}</p>
                {allocation ? (
                  <>
                    <Fields
                      d={row}
                      set={R}
                      list={[
                        ['amount', 'Additional tokens', 'number'],
                        ['monthly', 'Monthly limit (0 unlimited)', 'number'],
                      ]}
                    />
                    <Button disabled={pending} onClick={() => change({ ...row, op: 'allocate' })}>
                      Save allocation
                    </Button>
                  </>
                ) : (
                  <>
                    <Fields
                      d={row}
                      set={R}
                      list={[['password', 'Temporary password', 'password']]}
                    />
                    <Button
                      disabled={pending || !row.password}
                      onClick={() => change({ op: 'reset', id: row.id, password: row.password })}
                    >
                      Reset password
                    </Button>
                    {['Active', 'Suspended', 'Archived']
                      .filter((x) => x !== row.status)
                      .map((status) => (
                        <Button
                          key={status}
                          variant="outline"
                          onClick={() =>
                            confirm('Change status to ' + status + '?') &&
                            change({ op: 'status', id: row.id, status })
                          }
                        >
                          Set {status}
                        </Button>
                      ))}
                    {row.status === 'Archived' && (
                      <Button
                        variant="danger"
                        onClick={() =>
                          confirm('Permanently delete this store and its data?') &&
                          change({ op: 'remove', id: row.id })
                        }
                      >
                        Delete store
                      </Button>
                    )}
                  </>
                )}
              </div>
            </Modal>
          )}
        </div>
      )}
      {health && (
        <div className="panel">
          <Table
            headers={['Store', 'Stage', 'Created']}
            rows={s.jobs.map((j) => ({ cells: [store(j.store_id), j.stage, j.created_at] }))}
          />
        </div>
      )}
      {view === 'AI Usage' && (
        <div className="panel">
          <Table
            headers={['Store', 'Time', 'Model', 'Status', 'Tokens', 'USD']}
            rows={usage.map((u) => ({
              cells: [
                u.name,
                new Date(u.date).toLocaleString(),
                u.model,
                u.status,
                u.total,
                u.cost?.toFixed(6),
              ],
            }))}
          />
        </div>
      )}
      {view === 'Audit Logs' && (
        <div className="panel">
          <Table
            headers={['Time', 'Store', 'Actor', 'Action']}
            rows={s.logs.map((l) => ({
              cells: [
                new Date(l.created_at).toLocaleString(),
                store(l.store_id),
                l.actor,
                l.action,
              ],
            }))}
          />
        </div>
      )}
      {view === 'Bot Connections' && (
        <div className="panel">
          <Table
            headers={['Store', 'Bot', 'Status', 'Last interaction', 'Last error']}
            rows={s.bots.map((b) => ({
              cells: [store(b.store_id), b.data.username, b.data.status, b.data.last, b.data.error],
            }))}
          />
        </div>
      )}
    </>
  )
}
