/**
 * Cálculos de las estadísticas a partir de los movimientos del periodo.
 * Son funciones puras (sin React ni Supabase) para poder probarlas.
 */
import { addMonths, endOfMonth, monthLong, parts, periodLabel, startOfMonth, type Period } from './dates'
import { formatCents } from './money'
import type { AccountKind, Category, Transaction } from './types'

type Tx = Pick<Transaction, 'type' | 'amount_cents' | 'occurred_on' | 'category_id' | 'subcategory_id' | 'account_id' | 'to_account_id' | 'description' | 'visibility'>

/** Gasto neto de un movimiento: los gastos suman y los reembolsos restan. */
export function expenseNet(tx: Pick<Tx, 'type' | 'amount_cents'>): number {
  return tx.type === 'expense' ? tx.amount_cents : tx.type === 'refund' ? -tx.amount_cents : 0
}

/**
 * Lo invertido en un movimiento (igual que private.invested_effect en la base de
 * datos): positivo si va de una cuenta normal a inversión, negativo si vuelve.
 * `kindOf` devuelve undefined para cuentas que no se ven (de la pareja): cuentan 0.
 */
export function investedEffect(tx: Pick<Tx, 'type' | 'amount_cents' | 'account_id' | 'to_account_id'>, kindOf: (id: string) => AccountKind | undefined): number {
  if (tx.type !== 'investment' && tx.type !== 'transfer') return 0
  const side = (id: string | null) => {
    if (!id) return true // sin cuenta en un lado = la cartera
    const k = kindOf(id)
    return k === undefined ? null : k === 'investment'
  }
  const toInv = side(tx.to_account_id)
  const fromInv = side(tx.account_id)
  if (toInv === null || fromInv === null) return 0
  if (toInv && !fromInv) return tx.amount_cents
  if (fromInv && !toInv) return -tx.amount_cents
  return 0
}

export interface Totals {
  income: number
  /** aportaciones a cuentas compartidas (no son ingreso ni gasto) */
  contributions: number
  expense: number
  savings: number
  invested: number
  /** ahorro / ingresos, en % (null sin ingresos) */
  savingsRate: number | null
  count: number
}

export function totals(rows: Tx[], kindOf: (id: string) => AccountKind | undefined = () => undefined): Totals {
  let income = 0, expense = 0, invested = 0, contributions = 0
  for (const t of rows) {
    if (t.type === 'income') income += t.amount_cents
    if (t.type === 'contribution') contributions += t.amount_cents
    expense += expenseNet(t)
    invested += investedEffect(t, kindOf)
  }
  const savings = income - expense
  return { income, contributions, expense, savings, invested, savingsRate: income > 0 ? (savings / income) * 100 : null, count: rows.length }
}

/** Un bloque de un desglose (categoría, subcategoría, cuenta, mes…) */
export interface Group {
  key: string
  name: string
  color: string
  cents: number
  count: number
}

export const NO_CATEGORY = 'none'
export const NEUTRAL_COLOR = '#94a3b8'
const PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948']
const GROUP_COLOR: Record<string, string> = {
  housing: PALETTE[0], food: PALETTE[1], personal: PALETTE[2], transport: PALETTE[3],
  travel: PALETTE[4], health: PALETTE[5], other: PALETTE[6], income: PALETTE[2],
}

export type CategoryLookup = (id: string | null) => Category | null

/** Color de una categoría principal (por su grupo, igual en toda la app) */
export function categoryColor(c: Category | null | undefined): string {
  if (!c) return NEUTRAL_COLOR
  return GROUP_COLOR[c.group_key] ?? c.color ?? NEUTRAL_COLOR
}

function collect(rows: Tx[], value: (t: Tx) => number, keyOf: (t: Tx) => { key: string; name: string; color: string }): Group[] {
  const m = new Map<string, Group>()
  for (const t of rows) {
    const v = value(t)
    if (v === 0 && t.type !== 'expense' && t.type !== 'income') continue
    const k = keyOf(t)
    const g = m.get(k.key) ?? { ...k, cents: 0, count: 0 }
    g.cents += v
    g.count += 1
    m.set(k.key, g)
  }
  return [...m.values()].filter((g) => g.cents !== 0).sort((a, b) => b.cents - a.cents)
}

