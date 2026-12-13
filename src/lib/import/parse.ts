/**
 * Lectura de extractos bancarios. Todo es código puro (sin navegador) para
 * poder probarlo: el PDF se convierte antes en una lista de trozos de texto
 * con su posición (ver pdf.ts).
 */

export interface BankRow {
  /** Fecha del movimiento (YYYY-MM-DD) */
  date: string
  /** Fecha valor, si el banco la da */
  valueDate?: string
  description: string
  /** Con signo: negativo = sale dinero de la cuenta */
  amountCents: number
  /** Saldo después del movimiento, si el banco lo da */
  balanceCents?: number
  /** Identificador del banco, si lo hay */
  externalId?: string
}

export interface ParsedStatement {
  format: 'laboral-kutxa-pdf' | 'trade-republic-csv' | 'csv'
  bankName: string
  iban?: string
  rows: BankRow[]
  /** Avisos de lectura (líneas que no se entendieron, saldos que no cuadran) */
  warnings: string[]
}

export interface PdfTextItem {
  page: number
  x: number
  y: number
  str: string
}

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/
const AMOUNT_RE = /^(-?)([\d.]+),(\d{2})\s*€$/

export function esDateToISO(s: string): string | null {
  const m = DATE_RE.exec(s.trim())
  if (!m) return null
  const [, d, mo, y] = m
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return null
  return `${y}-${mo}-${d}`
}

/** "-1.234,56 €" → -123456 */
export function esAmountToCents(s: string): number | null {
  const m = AMOUNT_RE.exec(s.trim())
  if (!m) return null
  const cents = Number(m[2].replace(/\./g, '')) * 100 + Number(m[3])
  return m[1] ? -cents : cents
}

// ---------------------------------------------------------------- Laboral Kutxa (PDF)
/**
 * PDF «Movimientos de cuenta» de Laboral Kutxa: columnas Fecha · Concepto ·
 * Importe · Saldo. Cada movimiento empieza con una fecha en la primera
 * columna; debajo pueden venir «Valor dd/mm/aaaa» y más líneas del concepto
 * (a veces en la página siguiente).
 */
export function parseLaboralKutxa(items: PdfTextItem[]): ParsedStatement {
  const warnings: string[] = []
  const all = items.filter((i) => i.str.trim() !== '')
  const iban = all.map((i) => /\((ES\d{22})\)/.exec(i.str.replace(/\s/g, ''))?.[1]).find(Boolean)

  // Columnas: posición de la cabecera
  const head = (w: string) => all.find((i) => i.str.trim() === w)
  const cConcept = head('Concepto')?.x ?? 150
  const cAmount = head('Importe')?.x ?? 390
  const headerWords = new Set(['Fecha', 'Concepto', 'Importe', 'Saldo'])

  // Orden de lectura: página, de arriba abajo, de izquierda a derecha
  const sorted = [...all].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  // Agrupa por líneas (misma página y misma altura ±2)
  const lines: PdfTextItem[][] = []
  for (const it of sorted) {
    const last = lines[lines.length - 1]
    if (last && last[0].page === it.page && Math.abs(last[0].y - it.y) <= 2) last.push(it)
    else lines.push([it])
  }

  type Draft = { date: string; valueDate?: string; concept: string[]; amount?: number; balance?: number }
  const drafts: Draft[] = []
  let started = false
  let cur: Draft | null = null

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x)
    const texts = line.map((i) => i.str.trim())
    if (texts.every((t) => headerWords.has(t))) { started = true; continue }
    if (!started) continue

    const left = line.filter((i) => i.x < cConcept - 5)
    const rest = line.filter((i) => i.x >= cConcept - 5)
    const dateItem = left.find((i) => DATE_RE.test(i.str.trim()))
    if (dateItem) {
      cur = { date: esDateToISO(dateItem.str)!, concept: [] }
      drafts.push(cur)
    }
    if (!cur) continue
    for (const i of left) {
      const v = /^Valor\s+(\d{2}\/\d{2}\/\d{4})$/.exec(i.str.trim())
      if (v) cur.valueDate = esDateToISO(v[1]) ?? undefined
    }
    for (const i of rest) {
      const t = i.str.trim()
      const cents = i.x >= cAmount - 60 ? esAmountToCents(t) : null
      if (cents !== null) {
        if (cur.amount === undefined) cur.amount = cents
        else cur.balance = cents
      } else {
        cur.concept.push(t)
      }
    }
  }

  const rows: BankRow[] = []
  for (const d of drafts) {
    if (d.amount === undefined) {
      warnings.push(`No encuentro el importe del movimiento del ${d.date} (${d.concept.join(' ') || 'sin concepto'}).`)
      continue
    }
    rows.push({
      date: d.date,
      valueDate: d.valueDate,
      description: cleanDescription(d.concept.join(' ')) || 'Sin concepto',
      amountCents: d.amount,
      balanceCents: d.balance,
    })
  }
  // El PDF viene del más nuevo al más antiguo: lo damos en orden cronológico
  rows.reverse()
  checkRunningBalance(rows, warnings)
  return { format: 'laboral-kutxa-pdf', bankName: 'Laboral Kutxa', iban, rows, warnings }
}

