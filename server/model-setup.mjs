import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const checks = {
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
}
await mkdir('.model', { recursive: true })
for (const [path, expected] of Object.entries(checks)) {
  const r = await fetch('https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/' + path)
  if (!r.ok) throw Error('Model download failed ' + r.status)
  const buf = Buffer.from(await r.arrayBuffer())
  if (createHash('sha256').update(buf).digest('hex') !== expected)
    throw Error('Unexpected model revision')
  await writeFile('.model/' + path.split('/').at(-1), buf)
}
console.log('MiniLM installed')
