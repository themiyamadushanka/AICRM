import { z } from 'zod'
import { add, get, check, id, store, local } from './db.js'
import { inventory } from './ai/tools/index.js'
import { embed } from './ai/retrieval/index.js'
import sharp from 'sharp'
import { supa } from './auth/index.js'
const str = z.string().trim().max(2000).default(''),
  name = z.string().trim().min(1).max(120),
  key = z.uuid().optional(),
  amount = z.coerce.number().int().min(0).max(1e10)
const photo = z.object({ file: z.uuid(), colour: str })
const base = z.object({
  id: key,
  name,
  description: str,
  active: z.boolean().default(true),
  images: z.array(photo).max(10).default([]),
})
export const category = base.extend({ position: amount.default(0), parent: str })
const priced = base
  .omit({ name: true })
  .extend({
    sku: name,
    price: amount,
    discount: amount.nullish(),
    colour: str,
    size: str,
    attributes: str,
    stock: amount.max(1e7),
  })
export const product = base.extend({
  category: str,
  brand: str,
  material: str,
  warranty: str,
  specifications: str,
  delivery: str,
  sku: str,
  price: amount.default(0),
  discount: amount.nullish(),
  variants: z.array(priced).min(1).max(100),
})
export async function upload(key: string, data: string) {
  const input = Buffer.from(data, 'base64')
  check(input.length <= 3000000, 'Maximum 3 MB')
  const image = sharp(input, { limitInputPixels: 24000000, failOn: 'error' })
  check(
    ['jpeg', 'png', 'webp'].includes((await image.metadata()).format || ''),
    'Use JPEG, PNG or WebP',
  )
  const bytes = await image
      .rotate()
      .resize({ width: 1500, withoutEnlargement: true })
      .webp()
      .toBuffer(),
    file = id()
  if (!local)
    check(
      !(
        await supa()
          .storage.from('relay-private')
          .upload(key + '/' + file + '.webp', bytes, { contentType: 'image/webp' })
      ).error,
      'Upload failed',
    )
  await store(key, async (s, q) => {
    await q('insert into files values($1,$2,$3)', [file, key, local ? bytes : null])
  })
  return file
}
export async function save(s, q, type, data) {
  const d = type === 'products' ? product.parse(data) : category.parse(data)
  const files = [...d.images, ...('variants' in d ? d.variants.flatMap((v) => v.images) : [])]
  for (const f of files)
    check(
      (await q('select id from files where id=$1 and store_id=$2', [f.file, s.id])).length,
      'Invalid image',
    )
  if ('parent' in d && d.parent) {
    let parent = d.parent
    for (let n = 0; parent; n++) {
      check(parent !== d.id && n < 20, 'Circular category')
      parent = get(s.categories, parent).parent
    }
  }
  const row = d.id ? get(s[type], d.id) : add(s[type], {})
  const key = row.id
  if (!('variants' in d)) {
    Object.assign(row, d, { id: key })
    return
  }
  if (d.category) get(s.categories, d.category)
  const { variants, images, ...p } = d
  Object.assign(row, p, {
    id: key,
    search: [p.name, p.brand, p.description, p.material, p.specifications, p.sku]
      .join(' ')
      .toLowerCase(),
  })
  await q("delete from embeddings where store_id=$1 and data->>'product'=$2", [s.id, key])
  const vector = await embed(
    row.search + ' ' + variants.map((v) => [v.colour, v.attributes].join(' ')).join(' '),
  )
  if (vector) add(s.embeddings, { product: key, vector })
  s.product_images = s.product_images.filter((i) => i.product !== key)
  images.forEach((img, position) => add(s.product_images, { ...img, product: key, position }))
  for (const v of s.product_variants.filter((v) => v.product === key))
    if (!variants.some((i) => i.id === v.id)) v.active = false
  for (const { images, stock, ...item } of variants) {
    if (item.discount != null) check(item.discount <= item.price, 'Discount exceeds price')
    const v = item.id
      ? get(s.product_variants, item.id)
      : add(s.product_variants, { product: key, stock: 0 })
    check(v.product === key, 'Invalid variant')
    if (item.id && data.variants.find((i) => i.id === item.id)?.originalStock !== undefined)
      check(
        v.stock === data.variants.find((i) => i.id === item.id).originalStock,
        'Stock changed. Reopen the product editor.',
        409,
      )
    Object.assign(v, item, {
      id: v.id,
      search: [item.colour, item.size, item.attributes, item.sku].join(' ').toLowerCase(),
    })
    if (stock !== v.stock) inventory(s, v, stock - v.stock, 'Product editor')
    images.forEach((img, position) =>
      add(s.product_images, { ...img, product: key, variant: v.id, position }),
    )
  }
}
