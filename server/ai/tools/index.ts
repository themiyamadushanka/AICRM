import { tool } from '@langchain/core/tools'
import { z } from 'zod'
import { add, get, id, check, now, type Store } from '../../db.js'
export const price = (v: any) => v.discount ?? v.price
export const fmt = (v: number, c = 'LKR') =>
  c + ' ' + (v / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const label = (v: any) => [v.colour, v.size, v.attributes].filter(Boolean).join(' · ')
export function available(s: Store, v: any) {
  const p = get(s.products, v.product)
  return v.active && p.active && (!p.category || get(s.categories, p.category).active)
}
export function images(s: Store, v: any) {
  const all = s.product_images
      .filter((i) => i.product === v.product)
      .sort((a, b) => a.position - b.position),
    exact = all.filter((i) => i.variant === v.id)
  return (
    exact.length
      ? exact
      : all.filter((i) => !i.variant && (v.colour ? i.colour === v.colour : !i.colour))
  ).map((i) => i.file)
}
export function inventory(s: Store, v: any, delta: number, reason: string) {
  check(Number.isInteger(delta) && v.stock + delta >= 0, 'Insufficient stock')
  v.stock += delta
  add(s.inventory_transactions, { variant: v.id, delta, reason, stock: v.stock })
}
export function changeStatus(s: Store, key: string, status: string) {
  const order = get(s.orders, key)
  check(
    !['Cancelled', 'Delivered'].includes(order.status) || status === order.status,
    'Order closed',
  )
  if (status === 'Cancelled' && order.status !== 'Cancelled')
    for (const line of s.order_items.filter((i) => i.order === key))
      inventory(s, get(s.product_variants, line.variant), line.quantity, 'Cancelled ' + order.ref)
  order.status = status
}
export const input = z.object({
  key: z.string().optional(),
  variant: z.string().optional(),
  quantity: z.number().int().min(1).max(999).default(1),
  query: z.string().max(1500).default(''),
  details: z
    .object({
      name: z.string().optional(),
      phone: z.string().optional(),
      address: z.string().optional(),
      delivery: z.string().optional(),
      payment: z.string().optional(),
    })
    .optional(),
})
export function commerce(s: Store, thread: any, sandbox = false) {
  const customer = get(s.customers, thread.customer)
  const cart =
    s.carts.find((c) => c.customer === customer.id) ?? add(s.carts, { customer: customer.id })
  const checkout =
    s.checkout_sessions.find((c) => c.cart === cart.id) ??
    add(s.checkout_sessions, { cart: cart.id })
  const lines = () => s.cart_items.filter((i) => i.cart === cart.id)
  const variant = (key: string) => get(s.product_variants, key)
  const find = (key: string) => get(lines(), key)
  const items = () =>
    lines().map((i) => {
      const v = variant(i.variant),
        p = get(s.products, v.product)
      return {
        ...i,
        name: p.name,
        option: label(v),
        price: price(v),
        available: available(s, v) && v.stock >= i.quantity,
      }
    })
  const subtotal = () => items().reduce((n, i) => n + i.price * i.quantity, 0)
  const fee = () =>
    checkout.delivery === 'Pickup' || (s.settings.freeAbove && subtotal() >= s.settings.freeAbove)
      ? 0
      : s.settings.fee || 0
  const summary = () => ({
    items: items(),
    subtotal: subtotal(),
    fee: fee(),
    total: subtotal() + fee(),
    currency: s.settings.currency || 'LKR',
    name: checkout.name,
    phone: checkout.phone,
    address: checkout.address,
    delivery: checkout.delivery,
    payment: checkout.payment,
  })
  const invalidate = () => {
    delete checkout.confirmation
    delete checkout.snapshot
    delete checkout.editing
    checkout.active = false
  }
  const set = (i: any, v: any, n: number) => {
    check(available(s, v) && n > 0 && n <= v.stock && n <= 999, 'Insufficient stock')
    invalidate()
    Object.assign(i, { variant: v.id, quantity: n })
    return summary()
  }
  const remove = (i: any) => {
    invalidate()
    s.cart_items = s.cart_items.filter((x) => x !== i)
    return summary()
  }
  const recentOrders = () =>
    s.orders
      .filter((o) => o.customer === customer.id)
      .sort(
        (a, b) =>
          String(b.date).localeCompare(String(a.date)) || s.orders.indexOf(b) - s.orders.indexOf(a),
      )
  const orderStatus = (order: any) => ({
    id: order.id,
    ref: order.ref,
    status: order.status,
    paid: order.paid,
    total: order.total,
    date: order.date,
    items: s.order_items
      .filter((item) => item.order === order.id)
      .map(({ name, option, quantity, price }) => ({ name, option, quantity, price })),
    payment: s.payments.find((payment) => payment.order === order.id)?.status || 'Unpaid',
  })
  const catalog = () => s.product_variants.filter((v) => available(s, v))
  const actions: Record<string, (a: any) => any> = {
    list_categories: () =>
      s.categories.filter((c) => c.active).sort((a, b) => a.position - b.position),
    list_category_products: ({ key }) =>
      catalog().filter((v) => get(s.products, v.product).category === key),
    search_products: ({ query }) =>
      catalog().filter((v) =>
        (v.search + ' ' + get(s.products, v.product).search)
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    get_product_details: ({ key }) => get(s.products, key),
    get_product_variants: ({ key }) => catalog().filter((v) => v.product === key),
    get_variant_images: ({ key }) => images(s, variant(key)),
    check_variant_stock: ({ key }) => variant(key).stock,
    compare_products: ({ query }) => query.split(',').map((k) => get(catalog(), k)),
    recommend_products: () =>
      catalog()
        .filter((v) => v.stock)
        .sort((a, b) => price(a) - price(b)),
    get_business_information: () => s.settings,
    retrieve_business_policy: ({ query }) =>
      s.knowledge_chunks.filter((c) => c.search.toLowerCase().includes(query.toLowerCase())),
    create_cart: () => cart,
    get_cart: summary,
    calculate_cart_total: subtotal,
    calculate_delivery_fee: fee,
    add_cart_item: ({ variant: key, quantity }) => {
      const v = variant(key),
        i = lines().find((l) => l.variant === key)
      check(available(s, v) && v.stock >= (i?.quantity || 0) + quantity, 'Insufficient stock')
      return set(i || add(s.cart_items, { cart: cart.id }), v, (i?.quantity || 0) + quantity)
    },
    update_cart_quantity: ({ key, quantity }) =>
      set(find(key), variant(find(key).variant), quantity),
    change_cart_variant: ({ key, variant: k }) => {
      const i = find(key)
      check(!lines().some((l) => l !== i && l.variant === k), 'Variant already in cart')
      return set(i, variant(k), i.quantity)
    },
    remove_cart_item: ({ key }) => remove(find(key)),
    clear_cart: () => {
      lines().forEach(remove)
      invalidate()
      return summary()
    },
    update_checkout_details: ({ details }) => {
      invalidate()
      Object.assign(checkout, details, { active: true })
      return checkout
    },
    prepare_order_summary: () => {
      const x = summary()
      check(x.items.length && x.items.every((i) => i.available), 'Update unavailable items')
      check(x.name && x.phone && x.address && x.payment && x.delivery, 'Missing delivery details')
      checkout.snapshot = JSON.stringify(x)
      checkout.confirmation = id()
      return x
    },
    confirm_order: ({ key }) => {
      check(
        !sandbox &&
          thread.channel !== 'play' &&
          key &&
          key === checkout.confirmation &&
          checkout.active,
        'Confirmation expired',
      )
      const x = summary()
      check(
        x.items.length &&
          x.items.every((i) => i.available) &&
          checkout.snapshot === JSON.stringify(x),
        'Cart or price changed. Restart checkout.',
      )
      const order = add(s.orders, {
        ...x,
        items: undefined,
        customer: customer.id,
        confirmation: key,
        ref: 'RL-' + id().slice(0, 8).toUpperCase(),
        status: 'Pending',
        paid: false,
      })
      for (const line of x.items) {
        inventory(s, variant(line.variant), -line.quantity, order.ref)
        add(s.order_items, { ...line, id: id(), date: now(), order: order.id })
      }
      add(s.payments, { order: order.id, status: 'Unpaid', method: x.payment, amount: x.total })
      Object.assign(customer, { name: x.name, phone: x.phone, address: x.address })
      actions.clear_cart({})
      return order
    },
    get_order_status: ({ key }) => {
      const orders = recentOrders()
      if (!key) return orders.length ? orderStatus(orders[0]) : null
      const order = orders.find((o) => o.id === key || o.ref.toLowerCase() === key.toLowerCase())
      return order ? orderStatus(order) : null
    },
    list_recent_orders: () =>
      recentOrders()
        .slice(0, 5)
        .map(({ id, ref, status, date, total, paid }) => ({ id, ref, status, date, total, paid })),
    request_order_cancellation: () => {
      const o = recentOrders()[0]
      if (o) o.cancelRequested = true
      thread.paused = true
      return o
    },
    request_human_support: () => {
      thread.paused = true
      return true
    },
  }
  const execute = (name: string, args: any = {}) => {
    const started = Date.now()
    try {
      const result = actions[name](input.parse(args))
      console.info(
        JSON.stringify({
          event: 'commerce.tool',
          name,
          ok: true,
          durationMs: Date.now() - started,
        }),
      )
      return result
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'commerce.tool',
          name,
          ok: false,
          durationMs: Date.now() - started,
        }),
      )
      throw error
    }
  }
  const tools = Object.keys(actions).map((name) =>
    tool(async (a: any) => JSON.stringify(execute(name, a)), {
      name,
      description: name.replaceAll('_', ' '),
      schema: input,
    }),
  )
  return {
    tools,
    checkout,
    lines,
    cart,
    run: execute,
  }
}
