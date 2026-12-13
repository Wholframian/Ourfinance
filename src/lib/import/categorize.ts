/**
 * Categorización automática de un extracto y detección de duplicados.
 * Aprende de lo que ya hay en la app: si un concepto igual (o muy parecido)
 * ya se apuntó antes, se propone lo mismo (tipo, categoría y cuenta de
 * destino). Si no, se aplican unas reglas sencillas por palabras clave.
 */
import type { Account, Category, TransactionType, Visibility } from '../types'
import type { BankRow } from './parse'

export interface HistoryTx {
  id: string
  type: TransactionType
  amount_cents: number
  occurred_on: string
  description: string
  category_id: string | null
  subcategory_id: string | null
  account_id: string | null
  to_account_id: string | null
  paid_by: string | null
  tags: string[]
}

export type SuggestionSource = 'history' | 'similar' | 'other-account' | 'rule' | 'usual' | 'none'

export interface Suggestion {
  type: TransactionType
  category_id: string | null
  subcategory_id: string | null
  /** Cuenta contraria en transferencias, inversiones y aportaciones */
  other_account_id: string | null
  /** Solo para aportaciones sin cuenta de origen (quién aporta) */
  paid_by: string | null
  source: SuggestionSource
  /** Ejemplo del historial en el que se basa */
  basedOn?: { description: string; occurred_on: string }
}

export interface Duplicate {
  kind: 'exists' | 'maybe'
  tx: HistoryTx
}

// ---------------------------------------------------------------- Texto
const STOP = new Set(['rbo', 'bizum', 'transferencia', 'traspaso', 'trapaso', 'compra', 'pago', 'envio', 'sin', 'ingreso', 'recibo',
  'cuenta', 'de', 'del', 'la', 'el', 'a', 'en', 'con', 'por', 'y', 'tarjeta', 'transfer', 'from', 'to', 'sl', 'sa', 'slu'])

export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .split(' ').filter((w) => w && !/\d/.test(w)).join(' ')
}

/** Claves de parecido, de más a menos exacta */
export function similarityKeys(s: string): string[] {
  const words = normalizeText(s).split(' ').filter(Boolean)
  const keys: string[] = []
  if (words.length >= 2) keys.push(words.slice(0, 2).join(' '))
  const strong = words.filter((w) => !STOP.has(w) && w.length >= 4)
  if (strong.length) keys.push(`~${strong[0]}`)
  return keys
}

// ---------------------------------------------------------------- Efecto en una cuenta
/** Lo que entra (+) o sale (−) de la cuenta con este movimiento */
export function effectOn(tx: Pick<HistoryTx, 'type' | 'account_id' | 'to_account_id' | 'amount_cents'>, accountId: string) {
  if (tx.to_account_id === accountId) return tx.amount_cents
  if (tx.account_id === accountId) return tx.type === 'income' || tx.type === 'refund' ? tx.amount_cents : -tx.amount_cents
  return 0
}

/** Tipos posibles según el dinero entre o salga de la cuenta */
export function typesFor(direction: 'in' | 'out'): TransactionType[] {
  return direction === 'in'
    ? ['income', 'refund', 'transfer', 'investment', 'contribution']
    : ['expense', 'transfer', 'investment', 'contribution']
}

// ---------------------------------------------------------------- Sugerencias
type Candidate = Omit<Suggestion, 'source' | 'basedOn'> & { tx: HistoryTx }

function signature(c: Candidate) {
  return [c.type, c.category_id, c.subcategory_id, c.other_account_id, c.paid_by].join('|')
}

/** Elige la propuesta más repetida; pesa más si coincide el importe y si es reciente */
function pick(cands: Candidate[], amount: number): Candidate | null {
  if (!cands.length) return null
  const score = new Map<string, { s: number; c: Candidate }>()
  for (const c of cands) {
    const k = signature(c)
    const add = 1 + (c.tx.amount_cents === amount ? 4 : 0) + (c.tx.occurred_on >= '2026-01-01' ? 0.25 : 0)
    const cur = score.get(k)
    if (!cur) score.set(k, { s: add, c })
    else {
      cur.s += add
      if (c.tx.occurred_on > cur.c.tx.occurred_on) cur.c = c
    }
  }
  return [...score.values()].sort((a, b) => b.s - a.s)[0].c
}

export interface Context {
  accountId: string
  accounts: Pick<Account, 'id' | 'name' | 'kind' | 'visibility' | 'owner_id' | 'institution' | 'is_archived'>[]
  categories: Pick<Category, 'id' | 'name' | 'parent_id' | 'kind' | 'is_archived'>[]
  history: HistoryTx[]
}