/** Gasto neto por categoría principal */
export function expenseByCategory(rows: Tx[], cat: CategoryLookup): Group[] {
  return collect(rows.filter((t) => t.type === 'expense' || t.type === 'refund'), expenseNet, (t) => {
    const c = cat(t.category_id)
    return c ? { key: c.id, name: c.name, color: categoryColor(c) } : { key: NO_CATEGORY, name: 'Sin categoría', color: NEUTRAL_COLOR }
  })
}

/** Gasto neto por subcategoría dentro de una categoría (colores de la paleta, por orden) */
export function expenseBySubcategory(rows: Tx[], cat: CategoryLookup): Group[] {
  const groups = collect(rows.filter((t) => t.type === 'expense' || t.type === 'refund'), expenseNet, (t) => {
    const s = cat(t.subcategory_id)
    return s ? { key: s.id, name: s.name, color: '' } : { key: NO_CATEGORY, name: 'Sin subcategoría', color: '' }
  })
  return groups.map((g, i) => ({ ...g, color: g.key === NO_CATEGORY ? NEUTRAL_COLOR : PALETTE[i % PALETTE.length] }))
}

/** Ingresos por concepto: la subcategoría si la hay (Nómina, Intereses…), si no la categoría */
export function incomeByCategory(rows: Tx[], cat: CategoryLookup): Group[] {
  const groups = collect(rows.filter((t) => t.type === 'income'), (t) => t.amount_cents, (t) => {
    const c = cat(t.subcategory_id) ?? cat(t.category_id)
    return c ? { key: c.id, name: c.name, color: '' } : { key: NO_CATEGORY, name: 'Sin categoría', color: '' }
  })
  return groups.map((g, i) => ({ ...g, color: g.key === NO_CATEGORY ? NEUTRAL_COLOR : PALETTE[i % PALETTE.length] }))
}

/** Gasto o ingreso por cuenta (de donde sale el dinero) */
export function byAccount(rows: Tx[], mode: 'expense' | 'income', accountName: (id: string) => string | null): Group[] {
  const rel = rows.filter((t) => (mode === 'income' ? t.type === 'income' : t.type === 'expense' || t.type === 'refund'))
  const groups = collect(rel, (t) => (mode === 'income' ? t.amount_cents : expenseNet(t)), (t) => {
    const name = t.account_id ? accountName(t.account_id) : null
    return t.account_id && name ? { key: t.account_id, name, color: '' } : { key: NO_CATEGORY, name: t.account_id ? 'Cuenta de tu pareja' : 'Sin cuenta', color: '' }
  })
  return groups.map((g, i) => ({ ...g, color: g.key === NO_CATEGORY ? NEUTRAL_COLOR : PALETTE[i % PALETTE.length] }))
}

/** ¿Pertenece el movimiento a la categoría (principal o subcategoría)? `none` = sin categoría */
export function matchesCategory(t: Pick<Tx, 'category_id' | 'subcategory_id'>, filter: { categoryId?: string; subcategoryId?: string }): boolean {
  if (filter.categoryId !== undefined) {
    if (filter.categoryId === NO_CATEGORY ? t.category_id !== null : t.category_id !== filter.categoryId) return false
  }
  if (filter.subcategoryId !== undefined) {
    if (filter.subcategoryId === NO_CATEGORY ? t.subcategory_id !== null : t.subcategory_id !== filter.subcategoryId) return false
  }
  return true
}

export interface MonthRow { month: string; income: number; expense: number; savings: number; invested: number; count: number }

/** Totales de cada mes entre dos fechas (los meses sin movimientos aparecen a 0) */
export function byMonth(rows: Tx[], from: string, to: string, kindOf: (id: string) => AccountKind | undefined = () => undefined): MonthRow[] {
  const out: MonthRow[] = []
  for (let m = startOfMonth(from); m <= to; m = addMonths(m, 1)) {
    const end = endOfMonth(m)
    const t = totals(rows.filter((r) => r.occurred_on >= m && r.occurred_on <= end), kindOf)
    out.push({ month: m, income: t.income, expense: t.expense, savings: t.savings, invested: t.invested, count: t.count })
  }
  return out
}

/** Periodo anterior del mismo tamaño (mes anterior, trimestre anterior, año anterior…) */
export function previousPeriod(p: Period): Period {
  if (p.kind === 'custom') {
    const days = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000) + 1
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    const to = iso(Date.parse(p.from) - 86_400_000)
    return { kind: 'custom', from: iso(Date.parse(to) - (days - 1) * 86_400_000), to }
  }
  const step = p.kind === 'month' ? 1 : p.kind === 'quarter' ? 3 : 12
  const from = addMonths(p.from, -step)
  const to = endOfMonth(addMonths(from, step - 1))
  return { kind: p.kind, from, to }
}

