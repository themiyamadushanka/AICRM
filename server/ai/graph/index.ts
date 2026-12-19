import { timed } from '../../perf.js'
import { Annotation, StateGraph, START, END } from '@langchain/langgraph'
import { z } from 'zod'
import { store, add, get, check, now, id, type Store } from '../../db.js'
import { commerce, price, label, fmt, available } from '../tools/index.js'
import { language } from './language.js'
import { assist } from '../provider.js'
const output = z.object({
  text: z.string().min(1).max(3900),
  images: z.array(z.string()).max(10),
  buttons: z.array(z.object({ title: z.string(), action: z.string() })),
  share: z.string().optional(),
  view: z
    .enum([
      'menu',
      'cart',
      'product',
      'page',
      'checkout',
      'summary',
      'order',
      'cancelled',
      'handoff',
      'error',
    ])
    .optional(),
})
export type Reply = z.infer<typeof output>
const btn = (title: string, action = title) => ({ title, action })
const menu = [
  btn('Browse categories'),
  btn('New arrivals'),
  btn('Special offers'),
  btn('View cart'),
  btn('Order status', 'Track order'),
  btn('Contact support'),
]
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/t[ -]?shirts?/g, 'tshirt')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const has = (text: string, v: string) =>
  !!v && (' ' + norm(text) + ' ').includes(' ' + norm(v) + ' ')
// Resolve broad browsing requests without handing a partial catalog to the model.
function browse(s: Store, text: string, active: boolean) {
  const q = norm(text)
  const subject = q
    .replace(
      /^(?:(?:please|pls|can you|could you|can i|i want to|i d like to|show|send|me|see|view|browse|list|open|the|your|all|available|our|a) )+/,
      '',
    )
    .replace(/ (?:please|pls)$/, '')
  if (
    /^(?:products? |items? )?(?:cat[aeo]l[oa]g(?:ue)?s?|cat[aeo]g[oa](?:r|t)(?:y|ies)|categories|category|catogaties|product list|price list|products|items)$/.test(
      subject,
    ) ||
    /^(?:what (?:products|items|categories) (?:do you have|are available)|what do you sell|what s available)$/.test(
      q,
    )
  )
    return /^(?:products|items|product list|price list)$/.test(subject) && /\b(all|show|list|see|view|send)\b/.test(q) ? 'Browse products' : 'Browse categories'
  if (
    active ||
    !subject ||
    /^(cart|checkout|menu|shop|orders|help|support|track|new arrivals|special offers|hi|hello|start)$/.test(
      q,
    )
  )
    return ''
  if (/^(new arrivals|latest products|new products)$/.test(subject)) return 'New arrivals'
  if (/^(special offers|discounts|offers)$/.test(subject)) return 'Special offers'
  const category = s.categories.find((c) => c.active && norm(c.name) === subject)
  return category ? 'cat:' + category.id : ''
}
function sizeWords(text: string) {
  return text.replace(
    /\b(extra small|extra large|small|medium|large)\b/g,
    (word) =>
      ({ 'extra small': 'xs', 'extra large': 'xl', small: 's', medium: 'm', large: 'l' })[word]!,
  )
}
function namedProducts(s: Store, q: string) {
  const tokens = new Set(q.split(' '))
  const scored = s.products
    .filter((p) => p.active)
    .map((p) => {
      const name = norm(p.name)
      const parts = name.split(' ')
      const hits = parts.filter((w) => tokens.has(w)).length
      return {
        id: p.id,
        score: has(q, name)
          ? 100 + parts.length
          : hits >= 2 && hits >= parts.length * 0.65
            ? hits
            : 0,
      }
    })
  const best = Math.max(0, ...scored.map((p) => p.score))
  return new Set(scored.filter((p) => best && p.score === best).map((p) => p.id))
}
function editField(q: string) {
  const m = q.match(
    /^(?:(?:please|can i|i want to) )?(?:change|edit|update|new|different|use a different) (?:my |the )?(?:(?:shipping|delivery) )?(address|payment(?: method)?)$/,
  )
  return m ? (m[1] === 'address' ? 'address' : 'payment') : ''
}
const orderStatusRequest = (q: string) =>
  /^(?:(?:track|check|show|view|get) (?:my )?orders?(?: status)?|orders?(?: status)?|status (?:of )?(?:my )?orders?|where (?:is|s) (?:my )?orders?)$/.test(
    q,
  ) ||
  (/\border\b/.test(q) && /\b(status|track|where|update)\b/.test(q))