export function buildSuggester(ctx: Context) {
  const { accountId } = ctx
  // Índices del historial
  const same = new Map<string, Candidate[]>() // misma cuenta, por concepto exacto
  const sameSim = new Map<string, Candidate[]>() // misma cuenta, por parecido
  const other = new Map<string, Candidate[]>() // otras cuentas (solo gastos e ingresos)
  const push = (m: Map<string, Candidate[]>, k: string, c: Candidate) => {
    const l = m.get(k)
    if (l) l.push(c)
    else m.set(k, [c])
  }
  for (const tx of ctx.history) {
    const key = normalizeText(tx.description)
    if (!key) continue
    const eff = effectOn(tx, accountId)
    if (eff !== 0) {
      const dir = eff > 0 ? 'in' : 'out'
      const c: Candidate = {
        tx,
        type: tx.type,
        category_id: tx.category_id,
        subcategory_id: tx.subcategory_id,
        other_account_id: tx.account_id === accountId ? tx.to_account_id : tx.account_id,
        paid_by: tx.type === 'contribution' && !tx.account_id ? tx.paid_by : null,
      }
      push(same, `${dir}|${key}`, c)
      for (const k of similarityKeys(tx.description)) push(sameSim, `${dir}|${k}`, c)
    } else if (tx.type === 'expense' || tx.type === 'income' || tx.type === 'refund') {
      const dir = tx.type === 'expense' ? 'out' : 'in'
      const c: Candidate = { tx, type: tx.type, category_id: tx.category_id, subcategory_id: tx.subcategory_id, other_account_id: null, paid_by: null }
      push(other, `${dir}|${key}`, c)
      for (const k of similarityKeys(tx.description)) push(other, `${dir}|${k}`, c)
    }
  }

  // Lo más habitual cuando entra dinero sin pistas (p. ej. bizums de amigos que
  // te devuelven su parte): solo si es claramente lo más frecuente
  const usualIn = (() => {
    const small = [...same.entries()].filter(([k]) => k.startsWith('in|')).flatMap(([, l]) => l)
      .filter((c) => c.tx.amount_cents < 30_000 && (c.type === 'refund' || c.type === 'income'))
    if (small.length < 5) return null
    const counts = new Map<string, { n: number; c: Candidate }>()
    for (const c of small) {
      const k = signature(c)
      const cur = counts.get(k)
      if (cur) cur.n++
      else counts.set(k, { n: 1, c })
    }
    const top = [...counts.values()].sort((a, b) => b.n - a.n)[0]
    return top.n / small.length >= 0.5 ? top.c : null
  })()

  const rule = makeRules(ctx)

  return function suggest(row: BankRow): Suggestion {
    const dir = row.amountCents >= 0 ? 'in' : 'out'
    const amount = Math.abs(row.amountCents)
    const key = normalizeText(row.description)
    const asSuggestion = (c: Candidate | null, source: SuggestionSource): Suggestion | null => c && {
      type: c.type, category_id: c.category_id, subcategory_id: c.subcategory_id, other_account_id: c.other_account_id,
      paid_by: c.paid_by, source, basedOn: { description: c.tx.description, occurred_on: c.tx.occurred_on },
    }
    if (key) {
      const exact = asSuggestion(pick(same.get(`${dir}|${key}`) ?? [], amount), 'history')
      if (exact) return exact
      for (const k of similarityKeys(row.description)) {
        const sim = asSuggestion(pick(sameSim.get(`${dir}|${k}`) ?? [], amount), 'similar')
        if (sim) return sim
      }
      const o = asSuggestion(pick(other.get(`${dir}|${key}`) ?? [], amount), 'other-account')
      if (o) return o
    }
    const r = rule(row)
    if (r) return r
    for (const k of key ? similarityKeys(row.description) : []) {
      const o = asSuggestion(pick(other.get(`${dir}|${k}`) ?? [], amount), 'other-account')
      if (o) return o
    }
    if (dir === 'in' && amount < 30_000 && usualIn) {
      return { type: usualIn.type, category_id: usualIn.category_id, subcategory_id: usualIn.subcategory_id, other_account_id: null, paid_by: null, source: 'usual' }
    }
    return dir === 'out'
      ? { type: 'expense', category_id: null, subcategory_id: null, other_account_id: null, paid_by: null, source: 'none' }
      : { type: 'income', ...rule.cat('Ingresos', 'Otros ingresos'), other_account_id: null, paid_by: null, source: 'none' }
  }
}