/** Variación en % (null si no hay base para comparar) */
export function change(cur: number, prev: number): number | null {
  if (prev === 0) return null
  return ((cur - prev) / Math.abs(prev)) * 100
}

const pct0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 })
export const fmtPct = (v: number) => `${pct0.format(Math.abs(v))} %`

export interface Insight { tone: 'good' | 'bad' | 'neutral'; text: string }

/**
 * Frases de resumen del periodo, en lenguaje sencillo: comparación con el
 * periodo anterior, categoría principal, mayores subidas y bajadas, gasto más
 * grande y tasa de ahorro.
 */
export function buildInsights(args: {
  period: Period
  cur: Totals
  prev: Totals | null
  curCats: Group[]
  prevCats: Group[] | null
  rows: Tx[]
  /** hoy (YYYY-MM-DD): si el periodo no ha terminado se avisa */
  today?: string
}): Insight[] {
  const { period, cur, prev, curCats, prevCats, rows, today } = args
  const out: Insight[] = []
  const prevLabel = periodLabel(previousPeriod(period))
  const vs = period.kind === 'custom' ? 'el periodo anterior' : prevLabel

  if (!cur.count) return [{ tone: 'neutral', text: 'No hay movimientos en este periodo.' }]
  if (today && today >= period.from && today < period.to && prev) {
    out.push({ tone: 'neutral', text: `El periodo aún no ha terminado: se compara con ${vs} completo.` })
  }

  // Balance general
  if (cur.income > 0) {
    out.push(cur.savings >= 0
      ? { tone: 'good', text: `Has ahorrado ${formatCents(cur.savings)}, el ${fmtPct(cur.savingsRate ?? 0)} de lo que ha entrado.` }
      : { tone: 'bad', text: `Has gastado ${formatCents(-cur.savings)} más de lo que ha entrado.` })
  } else if (cur.expense > 0) {
    out.push({ tone: 'neutral', text: `Gastos de ${formatCents(cur.expense)} sin ingresos registrados en este periodo.` })
  }

  // Comparación de gasto con el periodo anterior
  if (prev && prev.expense > 0 && cur.expense > 0) {
    const c = change(cur.expense, prev.expense)!
    if (Math.abs(c) < 3) out.push({ tone: 'neutral', text: `Has gastado prácticamente lo mismo que en ${vs}.` })
    else out.push({
      tone: c < 0 ? 'good' : 'bad',
      text: `Has gastado un ${fmtPct(c)} ${c < 0 ? 'menos' : 'más'} que en ${vs} (${formatCents(Math.abs(cur.expense - prev.expense))} ${c < 0 ? 'menos' : 'más'}).`,
    })
  }

  // Categoría principal
  const top = curCats[0]
  if (top && cur.expense > 0) {
    out.push({ tone: 'neutral', text: `Donde más has gastado: ${top.name}, ${formatCents(top.cents)} (${fmtPct((top.cents / cur.expense) * 100)} del gasto).` })
  }

  // Mayores cambios por categoría
  if (prevCats?.length) {
    const prevBy = new Map(prevCats.map((g) => [g.key, g.cents]))
    const keys = new Set([...curCats.map((g) => g.key), ...prevCats.map((g) => g.key)])
    const names = new Map([...prevCats, ...curCats].map((g) => [g.key, g.name]))
    const curBy = new Map(curCats.map((g) => [g.key, g.cents]))
    const diffs = [...keys].map((k) => ({ name: names.get(k)!, diff: (curBy.get(k) ?? 0) - (prevBy.get(k) ?? 0) }))
    const up = diffs.filter((d) => d.diff > 0).sort((a, b) => b.diff - a.diff)[0]
    const down = diffs.filter((d) => d.diff < 0).sort((a, b) => a.diff - b.diff)[0]
    const minDiff = Math.max(2000, cur.expense * 0.03) // ignora cambios pequeños (< 20 € o < 3 %)
    if (up && up.diff >= minDiff) out.push({ tone: 'bad', text: `Lo que más ha subido: ${up.name}, ${formatCents(up.diff)} más que en ${vs}.` })
    if (down && -down.diff >= minDiff) out.push({ tone: 'good', text: `Lo que más ha bajado: ${down.name}, ${formatCents(-down.diff)} menos que en ${vs}.` })
  }

  // Ingresos frente al periodo anterior
  if (prev && prev.income > 0 && cur.income > 0) {
    const c = change(cur.income, prev.income)!
    if (Math.abs(c) >= 10) out.push({ tone: c > 0 ? 'good' : 'neutral', text: `Los ingresos han ${c > 0 ? 'subido' : 'bajado'} un ${fmtPct(c)} respecto a ${vs}.` })
  }

  // Mayor gasto individual
  const biggest = rows.filter((t) => t.type === 'expense').sort((a, b) => b.amount_cents - a.amount_cents)[0]
  if (biggest) {
    const day = parts(biggest.occurred_on).d
    out.push({ tone: 'neutral', text: `El gasto más grande: «${biggest.description}», ${formatCents(biggest.amount_cents)} el ${day} de ${monthLong(biggest.occurred_on).split(' ')[0]}.` })
  }

  if (cur.invested > 0) out.push({ tone: 'good', text: `Has invertido ${formatCents(cur.invested)} (no cuenta como gasto).` })

  return out
}

