/// <reference types="vite/client" />
export async function importText(file: File) {
  if (file.size > 3000000) throw Error('Choose a file up to 3 MB.')
  let text = ''
  if (/\.pdf$/i.test(file.name)) {
    const [pdf, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
    pdf.GlobalWorkerOptions.workerSrc = worker.default
    const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false } as any)
    try {
      const doc = await task.promise.catch(() => {
        throw Error('Cannot open PDF. Check that it is valid and unlocked.')
      })
      if (doc.numPages > 40) throw Error('Use a PDF with up to 40 pages.')
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i)
        for (const item of (await page.getTextContent()).items)
          if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ')
        text += '\n'
        page.cleanup()
        if (text.length > 64000) throw Error('Split this document into smaller files.')
      }
    } finally {
      await task.destroy()
    }
  } else if (/\.(txt|md)$/i.test(file.name)) {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw Error('Save the file as UTF-8 text and try again.')
    }
  } else throw Error('Choose a searchable PDF, TXT or Markdown file.')
  text = text.replace(/\r\n?/g, '\n').replace(/\0/g, '').trim()
  if (!text) throw Error('No readable text. Use a searchable PDF or paste the text.')
  return text
}