// ---------------------------------------------------------------- Reglas por palabras clave
const RULES: { re: RegExp; dir?: 'in' | 'out'; cat?: [string, string]; type?: TransactionType; account?: RegExp }[] = [
  { re: /nomina/, dir: 'in', type: 'income', cat: ['Ingresos', 'Nómina'] },
  { re: /interes|interest/, dir: 'in', type: 'income', cat: ['Ingresos', 'Intereses y dividendos'] },
  { re: /indexa/, dir: 'out', type: 'investment', account: /indexa/ },
  { re: /trade ?republic|(^| )trade /, dir: 'out', type: 'investment', account: /trade/ },
  { re: /coinbase/, type: 'investment', account: /coinbase/ },
  { re: /gasolin|^ee ss|^gaso |estacion de servicio|repsol|cepsa|galp|petronor/, cat: ['Transporte', 'Gasolina'] },
  { re: /interbiak|peaje|autopista|aut vasco|parking|aparcamiento|parkia|telpark/, cat: ['Transporte', 'Parking y peajes'] },
  { re: /euskotren|renfe|bizkaibus|bilbobus|metro bilbao|alsa|lurraldebus/, cat: ['Transporte', 'Transporte público'] },
  { re: /uber|cabify|taxi|bolt/, cat: ['Transporte', 'Taxi y VTC'] },
  { re: /mercadona|eroski|carrefour|lidl|aldi|super bm|supermerc|alcampo|costco|ahorramas|simply|caprabo|dia /, cat: ['Alimentación', 'Supermercado'] },
  { re: /glovo|just eat|deliveroo|uber eats/, cat: ['Alimentación', 'Comida a domicilio'] },
  { re: /restaurante|pizz|sushi|ramen|burger|mcdonald|kebab|taberna|asador|sidreria|txoko|wok/, cat: ['Alimentación', 'Restaurantes'] },
  { re: /cafeteria|cafe |coffee|starbucks|pasteleria|panaderia/, cat: ['Alimentación', 'Cafeterías'] },
  { re: /farmacia/, cat: ['Salud', 'Farmacia'] },
  { re: /clinica|dental|medic|hospital|fisio/, cat: ['Salud', 'Médico'] },
  { re: /netflix|spotify|hbo|disney|anthropic|openai|icloud|apple com|google|youtube|prime video|dazn/, dir: 'out', cat: ['Personal', 'Suscripciones'] },
  { re: /zara|primark|mango|pull bear|bershka|decathlon/, dir: 'out', cat: ['Personal', 'Ropa'] },
  { re: /taller|garage|neumatic|itv/, dir: 'out', cat: ['Transporte', 'Mantenimiento del vehículo'] },
  { re: /amazon|aliexpress|temu|shein|paypal|fnac|media ?markt|ikea/, dir: 'out', cat: ['Personal', 'Compras personales'] },
  { re: /padel|gimnasio|gym|polideportivo/, dir: 'out', cat: ['Personal', 'Gimnasio'] },
  { re: /cine|teatro|entradas|ticketmaster/, dir: 'out', cat: ['Personal', 'Ocio'] },
  { re: /vodafone|movistar|orange|digi|euskaltel|masmovil|yoigo|pepephone|o2/, dir: 'out', cat: ['Vivienda', 'Internet'] },
  { re: /iberdrola|endesa|naturgy|alumbra|holaluz|octopus|curenergia|electric/, dir: 'out', cat: ['Vivienda', 'Electricidad'] },
  { re: /edreams|ryanair|vueling|iberia|easyjet|volotea|binter/, dir: 'out', cat: ['Viajes', 'Vuelos'] },
  { re: /booking|airbnb|hotel|hostal/, dir: 'out', cat: ['Viajes', 'Hoteles'] },
  { re: /bizum|sin concepto/, dir: 'in', type: 'refund', cat: ['Alimentación', 'Restaurantes'] },
  // Traspasos a otra cuenta: hay que decir cuál (se marca en rojo para que lo elijas)
  { re: /traspaso|trapaso|transferencia|transfer/, dir: 'out', type: 'transfer', account: /$^/ },
]

function makeRules(ctx: Context) {
  const parents = ctx.categories.filter((c) => !c.parent_id && !c.is_archived)
  const n = (s: string) => normalizeText(s)
  function cat(parent: string, child: string) {
    const p = parents.find((c) => n(c.name) === n(parent))
    const s = p && ctx.categories.find((c) => c.parent_id === p.id && !c.is_archived && n(c.name) === n(child))
    return { category_id: p?.id ?? null, subcategory_id: s?.id ?? null }
  }
  const usable = ctx.accounts.filter((a) => a.id !== ctx.accountId && !a.is_archived)
  const me = ctx.accounts.find((a) => a.id === ctx.accountId)
  function account(re: RegExp) {
    const match = usable.filter((a) => re.test(n(`${a.name} ${a.institution ?? ''}`)))
    // Si hay varias (p. ej. cada uno tiene su «Indexa»), la del mismo dueño
    return (match.find((a) => a.owner_id === me?.owner_id) ?? match[0])?.id ?? null
  }
  function rule(row: BankRow): Suggestion | null {
    const text = `${n(row.description)} `
    const dir = row.amountCents >= 0 ? 'in' : 'out'
    for (const r of RULES) {
      if (r.dir && r.dir !== dir) continue
      if (!r.re.test(text)) continue
      if (r.account) {
        const acc = account(r.account)
        if (!acc && r.type !== 'transfer') continue
        return { type: r.type ?? 'transfer', category_id: null, subcategory_id: null, other_account_id: acc, paid_by: null, source: 'rule' }
      }
      const type = r.type ?? (dir === 'out' ? 'expense' : 'refund')
      const c = r.cat ? cat(...r.cat) : { category_id: null, subcategory_id: null }
      if (!c.category_id) continue
      return { type, ...c, other_account_id: null, paid_by: null, source: 'rule' }
    }
    return null
  }
  rule.cat = cat
  return rule
}

