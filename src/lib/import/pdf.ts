import type { PdfTextItem } from './parse'

/**
 * Saca el texto de un PDF con su posición en la página. pdf.js solo se
 * descarga cuando se importa un PDF (no pesa en el arranque de la app).
 * Se usa la versión «legacy», que funciona también en iPhone algo antiguos.
 */
export async function extractPdfItems(data: ArrayBuffer): Promise<PdfTextItem[]> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(data) })
  const doc = await task.promise
  try {
    const out: PdfTextItem[] = []
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const tc = await page.getTextContent()
      for (const it of tc.items) {
        if (!('str' in it) || !it.str.trim()) continue
        out.push({ page: p, x: it.transform[4], y: it.transform[5], str: it.str })
      }
    }
    return out
  } finally {
    await task.destroy()
  }
}