function route(text: string, action: string, active: boolean) {
  if (action || editField(norm(text)) || /^(ආයුබෝවන්|வணக்கம்)$/u.test(text.trim())) return 'direct'
  if (
    active ||
    orderStatusRequest(norm(text)) ||
    /^(hi|hey|hello|ayubowan|thanks|thank you|thanks a lot|thank you so much|ty|start|cart|checkout|track|help|support|menu|shop|categories|orders|confirm order|cancel checkout|edit details|browse categories|view cart|clear cart|new arrivals|special offers|track order|order status|contact support|continue shopping)$|^(add |give me |change |remove |clear |delete |show my cart|cancel (my )?order|compare|set quantity)/i.test(
      norm(text),
    )
  )
    return 'direct'
  return 'model'
}
export function answer(s: Store, t: any, text: string, action = '', ai: any = {}): Reply[] {
  const { run, checkout: c, lines } = commerce(s, t, t.channel === 'play'),
    settings = s.ai_settings[0] || {}
  if (!action) action = browse(s, text, !!c.active)
  const raw = action || text.trim(),
    q = norm(raw),
    currency = s.settings.currency || 'LKR',
    money = (n: number) => fmt(n, currency)
  const translate = language(t, text, settings.language, action)
  const natural =
    typeof ai.answer === 'string' &&
    !/https?:|www\.|\d|[<>]|\*\*|\b(refund|discount|confirmed|cancelled|reserved|added|in stock|sold out)\b/i.test(
      ai.answer,
    )
      ? ai.answer.trim()
      : ''
  const say = (
    text: string,
    buttons: any[] = [],
    images: string[] = [],
    share?: string,
    view?: Reply['view'],
  ) => [
    output.parse({
      text: translate(text.slice(0, 3900)),
      buttons: buttons.map((b) => ({ ...b, title: translate(b.title) })),
      images: images.slice(0, 10),
      share,
      view,
    }),
  ]
  const catalog = s.product_variants.filter((v) => available(s, v)),
    product = (v: any) => get(s.products, v.product)
  const title = (v: any) => [product(v).name, label(v)].filter(Boolean).join(' · ')
  const cart = (prefix = '', view: Reply['view'] = 'cart', page = 0) => {
    const x = run('get_cart')
    const start = Math.max(0, Math.min(page, Math.ceil(x.items.length / 8) - 1)) * 8
    return say(
      prefix +
        (x.items.length
          ? x.items
              .map(
                (i, n) =>
                  n +
                  1 +
                  '. ' +
                  i.name +
                  ' ' +
                  i.option +
                  ' × ' +
                  i.quantity +
                  ' — ' +
                  money(i.price * i.quantity) +
                  (i.available ? '' : ' (unavailable)'),
              )
              .join('\n') +
            '\nSubtotal  ' +
            money(x.subtotal)
          : 'Your cart is empty.'),
      [
        ...x.items.slice(start, start + 8).flatMap((i, index) => {
          const n = start + index
          return [
            btn('− ' + (n + 1), 'minus:' + i.id + ':' + start / 8),
            btn('+ ' + (n + 1), 'plus:' + i.id + ':' + start / 8),
            btn('Remove ' + (n + 1), 'remove:' + i.id + ':' + start / 8),
          ]
        }),
        ...(start ? [btn('Previous', 'cartpage:' + (start / 8 - 1))] : []),
        ...(start + 8 < x.items.length ? [btn('Next', 'cartpage:' + (start / 8 + 1))] : []),
        ...(x.items.length ? [btn('Checkout'), btn('Clear cart')] : []),
        btn('Continue shopping'),
      ],
      [],
      undefined,
      view,
    )
  }
  if (/^cancel (my )?order/.test(q)) {
    run('request_order_cancellation')
    return say('The team will review your cancellation request.')
  }
  if (/^(contact support|support|help|human|agent|complaint)$/.test(q) || ai.intent === 'human') {
    run('request_human_support')
    return say('I’ve asked the team to join this conversation.', [], [], undefined, 'handoff')
  }
  if (
    orderStatusRequest(q) ||
    action === 'Track order' ||
    action === 'Order status' ||
    action.startsWith('order:') ||
    ai.intent === 'track'
  ) {
    const ref = raw.match(/\bRL-[A-Z0-9]{1,32}\b/i)?.[0]
    const selected = action.startsWith('order:') ? action.slice(6) : ref
    const o = run('get_order_status', selected ? { key: selected } : {})
    const recent = run('list_recent_orders').filter((order: any) => order.id !== o?.id)
    return say(
      o
        ? [
            'Order ' + o.ref,
            ...o.items.map(
              (item: any) =>
                item.name +
                (item.option ? ' · ' + item.option : '') +
                ' × ' +
                item.quantity +
                ' — ' +
                money(item.price * item.quantity),
            ),
            'Total: ' + money(o.total),
            'Payment: ' + o.payment,
            'Status: ' + o.status,
          ].join('\n')
        : recent.length
          ? 'Please choose one of your recent orders to see its status.'
          : 'You don’t have any orders yet.',
      !selected && recent.length
        ? [
            ...(o ? [btn('Latest · ' + o.ref, 'order:' + o.id)] : []),
            ...recent.slice(0, 4).map((order: any) => btn(order.ref, 'order:' + order.id)),
          ]
        : [],
      [],
      undefined,
      'order',
    )
  }
  if (/^(hi|hey|hello|start|menu|ayubowan)$/.test(q) || /^(ආයුබෝවන්|வணக்கம்)/u.test(raw))
    return say(
      settings.greeting || 'Hi! What are you looking for today?',
      q === 'menu' ? menu : [],
      [],
      undefined,
      q === 'menu' ? 'menu' : undefined,
    )
  if (/^(thanks|thank you|thanks a lot|thank you so much|ty)$/.test(q))
    return say('You’re welcome!')
  if (!action && !c.active && ai.intent === 'chat')
    return say(natural && !/[{}]/.test(natural) ? natural : 'Could you tell me a little more about what you mean?')
  if (!action && !c.active && (ai.unavailable || !ai.intent) && /^(how (are|r) (you|u)( doing)?|how s it going|what s up|what|huh|sorry|pardon|what do you mean)$/.test(q))
    return say(/^(how|what s up)/.test(q) ? 'I’m here and happy to help! How are you?' : 'Sorry if that was unclear. What would you like me to explain?')
  if (
    action.startsWith('categories:') ||
    /^(browse categories|shop|categories|continue shopping|i don t know what to buy)$/.test(q) ||
    ai.intent === 'categories'
  ) {
    c.active = false
    delete c.confirmation
    delete c.snapshot
    delete c.editing
    const cats = run('list_categories')
    const wa = t.channel.startsWith('wa:')
    const size = wa ? 2 : 20
    const pages = Math.max(1, Math.ceil(cats.length / size))
    const page = action.startsWith('categories:')
      ? Math.max(0, Math.min(Number(action.split(':')[1]) || 0, pages - 1))
      : 0
    return say(
      cats.length
        ? wa ? 'Browse categories · ' + (page + 1) + ' / ' + pages : 'What would you like to explore?'
        : 'Browse our latest products.',
      [
        ...cats.slice(page * size, page * size + size).map((x) => btn(x.name, 'cat:' + x.id)),
        ...(wa
          ? page + 1 < pages
            ? [btn('Next', 'categories:' + (page + 1))]
            : page > 0
              ? [btn('Start again', 'categories:0')]
              : [btn('View cart')]
          : [
              ...(page > 0 ? [btn('Previous', 'categories:' + (page - 1))] : []),
              ...(page + 1 < pages ? [btn('Next', 'categories:' + (page + 1))] : []),
              btn('New arrivals'),
              btn('View cart'),
            ]),
      ],
      [],
      undefined,
      'menu',
    )
  }
  if (/^(view cart|show my cart|cart|edit cart)$/.test(q) || ai.intent === 'cart') {
    c.active = false
    delete c.confirmation
    delete c.editing
    return cart()
  }
  if (/^clear (cart|everything|my cart)$/.test(q)) {
    run('clear_cart')
    return cart()
  }
  if (q === 'cancel checkout') {
    c.active = false
    delete c.confirmation
    delete c.editing
    return t.channel === 'play'
      ? cart('Checkout cancelled.\n')
      : say(
          'Checkout cancelled. Your cart is saved. Send /cart to return to it.',
          [],
          [],
          undefined,
          'cancelled',
        )
  }
  if (action.startsWith('cartpage:')) return cart('', 'cart', Number(action.split(':')[1]))
  if (action && /^(minus|plus|remove):/.test(action)) {
    const [op, key, current] = action.split(':'),
      line = get(lines(), key),
      quantity = line.quantity + (op === 'plus' ? 1 : -1)
    if (op === 'plus' && quantity > get(s.product_variants, line.variant).stock)
      return cart(
        'There isn’t enough stock. Your quantity hasn’t changed.\n',
        'error',
        Number(current || 0),
      )
    if (op === 'remove' || !quantity) run('remove_cart_item', { key })
    else run('update_cart_quantity', { key, quantity })
    return cart('', 'cart', Number(current || 0))
  }
  const edit = editField(q)
  if (edit && !c.active)
    return say(
      'You can change the address or payment at checkout. For a placed order, please contact the shop.',
      [btn('View cart'), btn('Contact support')],
    )
  if (!edit && /^(remove|delete|change|set quantity)/.test(q)) {
    const [from, to] = q.split(' to ')
    const matches = lines().filter((l, n) => {
      const v = get(s.product_variants, l.variant)
      return (
        has(from, v.colour) ||
        has(from, product(v).name) ||
        has(from, ['first', 'second', 'third'][n]) ||
        has(from, String(n + 1))
      )
    })
    if (matches.length !== 1) return cart('Which item? Please choose its number.\n')
    const item = matches[0],
      key = item.id,
      v = get(s.product_variants, item.variant)
    if (!to && /^(remove|delete)/.test(q)) run('remove_cart_item', { key })
    else if (/^\d+$/.test(to)) run('update_cart_quantity', { key, quantity: Number(to) })
    else {
      const vs = catalog.filter(
        (x) =>
          x.product === v.product &&
          (has(to || '', x.size) || has(to || '', x.colour)) &&
          (has(to || '', x.size) || x.size === v.size) &&
          (has(to || '', x.colour) || x.colour === v.colour),
      )
      if (vs.length !== 1) return cart('Please specify the colour and size.\n')
      run('change_cart_variant', { key, variant: vs[0].id })
    }
    return cart()
  }
  if (q === 'confirm order' || action.startsWith('confirm:')) {
    if (!c.confirmation || !c.active || (action && action !== 'confirm:' + c.confirmation))
      return say(
        'Confirmation expired. Please check your cart.',
        [btn('View cart')],
        [],
        undefined,
        'error',
      )
    if (t.channel === 'play') {
      c.active = false
      delete c.confirmation
      return say('Playground checkout complete. No order was placed or stock changed.', menu)
    }
    const order = run('confirm_order', { key: c.confirmation })
    return say(
      'Order received! Reference ' + order.ref + ' · ' + money(order.total),
      [btn('Track order')],
      [],
      undefined,
      'order',
    )
  }
  if (c.active || q === 'checkout' || q === 'edit details') {
    if (!lines().length) return cart('', 'error')
    if (!run('get_cart').items.every((i) => i.available))
      return cart('Please update unavailable items.\n', 'error')
    if (q === 'edit details')
      for (const k of ['name', 'phone', 'address', 'payment', 'delivery']) delete c[k]
    const cancel = [btn('Cancel checkout')]
    const prompt = (text: string, buttons = cancel, share?: string) =>
      say(text, buttons, [], share, 'checkout')
    const payments = [btn('Cash on delivery'), btn('Manual payment')]
    const details: any = {}
    const reviewing = ['checkout', 'edit details', 'back to review'].includes(q)
    const payment =
      q === 'manual payment'
        ? 'Manual payment'
        : /^(cash on delivery|cod)$/.test(q)
          ? 'Cash on delivery'
          : ''
    if (edit || (!reviewing && c.editing)) {
      // Retain previous values until a valid replacement arrives. Revoke the
      // old confirmation even if the customer goes back without making edits.
      const field = edit || c.editing
      const back = [btn('Back to review'), ...cancel]
      if (
        field === 'address' &&
        !edit &&
        raw.length >= 4 &&
        raw.length <= 500 &&
        !payment &&
        !/^(yes|no|ok|okay|confirm|back|cancel|pickup|delivery)$/.test(q)
      ) {
        details.address = raw
      } else if (field === 'payment' && !edit && payment) {
        details.payment = payment
      } else {
        run('update_checkout_details', { details })
        c.editing = field
        return field === 'address'
          ? prompt('What’s the new delivery address?', back)
          : prompt('Which payment method would you like to use?', [...payments, ...back])
      }
    } else if (!reviewing) {
      if (['delivery', 'pickup'].includes(q) && (q === 'delivery' || s.settings.pickup))
        details.delivery = q === 'pickup' ? 'Pickup' : 'Delivery'
      else if (payment) details.payment = payment
      else if (!c.name || !c.phone) {
        const phone = raw.match(/\+?\d[\d ()-]{6,17}\d/)?.[0]
        if (phone) {
          details.phone = phone
          const [a, b] = raw.split(phone).map((x) => x.replace(/^[,\s;]+|[,\s;]+$/g, ''))
          if (a) details.name = a
          if (b) details.address = b
        } else if (!c.name && raw.length >= 2) details.name = raw.slice(0, 100)
      } else if (!c.address && raw.length >= 4) details.address = raw.slice(0, 500)
    }
    run('update_checkout_details', { details })
    if (!c.name) return prompt('What name should we use for delivery?', cancel)
    if (!c.phone) return prompt('What’s your phone number?', cancel, 'contact')
    if (!c.address) return prompt('What’s your delivery address?', cancel, 'location')
    if (!s.settings.pickup) c.delivery = 'Delivery'
    if (!c.delivery)
      return prompt('Choose a delivery method.', [btn('Delivery'), btn('Pickup'), ...cancel])
    if (!c.payment) return prompt('How would you like to pay?', [...payments, ...cancel])
    const x = run('prepare_order_summary')
    return say(
      [
        cart()[0].text,
        c.name,
        c.phone,
        'Address: ' + c.address,
        c.delivery + ' ' + money(x.fee),
        'Payment: ' + c.payment,
        'Total ' + money(x.total),
        translate('Are the address and payment method correct? Confirm or change them below.'),
      ].join('\n'),
      [
        btn('Confirm order', 'confirm:' + c.confirmation),
        btn('Change address'),
        btn('Change payment method'),
        btn('Edit details'),
        btn('Edit cart'),
        ...cancel,
      ],
      [],
      undefined,
      'summary',
    )
  }
  if (
    ai.intent === 'support' ||
    /\b(refunds?|returns?|polic(y|ies)|hours|shipping|delivery|payment|warranty|size guide)\b/.test(
      q,
    )
  ) {
    const source = ai.source === -1 ? null : ai.passages?.[ai.source] || ai.passages?.[0]
    return say(
      source ||
        s.settings.info ||
        settings.fallback ||
        'I’m not sure about that. Would you like me to get the team to check?',
      source ? [] : [btn('Contact support')],
    )
  }
  const compare = q.startsWith('compare') || ai.intent === 'compare',
    adding = /^(add|give me|buy)\b/.test(q)
  const allColours = /\ball (?:the )?colou?rs?\b/.test(q)
  const words = q + ' ' + sizeWords(q) + (allColours ? '' : ' ' + norm(ai.query || ''))
  const colours = allColours
      ? []
      : catalog.filter((v) => has(words, v.colour)).map((v) => v.colour),
    sizes = catalog.filter((v) => has(words, v.size)).map((v) => v.size)
  let found = catalog
  const recent = (t.recent || []).map((k) => catalog.find((v) => v.id === k)).filter(Boolean)
  const selected = recent.at(-1)
  const amount =
    Number(
      raw.match(/(?:under|below|less than)\s*(?:rs\.?|lkr)?\s*([\d,]+)/i)?.[1]?.replaceAll(',', ''),
    ) * 100
  const [verb, key, pageText] = action.split(':')
  let page = 0
  if (['choose', 'add'].includes(verb)) found = [get(catalog, key)]
  else if (verb === 'cat') found = run('list_category_products', { key })
  else if (verb === 'page' || verb === 'back') {
    found = (t.results || []).map((k) => catalog.find((v) => v.id === k)).filter(Boolean)
    page = Number(key)
  } else if (q === 'special offers') found = found.filter((v) => v.discount != null)
  else if (q === 'new arrivals') found = found.slice().reverse()
  else if (compare || has(q, 'both'))
    found = recent
      .slice(-2)
      .map((v) =>
        sizes.length
          ? catalog.find(
              (x) => x.product === v.product && x.colour === v.colour && sizes.includes(x.size),
            )
          : v,
      )
      .filter(Boolean)
  else {
    const terms = words
      .split(' ')
      .filter(
        (w) =>
          w.length > 2 &&
          ![
            'and',
            'show',
            'with',
            'have',
            'the',
            'you',
            'what',
            'size',
            'this',
            'that',
            'one',
            'two',
            'for',
            'add',
            'under',
            'version',
            'please',
            'colour',
            'blacklist',
            'give',
            'these',
            'other',
            'available',
            'image',
            'picture',
            'some',
            'want',
            'like',
            'can',
          ].includes(w),
      )
    const matches = found.filter((v) =>
      terms.some((w) => norm(product(v).search || product(v).name).includes(w)),
    )
    const ids = namedProducts(s, q)
    const named = found.filter((v) => ids.has(v.product))
    if (named.length) found = named
    else if (matches.length) found = matches
    else if (ai.related?.length && !selected && !colours.length && !sizes.length)
      found = found.filter((v) => ai.related.includes(v.product))
    else if (
      selected &&
      !/cheaper|recommend|gift/.test(q) &&
      (/version|this|one|size|colour|image|picture/.test(q) || colours.length || sizes.length)
    )
      found =
        adding && !colours.length && !sizes.length
          ? [selected]
          : found.filter((v) => v.product === selected.product)
    else if (
      !amount &&
      !colours.length &&
      !sizes.length &&
      !/cheaper|recommend|gift|products|all|browse/.test(q) &&
      ai.intent !== 'recommend'
    )
      found = []
    if (colours.length) found = found.filter((v) => colours.includes(v.colour))
    if (sizes.length) found = found.filter((v) => sizes.includes(v.size))
    if (
      ai.picked &&
      !/\ball\b/.test(q) &&
      !adding &&
      !compare &&
      !amount &&
      !/colours|colors|sizes|options|compare/.test(q)
    ) {
      const pick = catalog.find((v) => v.id === ai.picked)
      if (
        pick &&
        (!colours.length || colours.includes(pick.colour)) &&
        (!sizes.length || sizes.includes(pick.size)) &&
        found.includes(pick)
      )
        found = [pick]
    }
    if (amount) found = found.filter((v) => price(v) < amount)
    if (selected && q.includes('cheaper')) found = found.filter((v) => price(v) < price(selected))
    if (/cheaper|recommend|gift/.test(q) || ai.intent === 'recommend')
      found = found.filter((v) => v.stock).sort((a, b) => price(a) - price(b))
  }
  if (
    !action &&
    !adding &&
    !compare &&
    !/\b(all|options|colours|colors|sizes|browse|list)\b/.test(q) &&
    found.length > 1
  ) {
    const pick = found.find((v) => v.id === ai.picked)
    if (pick) found = [pick]
    else if (ai.intent === 'recommend' || /recommend|suggest|gift/.test(q)) {
      return say(
        'What kind of item do you have in mind, and roughly how much would you like to spend?',
      )
    }
  }
  if (!found.length && action)
    return say(
      'No matching items are available right now.',
      [btn('Browse categories'), btn('View cart')],
      [],
      undefined,
      'error',
    )
  if (!found.length)
    return say(
      settings.fallback ||
        'I couldn’t find an exact match. What style or budget do you have in mind?',
    )
  if (adding && has(q, 'both') && found.length !== 2)
    return say('Please show me the two products you want first.', [btn('Browse categories')])
  if (adding && found.length === (has(q, 'both') ? 2 : 1)) {
    const quantity = action
      ? 1
      : Number(q.match(/^(?:add|buy|give me) (\d+)\b/)?.[1] || (has(q, 'two') ? 2 : 1))
    if (
      found.some(
        (v) => v.stock < quantity + (lines().find((l) => l.variant === v.id)?.quantity || 0),
      )
    )
      return say(
        settings.unavailable || 'There isn’t enough stock.',
        [btn('New arrivals'), btn('View cart')],
        [],
        undefined,
        'error',
      )
    found.forEach((v) => run('add_cart_item', { variant: v.id, quantity }))
    return cart()
  }
  if (verb !== 'page' && verb !== 'back' && verb !== 'choose') t.results = found.map((v) => v.id)
  if (verb === 'page' || verb === 'back')
    page = Math.max(0, Math.min(page, Math.ceil(found.length / 3) - 1))
  const shown = found.slice(page * 3, page * 3 + 3)
  t.recent = Array.from(
    new Set([
      ...recent.map((v) => v.id).filter((k) => !shown.some((v) => v.id === k)),
      ...shown.map((v) => v.id),
    ]),
  ).slice(-8)
  // Keep Telegram pagination on one text message. Open the selected variant
  // separately so flipping pages never changes a previous product's photos.
  if (t.channel !== 'play' && (found.length > 3 || verb === 'page' || verb === 'back')) {
    return say(
      [
        'Products · ' + (page + 1) + ' / ' + Math.ceil(found.length / 3),
        ...shown.map(
          (v, i) => i + 1 + '. ' + title(v) + ' — ' + (v.stock ? money(price(v)) : 'Sold out'),
        ),
      ].join('\n'),
      [
        ...shown.map((v, i) =>
          btn(i + 1 + '. ' + title(v).slice(0, 48), 'choose:' + v.id + ':' + page),
        ),
        ...(page ? [btn('Previous', 'page:' + (page - 1))] : []),
        ...(found.length > (page + 1) * 3 ? [btn('Next', 'page:' + (page + 1))] : []),
        btn('View cart'),
      ],
      [],
      undefined,
      'page',
    )
  }
  return shown.flatMap((v, n) => {
    const p = product(v),
      images = run('get_variant_images', { key: v.id })
    const buttons =
      v.stock && (action || compare || shown.length > 1) ? [btn('Add to cart', 'add:' + v.id)] : []
    if (verb === 'choose' && pageText) buttons.push(btn('Back to products', 'back:' + pageText))
    if (n === shown.length - 1) {
      if (page) buttons.push(btn('Previous', 'page:' + (page - 1)))
      if (found.length > (page + 1) * 3) buttons.push(btn('Next', 'page:' + (page + 1)))
    }
    const cost = money(price(v))
    const template = ai.picked === v.id && natural.includes('{item}') && !compare ? natural : ''
    const detail = compare
      ? [p.material, p.specifications, p.warranty].filter(Boolean).join(', ')
      : p.description
    let line = template
      ? template
          .replaceAll('{item}', title(v))
          .replaceAll('{price}', cost)
          .replaceAll('{stock}', v.stock ? 'available' : 'sold out')
      : (v.stock ? title(v) + ' is ' + cost + '.' : title(v) + ' is sold out right now.') +
        (detail ? ' ' + detail.slice(0, 240) : '')
    if (template && !template.includes('{price}') && v.stock && /price|cost|much|kiyada/.test(q))
      line += ' ' + cost + '.'
    if (template && !v.stock && !template.includes('{stock}'))
      line += ' This option is sold out right now.'
    if (!images.length && /image|photo|picture|show me/.test(q))
      line += ' I don’t have a photo of this exact option yet.'
    return say(line, buttons, images, undefined, 'product')
  })
}
const State = Annotation.Root({
  ctx: Annotation<any>(),
  ai: Annotation<any>(),
  result: Annotation<Reply[]>(),
})
const graph = new StateGraph(State)
  .addNode('model', async ({ ctx }) => ({
    ai: await timed('nodeModel', () => assist(ctx.key, ctx.thread, ctx.text, ctx.lookup)).catch(
      (error) => {
        console.warn('Assistant fallback', error?.code || 'unavailable')
        return { unavailable: true }
      },
    ),
  }))
  .addNode('respond', async ({ ctx, ai }) => ({
    result: await timed('nodeRespond', () =>
      store(
        ctx.key,
        (s) => {
          const t = get(s.conversations, ctx.thread)
          if (
            t.paused ||
            t.revision !== ctx.revision ||
            (s.ai_settings[0]?.enabled === false && t.channel !== 'play')
          )
            return []
          let result: Reply[]
          const before = structuredClone({
            cart_items: s.cart_items,
            carts: s.carts,
            checkout_sessions: s.checkout_sessions,
            orders: s.orders,
            order_items: s.order_items,
            payments: s.payments,
            product_variants: s.product_variants,
            inventory_transactions: s.inventory_transactions,
          })
          try {
            result = answer(s, t, ctx.text, ctx.action, ai)
          } catch (error: any) {
            if (![400, 404].includes(error.status) && !(error instanceof z.ZodError)) throw error
            Object.assign(s, before)
            result = [
              {
                view: 'error',
                text:
                  error.status === 400
                    ? error.message
                    : 'That selection is no longer available. Please choose again.',
                buttons: [btn('View cart'), btn('Browse categories')],
                images: [],
              },
            ]
          }
          for (const r of result)
            add(s.messages, {
              thread: t.id,
              role: 'assistant',
              private: !!ctx.active || r.view === 'summary',
              ...r,
            })
          t.last = now()
          t.intent =
            ai?.intent ||
            norm(ctx.action || ctx.text)
              .split(' ')[0]
              .slice(0, 32)
          t.summary = result.map((r) => r.text.slice(0, 100)).join(' ')
          if (ctx.event) {
            const job = get(s.background_jobs, ctx.event)
            const claimed = s.callback_actions.find(
              (a) => a.id === job.callbackId && a.claim === ctx.event,
            )
            if (claimed) {
              claimed.used = true
              delete claimed.claim
            }
            job.revision = ctx.revision
            job.replies = result
            job.stage = 'sending'
          }
          return result
        },
        true,
        { event: ctx.event },
      ),
    ),
  }))
  .addConditionalEdges(
    START,
    ({ ctx }) =>
      timed('route', async () => (!requiresModel(ctx) ? ('respond' as const) : ('model' as const))),
    ['model', 'respond'],
  )
  .addEdge('model', 'respond')
  .addEdge('respond', END)
  .compile()