// ---------------------------------------------------------------- Duplicados
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

/**
 * Busca, para cada fila del extracto, un movimiento que ya esté en la app en
 * esa cuenta: mismo importe y sentido, con 3 días de margen (la fecha que
 * apuntas tú puede ser la de la compra y la del banco la del cargo). Cada
 * movimiento existente solo puede «tapar» una fila.
 */
export function findDuplicates(rows: BankRow[], existing: HistoryTx[], accountId: string): (Duplicate | null)[] {
  const used = new Set<string>()
  const byAmount = new Map<number, HistoryTx[]>()
  for (const tx of existing) {
    const eff = effectOn(tx, accountId)
    if (!eff) continue
    const l = byAmount.get(eff)
    if (l) l.push(tx)
    else byAmount.set(eff, [tx])
  }
  const out: (Duplicate | null)[] = rows.map(() => null)
  // Primero los casos claros (mismo día), luego los aproximados
  for (const pass of ['exact', 'near'] as const) {
    rows.forEach((row, i) => {
      if (out[i]) return
      const dates = [row.date, row.valueDate].filter(Boolean) as string[]
      const key = normalizeText(row.description)
      let best: { tx: HistoryTx; score: number } | null = null
      for (const tx of byAmount.get(row.amountCents) ?? []) {
        if (used.has(tx.id)) continue
        const d = Math.min(...dates.map((x) => dayDiff(x, tx.occurred_on)))
        if (pass === 'exact' ? d !== 0 : d > 3) continue
        const score = d * 10 - (normalizeText(tx.description) === key ? 5 : 0)
        if (!best || score < best.score) best = { tx, score }
      }
      if (best) {
        used.add(best.tx.id)
        out[i] = { kind: pass === 'exact' && normalizeText(best.tx.description) === key ? 'exists' : 'maybe', tx: best.tx }
      }
    })
  }
  return out
}

// ---------------------------------------------------------------- Movimiento final
export interface DraftTx {
  type: TransactionType
  visibility: Visibility
  amount_cents: number
  occurred_on: string
  description: string
  category_id: string | null
  subcategory_id: string | null
  account_id: string | null
  to_account_id: string | null
  paid_by: string | null
}

/** Convierte una fila revisada en el movimiento que se guarda (o explica qué falta) */
export function toTransaction(
  row: BankRow, s: Suggestion, accountId: string,
  accounts: Pick<Account, 'id' | 'visibility'>[],
): DraftTx | string {
  const out = row.amountCents < 0
  const amount = Math.abs(row.amountCents)
  if (!amount) return 'Importe 0'
  if (!typesFor(out ? 'out' : 'in').includes(s.type)) return out ? 'Sale dinero: no puede ser ingreso ni reembolso' : 'Entra dinero: no puede ser un gasto'
  const needsOther = s.type === 'transfer' || s.type === 'investment' || (s.type === 'contribution' && out)
  if (needsOther && !s.other_account_id) return 'Elige la otra cuenta'
  if (s.other_account_id === accountId) return 'La otra cuenta no puede ser la misma'
  const hasAccounts = s.type === 'transfer' || s.type === 'investment' || s.type === 'contribution'
  const from = hasAccounts ? (out ? accountId : s.other_account_id) : accountId
  const to = hasAccounts ? (out ? s.other_account_id : accountId) : null
  const shared = [from, to].some((id) => id && accounts.find((a) => a.id === id)?.visibility === 'shared')
  if (s.type === 'contribution' && !(to && accounts.find((a) => a.id === to)?.visibility === 'shared')) return 'Una aportación tiene que ir a una cuenta compartida'
  const withCategory = s.type === 'expense' || s.type === 'income' || s.type === 'refund'
  return {
    type: s.type,
    visibility: shared ? 'shared' : 'personal',
    amount_cents: amount,
    occurred_on: row.date,
    description: row.description.slice(0, 140) || 'Sin concepto',
    category_id: withCategory ? s.category_id : null,
    subcategory_id: withCategory && s.category_id ? s.subcategory_id : null,
    account_id: from,
    to_account_id: to,
    paid_by: s.type === 'contribution' && !from && shared ? s.paid_by : null,
  }
}