/** Comprueba que saldo anterior + importe = saldo (detecta lecturas erróneas) */
function checkRunningBalance(rows: BankRow[], warnings: string[]) {
  let bad = 0
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1].balanceCents
    const b = rows[i].balanceCents
    if (a === undefined || b === undefined) continue
    if (a + rows[i].amountCents !== b) bad++
  }
  if (bad) warnings.push(`En ${bad} ${bad === 1 ? 'movimiento' : 'movimientos'} el saldo no cuadra con el anterior: revisa que no falte ninguno.`)
}

export function cleanDescription(s: string) {
  return s.replace(/\s+/g, ' ').trim().slice(0, 140)
}

// ---------------------------------------------------------------- CSV
/** Separa un CSV respetando comillas. Detecta «;» o «,» como separador. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const count = (c: string) => firstLine.split(c).length
  const sep = count(';') > count(',') ? ';' : count('\t') > count(',') ? '\t' : ','
  const out: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === sep) { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((f) => f.trim() !== '')) out.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((f) => f.trim() !== '')) out.push(row)
  return out
}

/** "12.34" / "1.234,56" / "5000.000000" / "-5" → céntimos (redondeando) */
export function looseAmountToCents(s: string): number | null {
  let t = s.replace(/[\s€\u00a0]/g, '')
  if (!t) return null
  const neg = t.startsWith('-') || (t.startsWith('(') && t.endsWith(')'))
  t = t.replace(/^[-+(]|\)$/g, '')
  if (!/^\d[\d.,]*$/.test(t)) return null
  const lc = t.lastIndexOf(',')
  const ld = t.lastIndexOf('.')
  let decSep: string | null = null
  if (lc >= 0 && ld >= 0) decSep = lc > ld ? ',' : '.'
  else if (lc >= 0 || ld >= 0) {
    const sep = lc >= 0 ? ',' : '.'
    const parts = t.split(sep)
    // Un único separador es decimal salvo «1.234» (miles al estilo español)
    if (parts.length === 2 && !(sep === '.' && parts[1].length === 3)) decSep = sep
  }
  let int = t
  let dec = ''
  if (decSep) {
    const i = t.lastIndexOf(decSep)
    int = t.slice(0, i)
    dec = t.slice(i + 1)
  }
  int = int.replace(/[.,]/g, '')
  if (!/^\d*$/.test(int) || !/^\d*$/.test(dec)) return null
  const cents = Number(int || '0') * 100 + Math.round(Number(`0.${dec || '0'}`) * 100)
  return neg ? -cents : cents
}

