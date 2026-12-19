import type { Reply } from '../../ai/graph/index.js'

export type View = {
  id: number
  group?: string
  photo: boolean
  kind?: Reply['view']
  text?: string
}
type Mode = 'UPDATE_IN_PLACE' | 'TRANSITION' | 'FINALIZE'
type Plan = { mode: Mode; replacement: Reply }
const status = (text: string): Reply => ({ text, buttons: [], images: [] })

export function plan(source: View, action: string, label: string, reply: Reply): Plan {
  const replace = (mode: Mode, replacement: Reply): Plan => ({ mode, replacement })
  const original = source.text || ''
  const keep = (line: string) =>
    original &&
    (source.photo ||
      source.kind === 'product' ||
      source.kind === 'cart' ||
      source.kind === 'order' ||
      action.startsWith('add:'))
      ? original.slice(0, (source.photo ? 1024 : 4096) - line.length - 2) + '\n\n' + line
      : line
  if (source.kind === 'summary' && reply.view === 'summary')
    return replace('UPDATE_IN_PLACE', reply)
  if (source.kind === 'checkout' && source.text === reply.text && !reply.share)
    return replace('UPDATE_IN_PLACE', reply)
  if (reply.view === 'error') {
    const text = source.photo || source.kind === 'product' ? keep(reply.text) : reply.text
    return replace('UPDATE_IN_PLACE', { ...reply, text })
  }
  if (reply.view === 'order' || reply.view === 'cancelled' || reply.view === 'handoff') {
    const summary =
      source.kind === 'summary' && reply.view === 'order'
        ? original.split('\n').slice(0, -1).join('\n')
        : ''
    const text = summary ? summary.slice(0, 3900) + '\n\n✓ ' + reply.text : '✓ ' + reply.text
    return replace('FINALIZE', { ...reply, text })
  }
  if (
    /^(plus:|minus:|remove:|cartpage:|categories:|page:|Clear cart$)/.test(action) ||
    (source.kind === 'cart' && reply.view === 'cart' && !action)
  )
    return replace('UPDATE_IN_PLACE', reply)
  const selected = label.slice(0, 80)
  const templates: Record<string, string> = {
    'View cart': "View cart selected. Here's your current shopping cart.",
    'Edit cart': 'Edit cart selected. You can change quantities below.',
    Checkout: 'Checkout selected.',
    'Change address': 'Change address selected.',
    'Change payment method': 'Change payment method selected.',
    'Back to review': 'Previous details kept.',
    'Edit details': 'Edit details selected.',
    'Continue shopping': 'Continue shopping selected.',
    'Browse categories': 'Browse categories selected.',
    'Track order': 'Track order selected.',
    Delivery: 'Delivery selected.',
    Pickup: 'Pickup selected.',
    'Cash on delivery': 'Cash on delivery selected.',
    'Manual payment': 'Manual payment selected.',
  }
  let line = templates[action] || selected + ' selected.'
  if (action.startsWith('add:') && reply.view === 'cart') line = 'Added to your cart.'
  if (!action)
    line =
      source.kind === 'menu'
        ? reply.view === 'cart'
          ? "Here's your shopping cart."
          : reply.view === 'menu'
            ? 'Browse categories selected.'
            : 'Request received.'
        : reply.view === 'cart'
          ? 'Cart updated.'
          : source.kind === 'cart'
            ? 'Checkout selected.'
            : 'Details received.'
  if (!action && source.kind === 'summary' && reply.view === 'checkout')
    line = 'Review paused while you update your details.'
  if (label !== action && !action.includes(':') && action) line = selected
  return replace('TRANSITION', status(keep('✓ ' + line)))
}

// Typed responses can resolve a prompt too. Only reuse the message when
// its current purpose matches the new result.
export function delivery(
  previous: View[],
  clicked: View | undefined,
  action: string,
  label: string,
  replies: Reply[],
) {
  const first = replies[0]
  const source =
    clicked ||
    (first &&
      previous.find(
        (v) =>
          v.kind === 'menu' ||
          (v.kind === 'cart' && ['cart', 'checkout', 'summary'].includes(first.view || '')) ||
          (['summary', 'checkout'].includes(v.kind || '') &&
            ['order', 'cancelled', 'checkout', 'summary', 'cart', 'error', 'handoff'].includes(
              first.view || '',
            )),
      ))
  const change = source && first ? plan(source, action, label, first) : undefined
  const steps: { reply: Reply; target?: View }[] = []
  if (change) steps.push({ reply: change.replacement, target: source })
  if (!change || change.mode === 'TRANSITION') steps.push(...replies.map((reply) => ({ reply })))
  return { steps, source }
}

// Telegram rejects edits with an unchanged body and identical controls.
// A retry after a lost acknowledgement may already have applied the edit.
export function editPayload(
  chat: string,
  source: View,
  text: string | undefined,
  keyboard: any[][],
) {
  const data = { chat_id: chat, message_id: source.id, reply_markup: { inline_keyboard: keyboard } }
  if (text === undefined || source.text === text) return { method: 'editMessageReplyMarkup', data }
  if (source.photo)
    return { method: 'editMessageCaption', data: { ...data, caption: text.slice(0, 1024) } }
  return { method: 'editMessageText', data: { ...data, text } }
}

export function rows(buttons: { text: string; callback_data: string }[], reply: Reply) {
  const result: (typeof buttons)[] = []
  for (let i = 0; i < buttons.length;) {
    const count = reply.buttons[i].action.startsWith('minus:')
      ? 3
      : reply.buttons[i].title === 'Previous' && reply.buttons[i + 1]?.title === 'Next'
        ? 2
        : 1
    result.push(buttons.slice(i, i + count))
    i += count
  }
  return result
}
