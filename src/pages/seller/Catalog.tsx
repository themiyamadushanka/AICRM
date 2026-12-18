import { useState } from 'react'
import { Plus, ArrowLeft, Archive, Trash2, ImagePlus } from 'lucide-react'
import { Button, Fields, api, find, Product, Table, Badge, Modal, byDate, fmt } from '../../lib/ui'
export const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1])
    r.onerror = reject
    r.readAsDataURL(file)
  })
function Gallery({ d, set, colour = false }) {
  const [error, E] = useState(''),
    [busy, B] = useState(false)
  const images = d.images || []
  const update = (images) => set({ ...d, images })
  return (
    <div className="stack gallery">
      <div className="flex gap-3 flex-wrap">
        {images.map((f, i) => (
          <div className="stack" style={{ width: 100, gap: 4 }} key={f.file}>
            <img src={'/api/image/' + f.file} />
            {colour && (
              <input
                aria-label="Image colour"
                placeholder="All colours"
                value={f.colour || ''}
                onChange={(e) =>
                  update(images.map((x) => (x === f ? { ...x, colour: e.target.value } : x)))
                }
              />
            )}
            <div className="row">
              <button
                type="button"
                disabled={!i}
                aria-label="Move left"
                onClick={() => {
                  const a = [...images]
                  a.splice(i, 1)
                  a.splice(i - 1, 0, f)
                  update(a)
                }}
              >
                <ArrowLeft />
              </button>
              <button
                type="button"
                aria-label="Remove image"
                onClick={() => update(images.filter((x) => x !== f))}
              >
                <Trash2 />
              </button>
            </div>
          </div>
        ))}
      </div>
      <label className="inline link cursor-pointer">
        <ImagePlus />
        {busy ? 'Uploading…' : 'Upload images'}
        <input
          className="hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          disabled={busy}
          onChange={async (e) => {
            E('')
            B(true)
            try {
              const a = [...images]
              for (const f of Array.from(e.target.files || [])) {
                if (f.size > 3000000) throw Error('Maximum 3 MB per image')
                a.push(await api('action', { op: 'upload', data: await read(f) }))
              }
              update(a)
            } catch (e: any) {
              E(e.message)
            } finally {
              B(false)
            }
          }}
        />
      </label>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
const blank = { active: true, stock: 0, images: [] }
const toMoney = (x) => ({
  ...x,
  price: Math.round(+x.price * 100),
  discount: x.discount == null || x.discount === '' ? null : Math.round(x.discount * 100),
})
const fromMoney = (x) => ({
  ...x,
  price: (x.price ?? 0) / 100,
  discount: x.discount != null ? x.discount / 100 : '',
})
function Editor({ s, type, row, close, act, pending }) {
  const isProduct = type === 'products'
  const [d, set] = useState<any>(() => ({
    ...fromMoney(row),
    active: row.active ?? true,
    images: isProduct
      ? s.product_images
          .filter((i) => i.product === row.id && !i.variant)
          .sort((a, b) => a.position - b.position)
      : row.images || [],
    variants: row.id
      ? s.product_variants
          .filter((v) => v.product === row.id)
          .map((v) => ({
            ...fromMoney(v),
            originalStock: v.stock,
            images: s.product_images
              .filter((i) => i.variant === v.id)
              .sort((a, b) => a.position - b.position),
          }))
      : [blank],
  }))
  const categories = [{ id: '', name: 'None' }, ...s.categories.filter((c) => c.id !== row.id)]
  const change = (v, i) => set({ ...d, variants: d.variants.map((x, n) => (n === i ? v : x)) })
  return (
    <Modal
      wide={isProduct}
      title={(row.id ? 'Edit ' : 'New ') + (isProduct ? 'product' : 'category')}
      close={close}
    >
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const body = isProduct
            ? {
                ...toMoney(d),
                variants: d.variants.map((v) =>
                  toMoney({
                    ...v,
                    price: v.price == null || v.price === '' ? d.price : v.price,
                    discount: v.discount ?? d.discount,
                    sku: v.sku || d.sku,
                  }),
                ),
              }
            : d
          if (await act({ ...body, op: type })) close()
        }}
      >
        <Fields
          d={d}
          set={set}
          list={[
            ['name', 'Name', 'text', true],
            isProduct
              ? ['category', 'Category', categories]
              : ['parent', 'Parent category', categories],
            ['description', 'Description', 'textarea'],
            ...(isProduct
              ? [
                  ['brand', 'Brand'],
                  ['sku', 'Base SKU'],
                  ['price', 'Base price (' + s.settings.currency + ')', 'number', true],
                  ['discount', 'Discounted price', 'number'],
                  ['material', 'Material'],
                  ['warranty', 'Warranty'],
                  ['specifications', 'Specifications'],
                  ['delivery', 'Delivery information'],
                ]
              : [['position', 'Display order', 'number']]),
            ['active', 'Active', 'checkbox'],
          ]}
        />
        <Gallery d={d} set={set} colour={isProduct} />
        {isProduct && (
          <>
            <h2>Variants</h2>
            <small>
              Each variant needs a unique SKU. Leave price blank to use the base price. Upload exact
              photos below.
            </small>
            {d.variants.map((v, i) => (
              <div key={i} className="panel pad stack">
                <div className="row">
                  <strong>Variant {i + 1}</strong>
                  {!v.id && d.variants.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove variant"
                      onClick={() => set({ ...d, variants: d.variants.filter((_, k) => i !== k) })}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
                <Fields
                  d={v}
                  set={(x) => change(x, i)}
                  list={[
                    ['colour', 'Colour'],
                    ['size', 'Size'],
                    ['sku', 'Variant SKU', 'text', d.variants.length > 1 || !d.sku],
                    ['stock', 'Quantity', 'number', true],
                    ['price', 'Variant price', 'number'],
                    ['discount', 'Discounted price', 'number'],
                    ['attributes', 'Custom attributes'],
                    ['active', 'Available', 'checkbox'],
                  ]}
                />
                <Gallery d={v} set={(x) => change(x, i)} />
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => set({ ...d, variants: [...d.variants, blank] })}
            >
              <Plus />
              Add variant
            </Button>
          </>
        )}
        <Button disabled={pending}>Save {isProduct ? 'product' : 'category'}</Button>
      </form>
    </Modal>
  )
}
export function Catalog({ s, view, act, pending }) {
  const type = view.toLowerCase(),
    isProduct = view === 'Products',
    inventory = view === 'Inventory'
  const [row, R] = useState<any>(),
    [filter, F] = useState('Active'),
    [ids, I] = useState<string[]>([]),
    [cat, C] = useState('')
  const money = (n) => fmt(n, s.settings.currency)
  return (
    <>
      <div className="pagehead">
        <h1>{view}</h1>
        {!inventory && (
          <Button onClick={() => R({})}>
            <Plus />
            Add {isProduct ? 'product' : 'category'}
          </Button>
        )}
      </div>
      {inventory ? (
        <>
          <div className="panel">
            <Table
              headers={['Product', 'Variant', 'SKU', 'Stock', '']}
              rows={s.product_variants.map((v) => {
                const p = find(s.products, v.product)
                return {
                  search: [p.name, v.colour, v.size, v.sku].join(' '),
                  cells: [
                    <Product s={s} p={p} />,
                    [v.colour, v.size].join(' '),
                    v.sku,
                    <span className={v.stock <= 5 ? 'down' : 'up'}>{v.stock} units</span>,
                    <button className="link" onClick={() => R({ ...v, reason: 'Restock' })}>
                      Adjust
                    </button>,
                  ],
                }
              })}
            />
          </div>
          <div className="panel">
            <h2 className="heading">Adjustment history</h2>
            <Table
              headers={['SKU', 'Change', 'Balance', 'Reason', 'Time']}
              rows={[...s.inventory_transactions]
                .sort(byDate)
                .map((i) => ({
                  cells: [
                    find(s.product_variants, i.variant).sku,
                    i.delta,
                    i.stock,
                    i.reason,
                    new Date(i.date).toLocaleString(),
                  ],
                }))}
            />
          </div>
          {row && (
            <Modal title={'Adjust ' + row.sku} close={() => R(null)}>
              <form
                className="stack"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (await act({ ...row, op: 'stock' })) R(null)
                }}
              >
                <Fields
                  d={row}
                  set={R}
                  list={[
                    ['delta', 'Change (+ or −)', 'number', true],
                    ['reason', 'Reason', 'text', true],
                  ]}
                />
                <Button>Save adjustment</Button>
              </form>
            </Modal>
          )}
        </>
      ) : (
        <>
          <div className="panel">
            <Table
              extra={
                <>
                  <select
                    aria-label="Status"
                    value={filter}
                    onChange={(e) => {
                      F(e.target.value)
                      I([])
                    }}
                  >
                    <option>Active</option>
                    <option>Archived</option>
                  </select>
                  {isProduct && (
                    <select aria-label="Category" value={cat} onChange={(e) => C(e.target.value)}>
                      <option value="">All categories</option>
                      {s.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {!!ids.length && (
                    <Button
                      variant="outline"
                      onClick={async () => {
                        if (
                          confirm('Update selected records?') &&
                          (await act({ op: 'archive', type, ids, active: filter !== 'Active' }))
                        )
                          I([])
                      }}
                    >
                      <Archive />
                      {filter === 'Active' ? 'Archive' : 'Restore'} ({ids.length})
                    </Button>
                  )}
                </>
              }
              headers={[
                '',
                ...(isProduct
                  ? ['Product', 'Category', 'Price', 'Stock']
                  : ['Category', 'Parent', 'Display order']),
                'Status',
                '',
              ]}
              rows={s[type]
                .filter((x) => x.active === (filter === 'Active') && (!cat || x.category === cat))
                .map((x) => {
                  const variants = s.product_variants.filter((v) => v.product === x.id && v.active)
                  return {
                    search: [x.name, x.sku, x.brand, ...variants.map((v) => v.sku)].join(' '),
                    cells: [
                      <input
                        aria-label={'Select ' + x.name}
                        type="checkbox"
                        checked={ids.includes(x.id)}
                        onChange={() =>
                          I(ids.includes(x.id) ? ids.filter((i) => i !== x.id) : [...ids, x.id])
                        }
                      />,
                      ...(isProduct
                        ? [
                            <Product p={x} s={s} />,
                            find(s.categories, x.category).name || '—',
                            money(
                              variants.length
                                ? Math.min(...variants.map((v) => v.discount ?? v.price))
                                : x.price,
                            ),
                            variants.reduce((n, v) => n + v.stock, 0),
                          ]
                        : [x.name, find(s.categories, x.parent).name || '—', x.position]),
                      <Badge>{filter}</Badge>,
                      <button className="link" onClick={() => R(x)}>
                        Edit
                      </button>,
                    ],
                  }
                })}
            />
          </div>
          {row && <Editor {...{ s, type, row, act, pending }} close={() => R(null)} />}
        </>
      )}
    </>
  )
}