export async function converse(
  key: string,
  channel: string,
  external: string,
  text: string,
  action = '',
  profile: any = {},
  event = '',
) {
  const ctx = await store(key, (s) =>
    prepare(s, key, channel, external, text, action, profile, event),
  )
  return respond(ctx)
}
export function requiresModel(ctx: any) {
  return (
    !ctx.paused &&
    !ctx.filtered &&
    !ctx.browsing &&
    !ctx.exactProduct &&
    route(ctx.text, ctx.action, ctx.active) === 'model'
  )
}
export function prepare(
  s: Store,
  key: string,
  channel: string,
  external: string,
  text: string,
  action = '',
  profile: any = {},
  event = '',
) {
  let customer = s.customers.find((x) => x.channel === channel && x.external === external)
  if (!customer)
    customer = add(s.customers, {
      external,
      channel,
      name: profile.name || 'Visitor',
      username: profile.username,
    })
  customer.last = now()
  const t =
    s.conversations.find((x) => x.customer === customer.id) ??
    add(s.conversations, { customer: customer.id, channel })
  if (channel === 'play') t.paused = false
  if (event) {
    const j = get(s.background_jobs, event)
    if (j.ctx) return j.ctx
  }
  t.last = now()
  t.unread = channel !== 'play'
  t.revision = id()
  const active = s.checkout_sessions.find(
    (x) => x.cart === s.carts.find((c) => c.customer === customer.id)?.id,
  )?.active
  add(s.messages, { thread: t.id, text, role: 'customer', private: !!active })
  if (event) get(s.background_jobs, event).thread = t.id
  const context = {
    key,
    channel,
    thread: t.id,
    revision: t.revision,
    text,
    action,
    event,
    active,
    filtered:
      !action &&
      /\b(all|colours|colors|sizes|show)\b/.test(norm(text)) &&
      namedProducts(s, norm(text)).size > 0,
    browsing: !action && !!browse(s, text, !!active),
    exactProduct: s.products.some(
      (p) =>
        norm(p.name) === norm(text) &&
        norm(text).length > 2 &&
        s.product_variants.some((v) => v.product === p.id && available(s, v)),
    ),
    lookup: {
      docs: s.knowledge_chunks.length > 0,
      products: s.product_variants.filter((v) => available(s, v)).length > 8,
    },
    paused: t.paused || (channel !== 'play' && s.ai_settings[0]?.enabled === false),
  }
  if (event) get(s.background_jobs, event).ctx = context
  return context
}
export async function respond(ctx: any) {
  if (ctx.paused) return []
  const started = Date.now(),
    channel =
      ctx.channel === 'play' ? 'play' : ctx.channel.startsWith('wa:') ? 'whatsapp' : 'telegram'
  console.info(JSON.stringify({ event: 'assistant.processing', channel }))
  try {
    const result = (await graph.invoke({ ctx }, { recursionLimit: 5 })).result
    console.info(
      JSON.stringify({
        event: 'assistant.completed',
        channel,
        replies: result.length,
        durationMs: Date.now() - started,
      }),
    )
    return result
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'assistant.failed',
        channel,
        durationMs: Date.now() - started,
      }),
    )
    throw error
  }
}
