import { describe, expect, it } from 'vitest'
import {
  buildInsights, byMonth, expenseByCategory, expenseBySubcategory, incomeByCategory, investedEffect, matchesCategory,
  NO_CATEGORY, previousPeriod, recapHeadline, recapMonth, shouldShowRecap, totals,
} from './stats'
import type { Category, Transaction } from './types'

const cat = (id: string, name: string, parent: string | null = null, group = 'food'): Category => ({
  id, household_id: 'h', parent_id: parent, kind: 'expense', name, group_key: group, icon: '', color: '#000', sort_order: 0, is_system: true, is_archived: false,
})
const cats = new Map([cat('food', 'Alimentación'), cat('super', 'Supermercado', 'food'), cat('rest', 'Restaurantes', 'food'), cat('home', 'Vivienda', null, 'housing'), cat('nom', 'Nómina', 'inc', 'income'), cat('inc', 'Ingresos', null, 'income')].map((c) => [c.id, c]))
const lookup = (id: string | null) => (id ? cats.get(id) ?? null : null)

let n = 0
const tx = (p: Partial<Transaction>): Transaction => ({
  id: String(n++), household_id: 'h', created_by: 'u', paid_by: 'u', type: 'expense', visibility: 'personal', amount_cents: 1000,
  occurred_on: '2026-11-10', description: 'x', category_id: null, subcategory_id: null, account_id: 'a1', to_account_id: null,
  tags: [], notes: null, client_request_id: null, created_at: '', updated_at: '', ...p,
})

const rows = [
  tx({ amount_cents: 5000, category_id: 'food', subcategory_id: 'super' }),
  tx({ amount_cents: 3000, category_id: 'food', subcategory_id: 'rest' }),
  tx({ type: 'refund', amount_cents: 1000, category_id: 'food', subcategory_id: 'rest' }),
  tx({ amount_cents: 70000, category_id: 'home', description: 'Alquiler' }),
  tx({ amount_cents: 2000 }),
  tx({ type: 'income', amount_cents: 200000, category_id: 'inc', subcategory_id: 'nom' }),
  tx({ type: 'transfer', amount_cents: 30000, account_id: 'a1', to_account_id: 'inv' }),
  tx({ type: 'transfer', amount_cents: 500, account_id: 'a1', to_account_id: 'a2' }),
]
const kindOf = (id: string) => (id === 'inv' ? 'investment' as const : id.startsWith('a') ? 'checking' as const : undefined)