/** Texto del resumen para copiar o compartir (WhatsApp, notas…) */
export function summaryText(title: string, cur: Totals, insights: Insight[], cats: Group[]): string {
  const lines = [
    `📊 ${title}`,
    '',
    `Ingresos: ${formatCents(cur.income)}`,
    `Gastos: ${formatCents(cur.expense)}`,
    `Ahorro: ${formatCents(cur.savings)}${cur.savingsRate !== null ? ` (${fmtPct(cur.savingsRate)})` : ''}`,
  ]
  if (cur.invested) lines.push(`Invertido: ${formatCents(cur.invested)}`)
  if (cats.length) {
    lines.push('', 'Gastos por categoría:')
    for (const c of cats.slice(0, 6)) lines.push(`· ${c.name}: ${formatCents(c.cents)}`)
  }
  if (insights.length) {
    lines.push('')
    for (const i of insights) lines.push(`• ${i.text}`)
  }
  return lines.join('\n')
}

/** Gasto neto por subcategoría de todas las categorías («Supermercado · Alimentación») */
export function expenseByLeaf(rows: Tx[], cat: CategoryLookup): (Group & { categoryId: string; subcategoryId: string; parentName: string })[] {
  const m = new Map<string, Group & { categoryId: string; subcategoryId: string; parentName: string }>()
  for (const t of rows) {
    if (t.type !== 'expense' && t.type !== 'refund') continue
    const c = cat(t.category_id)
    const s = cat(t.subcategory_id)
    const key = `${t.category_id ?? NO_CATEGORY}/${t.subcategory_id ?? NO_CATEGORY}`
    const g = m.get(key) ?? {
      key, name: s?.name ?? c?.name ?? 'Sin categoría', parentName: c?.name ?? '', color: categoryColor(c), cents: 0, count: 0,
      categoryId: t.category_id ?? NO_CATEGORY, subcategoryId: t.subcategory_id ?? NO_CATEGORY,
    }
    g.cents += expenseNet(t)
    g.count += 1
    m.set(key, g)
  }
  return [...m.values()].filter((g) => g.cents > 0).sort((a, b) => b.cents - a.cents)
}

/** Mes del resumen automático: el mes anterior al de hoy (YYYY-MM-01) */
export function recapMonth(today: string): string {
  return addMonths(startOfMonth(today), -1)
}

/** ¿Hay que enseñar el resumen al abrir la app? Sí, si es de un mes que aún no se ha visto */
export function shouldShowRecap(today: string, lastSeen: string | null): boolean {
  return lastSeen !== recapMonth(today)
}

/** Frase principal del resumen mensual */
export function recapHeadline(month: string, cur: Totals): string {
  const name = monthLong(month).split(' ')[0]
  const Name = name[0].toUpperCase() + name.slice(1)
  if (!cur.count) return `En ${name} no hay movimientos registrados.`
  if (cur.income <= 0) return `${Name}: ${formatCents(cur.expense)} de gastos, sin ingresos registrados.`
  if (cur.savings >= 0) {
    const rate = cur.savingsRate ?? 0
    return rate >= 20 ? `¡${Name} ha sido un buen mes! Has ahorrado el ${fmtPct(rate)} de lo que ha entrado.`
      : `En ${name} has ahorrado el ${fmtPct(rate)} de lo que ha entrado.`
  }
  return `En ${name} has gastado ${formatCents(-cur.savings)} más de lo que ha entrado.`
}
