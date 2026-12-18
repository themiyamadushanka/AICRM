import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, X, Inbox } from 'lucide-react'
import { Button } from '../components/ui/button'
export { Button }
export const fmt = (n, c = 'LKR') =>
  c + ' ' + (n / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const date = (s) =>
  new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const slug = (s) => s.toLowerCase().replaceAll(' ', '-')
export const find = (arr, id) => arr?.find((a) => a.id === id) || {}
export const byDate = (a, b) => (b.date || b.last).localeCompare(a.date || a.last)
export async function api(path: string, body?: any) {
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-relay': '1' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Request failed')
  return data
}
export function Modal({ title, close, children, wide = false }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} onCancel={close} className={wide ? 'wide' : ''}>
      <div className="row dialogTitle">
        <h2>{title}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Field({
  d,
  k,
  set,
  label = k,
  type = 'text',
  options = null as any,
  required = false,
  placeholder = '',
}) {
  const value = d[k] ?? '',
    change = (e) => set({ ...d, [k]: e.target.value })
  return (
    <label className={type === 'textarea' ? 'span' : ''}>
      <span>{label}</span>
      {options ? (
        <select required={required} value={value} onChange={change}>
          {options.map((x) => (
            <option key={x.id ?? x} value={x.id ?? x}>
              {x.name ?? x}
            </option>
          ))}
        </select>
      ) : type === 'textarea' ? (
        <textarea required={required} value={value} placeholder={placeholder} onChange={change} />
      ) : type === 'checkbox' ? (
        <input
          type="checkbox"
          checked={!!d[k]}
          onChange={(e) => set({ ...d, [k]: e.target.checked })}
        />
      ) : (
        <input
          type={type}
          step="any"
          required={required}
          placeholder={placeholder}
          value={value}
          onChange={change}
        />
      )}
    </label>
  )
}
export function Fields({ d, set, list }) {
  return (
    <div className="fields">
      {list.map((f) => {
        const [k, label, type, required] = f
        return (
          <Field
            key={k}
            {...{ k, d, set, label, required, type, options: Array.isArray(type) ? type : null }}
          />
        )
      })}
    </div>
  )
}
export function Badge({ children }: { children: any }) {
  return <span className={'badge ' + slug(String(children))}>{children}</span>
}
export function Empty({ text = 'No records yet' }) {
  return (
    <div className="empty">
      <Inbox size={28} />
      {text}
    </div>
  )
}
export function Table({ headers, rows, search = true, extra = null as any, limit = 10 }) {
  const [q, Q] = useState(''),
    [page, P] = useState(0)
  const filtered = rows.filter(
    (r) =>
      !q ||
      String(r.search ?? r.cells.filter((x) => typeof x === 'string').join(' '))
        .toLowerCase()
        .includes(q.toLowerCase()),
  )
  const p = Math.min(page, Math.max(0, Math.ceil(filtered.length / limit) - 1))
  return (
    <>
      {(search || extra) && (
        <div className="toolbar">
          {search && (
            <div className="search">
              <Search />
              <input
                placeholder="Search…"
                aria-label="Search"
                value={q}
                onChange={(e) => {
                  Q(e.target.value)
                  P(0)
                }}
              />
            </div>
          )}
          {extra}
        </div>
      )}
      {filtered.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(p * limit, p * limit + limit).map((r, i) => (
                <tr key={r.key || i}>
                  {r.cells.map((x, k) => (
                    <td key={k}>{x}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty text={q ? 'No matching records' : 'No records yet'} />
      )}
      {filtered.length > limit && (
        <div className="row pagination">
          <span>
            {p * limit + 1}–{Math.min(filtered.length, (p + 1) * limit)} of {filtered.length}
          </span>
          <div className="flex gap-3">
            <button aria-label="Previous" disabled={!p} onClick={() => P(p - 1)}>
              <ChevronLeft />
            </button>
            <button
              aria-label="Next"
              disabled={(p + 1) * limit >= filtered.length}
              onClick={() => P(p + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
      )}
    </>
  )
}
export function Product({ s, p }) {
  const file = s.product_images.find((i) => i.product === p.id)?.file
  return (
    <div className="inline">
      {file ? (
        <img className="thumb" src={'/api/image/' + file} />
      ) : (
        <div className="thumb">
          <Inbox />
        </div>
      )}
      <strong>{p.name}</strong>
    </div>
  )
}