/** Fecha de un CSV: 2026-03-13, 2026-03-13T10:00, 13/03/2026 o 13-03-2026 */
export function looseDateToISO(s: string): string | null {
  const t = s.trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** Exportación CSV de Trade Republic (Ajustes → Documentos → Exportar transacciones) */
export function parseTradeRepublic(table: string[][]): ParsedStatement {
  const [head, ...body] = table
  const col = (n: string) => head.indexOf(n)
  const c = {
    date: col('date'), type: col('type'), name: col('name'), amount: col('amount'), fee: col('fee'), tax: col('tax'),
    desc: col('description'), id: col('transaction_id'), cp: col('counterparty_name'), category: col('category'),
  }
  const warnings: string[] = []
  const rows: BankRow[] = []
  let skipped = 0
  for (const r of body) {
    const date = looseDateToISO(r[c.date] ?? '')
    const amount = looseAmountToCents(r[c.amount] ?? '')
    if (!date || amount === null) { skipped++; continue }
    const fee = looseAmountToCents(r[c.fee] ?? '') ?? 0
    const tax = looseAmountToCents(r[c.tax] ?? '') ?? 0
    const net = amount + fee + tax
    if (net === 0) continue
    const type = r[c.type] ?? ''
    let description = r[c.name] || r[c.cp] || r[c.desc] || type
    if (type === 'INTEREST_PAYMENT') description = 'Intereses Trade Republic (netos)'
    else if (/^TRANSFER_.*INBOUND/.test(type)) description = (r[c.cp] ? `Transferencia de ${r[c.cp]}` : r[c.desc]) || 'Transferencia recibida'
    else if (/^TRANSFER_.*OUTBOUND/.test(type)) description = (r[c.cp] ? `Transferencia a ${r[c.cp]}` : r[c.desc]) || 'Transferencia enviada'
    rows.push({ date, description: cleanDescription(description), amountCents: net, externalId: r[c.id] || undefined })
  }
  if (skipped) warnings.push(`${skipped} ${skipped === 1 ? 'línea no tiene' : 'líneas no tienen'} fecha o importe y no se ${skipped === 1 ? 'ha leído' : 'han leído'}.`)
  rows.sort((a, b) => a.date.localeCompare(b.date))
  return { format: 'trade-republic-csv', bankName: 'Trade Republic', rows, warnings }
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/**
 * CSV genérico (otros bancos o una hoja exportada): busca las columnas de
 * fecha, concepto e importe (o cargo/abono) por su nombre.
 */
export function parseGenericCsv(table: string[][]): ParsedStatement {
  // La cabecera puede no ser la primera fila (algunos bancos ponen datos de la cuenta antes)
  const isHeader = (r: string[]) => r.some((h) => /fecha|date/.test(norm(h))) && r.some((h) => /importe|amount|cargo|abono|debe|haber/.test(norm(h)))
  const hi = table.findIndex(isHeader)
  if (hi < 0) throw new Error('No encuentro las columnas de fecha e importe en el fichero.')
  const head = table[hi].map(norm)
  const find = (re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)))
  const cDate = find(/^fecha( (de )?(operacion|movimiento|contable))?$|^date$|fecha/, /valor/)
  const cDesc = find(/concepto|descripcion|description|detalle|movimiento|texto/, /fecha/)
  const cAmount = find(/^importe|amount|cantidad/)
  const cDebit = find(/cargo|debe|gasto/)
  const cCredit = find(/abono|haber|ingreso/)
  const cBalance = find(/saldo|balance/)
  if (cDate < 0 || (cAmount < 0 && (cDebit < 0 || cCredit < 0))) throw new Error('No encuentro las columnas de fecha e importe en el fichero.')
  const warnings: string[] = []
  const rows: BankRow[] = []
  let skipped = 0
  for (const r of table.slice(hi + 1)) {
    const date = looseDateToISO(r[cDate] ?? '')
    let amount: number | null
    if (cAmount >= 0) amount = looseAmountToCents(r[cAmount] ?? '')
    else {
      const d = looseAmountToCents(r[cDebit] ?? '') ?? 0
      const cr = looseAmountToCents(r[cCredit] ?? '') ?? 0
      amount = cr - Math.abs(d)
    }
    if (!date || amount === null || amount === 0) { skipped++; continue }
    const bal = cBalance >= 0 ? looseAmountToCents(r[cBalance] ?? '') ?? undefined : undefined
    rows.push({ date, description: cleanDescription((cDesc >= 0 ? r[cDesc] : '') || 'Sin concepto'), amountCents: amount, balanceCents: bal })
  }
  if (skipped) warnings.push(`${skipped} ${skipped === 1 ? 'línea no se ha' : 'líneas no se han'} podido leer (sin fecha o importe).`)
  // Si viene del más nuevo al más antiguo, le damos la vuelta (orden estable)
  if (rows.length > 1 && rows[0].date > rows[rows.length - 1].date) rows.reverse()
  checkRunningBalance(rows, warnings)
  return { format: 'csv', bankName: 'CSV', rows, warnings }
}

export function parseCsvStatement(text: string): ParsedStatement {
  const table = parseCsv(text)
  if (!table.length) throw new Error('El fichero está vacío.')
  const head = table[0].map((h) => h.trim())
  if (head.includes('transaction_id') && head.includes('amount') && head.includes('type')) return parseTradeRepublic(table)
  return parseGenericCsv(table)
}
