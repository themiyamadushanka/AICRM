import { store, add, query, local, env, id, now } from './db.js'
import { provision } from './auth/index.js'
import { readFileSync } from 'node:fs'
import { upload } from './catalog.js'
export async function demo() {
  if (!local || env.DEMO !== '1' || (await query('select id from profiles limit 1')).length) return
  const password = env.DEMO_PASSWORD || id()
  await provision(
    { name: 'Admin', username: 'owner', email: 'owner@example.test', password, tokens: 0 },
    'fixture',
    true,
    false,
  )
  const key = await provision(
    {
      name: 'Studio Supply',
      username: 'demo',
      email: 'demo@example.test',
      password,
      tokens: 1000000,
    },
    'fixture',
    false,
    false,
  )
  const files = await Promise.all(
    ['tee', 'shoe', 'watch', 'bag', 'hoodie'].map((k) =>
      upload(key, readFileSync('public/demo/' + k + '.jpg').toString('base64')),
    ),
  )
  await store(key, (s) => {
    s.settings = { currency: 'LKR', fee: 35000, info: 'Studio Supply · Colombo', pickup: true }
    const vs = [
      'Classic Cotton Tee',
      'Air Runner Sneakers',
      'Minimalist Watch',
      'Everyday Backpack',
      'Essential Hoodie',
    ].map((name, i) => {
      const category = add(s.categories, {
        name: ['T-shirts', 'Footwear', 'Watches', 'Bags', 'Hoodies'][i],
        active: true,
        position: i,
      })
      const p = add(s.products, {
        name,
        category: category.id,
        active: true,
        search: name.toLowerCase(),
        price: [2400, 7900, 5600, 4800, 3600][i] * 100,
      })
      const v = add(s.product_variants, {
        product: p.id,
        sku: 'ST-00' + (i + 1),
        colour: ['White', 'Red', 'Gold', 'Black', 'Grey'][i],
        size: ['L', '42', '', '', 'M'][i],
        stock: [32, 4, 12, 3, 21][i],
        active: true,
        price: p.price,
      })
      add(s.product_images, { file: files[i], variant: v.id, product: p.id, position: 0 })
      return v
    })
    let seed = 71
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const date = (d: number) => new Date(Date.now() - d * 86400000).toISOString()
    const customers = Array.from({ length: 235 }, (_, i) =>
      add(s.customers, {
        channel: 'fixture',
        name: [
          'Amaya Silva',
          'Kavindu Perera',
          'Nethmi Fernando',
          'Daniel Jay',
          'Sarah Chen',
          'Ravi Kumar',
          'Tharushi De Silva',
          'Noah James',
          'Maya Fernando',
          'Elena Lee',
        ][i % 10],
        external: 'fixture-' + i,
        date: date(Math.floor(rand() * 60)),
        last: date(i % 12),
      }),
    )
    for (let d = 59; d >= 0; d--) {
      const count = Math.max(
        1,
        Math.round(3 + rand() * 3 + Math.sin(d * 1.35) * 1.7 + (d < 30 ? (30 - d) / 9 : 0)),
      )
      for (let i = 0; i < count; i++) {
        const v = vs[Math.floor(rand() ** 1.55 * 5)],
          customer = customers[Math.floor(rand() * customers.length)],
          quantity = rand() > 0.85 ? 2 : 1,
          total = v.price * quantity
        if (customer.date > date(d)) customer.date = date(d)
        const status = [
          'Delivered',
          'Delivered',
          'Delivered',
          'Delivered',
          'Delivered',
          'Delivered',
          'Confirmed',
          'Confirmed',
          'Pending',
          'Shipped',
          'Processing',
          'Cancelled',
        ][Math.floor(rand() * 12)]
        const order = add(s.orders, {
          date: date(d),
          ref: 'RL-' + (1024 + s.orders.length),
          customer: customer.id,
          name: customer.name,
          status,
          paid: ['Delivered', 'Shipped', 'Processing'].includes(status),
          total,
          payment: 'Cash on delivery',
        })
        add(s.order_items, {
          order: order.id,
          price: v.price,
          variant: v.id,
          quantity,
          name: s.products.find((p) => p.id === v.product).name,
        })
      }
    }
    for (const [i, c] of customers.entries()) {
      const t = add(s.conversations, {
        channel: 'fixture',
        customer: c.id,
        date: date(Math.floor(rand() * 60)),
        last: c.last,
        unread: i < 3,
      })
      add(s.messages, {
        thread: t.id,
        date: c.last,
        text: [
          'Do you have the tee in white?',
          'Can I pick up my order?',
          'What’s the price of the watch?',
        ][i % 3],
        role: 'customer',
      })
      if (i >= 3)
        add(s.messages, {
          thread: t.id,
          date: c.last,
          text: [
            'Yes, we have the white tee in L.',
            'Yes, pickup is available.',
            'The Minimalist Watch is LKR 5,600.',
          ][i % 3],
          role: 'assistant',
        })
    }
  })
}