describe('stats', () => {
  it('calcula totales con reembolsos e inversión', () => {
    const t = totals(rows, kindOf)
    expect(t.income).toBe(200000)
    expect(t.expense).toBe(79000)
    expect(t.savings).toBe(121000)
    expect(t.invested).toBe(30000)
    expect(t.savingsRate).toBeCloseTo(60.5)
  })

  it('lo invertido sigue la regla de la base de datos', () => {
    expect(investedEffect({ type: 'transfer', amount_cents: 5, account_id: 'inv', to_account_id: 'a1' }, kindOf)).toBe(-5)
    expect(investedEffect({ type: 'investment', amount_cents: 5, account_id: 'a1', to_account_id: null }, kindOf)).toBe(5)
    expect(investedEffect({ type: 'transfer', amount_cents: 5, account_id: 'a1', to_account_id: 'oculta' }, kindOf)).toBe(0)
    expect(investedEffect({ type: 'expense', amount_cents: 5, account_id: 'a1', to_account_id: null }, kindOf)).toBe(0)
  })

  it('agrupa gastos por categoría y subcategoría', () => {
    const g = expenseByCategory(rows, lookup)
    expect(g.map((x) => [x.key, x.cents, x.count])).toEqual([['home', 70000, 1], ['food', 7000, 3], [NO_CATEGORY, 2000, 1]])
    const food = rows.filter((t) => matchesCategory(t, { categoryId: 'food' }))
    expect(expenseBySubcategory(food, lookup).map((x) => [x.name, x.cents])).toEqual([['Supermercado', 5000], ['Restaurantes', 2000]])
    expect(rows.filter((t) => matchesCategory(t, { categoryId: NO_CATEGORY })).filter((t) => t.type === 'expense')).toHaveLength(1)
  })

  it('agrupa ingresos por concepto', () => {
    expect(incomeByCategory(rows, lookup).map((x) => [x.name, x.cents])).toEqual([['Nómina', 200000]])
  })

  it('periodo anterior', () => {
    expect(previousPeriod({ kind: 'month', from: '2026-01-01', to: '2026-01-31' })).toEqual({ kind: 'month', from: '2025-12-01', to: '2025-12-31' })
    expect(previousPeriod({ kind: 'month', from: '2026-03-01', to: '2026-03-31' }).to).toBe('2026-02-28')
    expect(previousPeriod({ kind: 'year', from: '2026-01-01', to: '2026-12-31' })).toEqual({ kind: 'year', from: '2025-01-01', to: '2025-12-31' })
    expect(previousPeriod({ kind: 'quarter', from: '2026-04-01', to: '2026-06-30' })).toEqual({ kind: 'quarter', from: '2026-01-01', to: '2026-03-31' })
    expect(previousPeriod({ kind: 'custom', from: '2026-11-11', to: '2026-11-20' })).toEqual({ kind: 'custom', from: '2026-11-01', to: '2026-11-10' })
  })

  it('totales por mes incluyen meses vacíos', () => {
    const m = byMonth(rows, '2026-10-01', '2026-11-30', kindOf)
    expect(m.map((x) => [x.month, x.expense])).toEqual([['2026-10-01', 0], ['2026-11-01', 79000]])
  })

  it('genera frases de resumen', () => {
    const cur = totals(rows, kindOf)
    const prev = totals([tx({ amount_cents: 100000, category_id: 'home' }), tx({ type: 'income', amount_cents: 200000 })], kindOf)
    const ins = buildInsights({
      period: { kind: 'month', from: '2026-11-01', to: '2026-11-30' }, cur, prev,
      curCats: expenseByCategory(rows, lookup), prevCats: [{ key: 'home', name: 'Vivienda', color: '', cents: 100000, count: 1 }], rows,
    }).map((i) => i.text)
    expect(ins.some((t) => t.startsWith('Has ahorrado'))).toBe(true)
    expect(ins.some((t) => t.includes('menos que en octubre 2026'))).toBe(true)
    expect(ins.some((t) => t.startsWith('Donde más has gastado: Vivienda'))).toBe(true)
    expect(ins.some((t) => t.includes('«Alquiler»'))).toBe(true)
  })
})

describe('resumen mensual', () => {
  it('el mes del resumen es el anterior, también en enero', () => {
    expect(recapMonth('2026-12-13')).toBe('2026-11-01')
    expect(recapMonth('2027-01-01')).toBe('2026-12-01')
  })
  it('se enseña una vez por mes', () => {
    expect(shouldShowRecap('2026-12-01', null)).toBe(true)
    expect(shouldShowRecap('2026-12-20', '2026-11-01')).toBe(false)
    expect(shouldShowRecap('2027-01-02', '2026-11-01')).toBe(true)
  })
  it('frase principal según el ahorro', () => {
    const t = (income: number, expense: number) => ({ income, contributions: 0, expense, savings: income - expense, invested: 0, savingsRate: income ? ((income - expense) / income) * 100 : null, count: 3 })
    expect(recapHeadline('2026-11-01', t(300000, 200000))).toMatch(/^¡Noviembre ha sido un buen mes!/)
    expect(recapHeadline('2026-11-01', t(300000, 290000))).toMatch(/^En noviembre has ahorrado el 3/)
    expect(recapHeadline('2026-11-01', t(100000, 150000))).toMatch(/más de lo que ha entrado/)
    expect(recapHeadline('2026-11-01', { ...t(0, 0), count: 0 })).toMatch(/no hay movimientos/)
  })
})
