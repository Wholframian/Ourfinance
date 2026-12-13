import { clsx } from 'clsx'
import { ArrowLeft } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useAccounts, useCategories, usePeriodTransactions } from '../hooks/data'
import { endOfMonth, endOfYear, formatDate, monthLong, startOfMonth } from '../lib/dates'
import { formatCents } from '../lib/money'
import {
  byAccount, byMonth, expenseByCategory, expenseBySubcategory, expenseNet, incomeByCategory, investedEffect,
  matchesCategory, NO_CATEGORY, totals, type Group,
} from '../lib/stats'
import type { AccountKind, Category, Transaction, Visibility } from '../lib/types'
import { GroupList, MonthColumns } from './GroupList'
import { TransactionDetail, TransactionRow } from './TransactionList'
import { ErrorBox, Modal, Segmented, Skeleton } from './ui'

/** Qué se mira: gastos, ingresos, lo invertido o todo (resumen de un mes) */
export type DrillMode = 'expense' | 'income' | 'invested' | 'all'

export interface Drill {
  title: string
  from: string
  to: string
  mode: DrillMode
  visibility?: Visibility | null
  /** id de la categoría principal o NO_CATEGORY */
  categoryId?: string
  /** id de la subcategoría o NO_CATEGORY */
  subcategoryId?: string
  accountId?: string
  color?: string
}

/** Estado de la hoja de detalle: una pila para poder ir "hacia dentro" y volver */
export function useDrill() {
  const [stack, setStack] = useState<Drill[]>([])
  const open = useCallback((d: Drill) => setStack([d]), [])
  const push = useCallback((d: Drill) => setStack((s) => [...s, d]), [])
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), [])
  const close = useCallback(() => setStack([]), [])
  return { stack, current: stack[stack.length - 1] ?? null, open, push, back, close }
}

export function rangeLabel(from: string, to: string): string {
  if (from === startOfMonth(from) && to === endOfMonth(from)) return monthLong(from)
  if (from.endsWith('-01-01') && to === endOfYear(from)) return from.slice(0, 4)
  return `${formatDate(from)} – ${formatDate(to)}`
}

const MODE_LABEL: Record<DrillMode, string> = { expense: 'Gastado', income: 'Ingresado', invested: 'Invertido', all: 'Ahorro' }
const MODE_COLOR: Record<DrillMode, string> = { expense: '#eb6834', income: '#2a78d6', invested: '#eda100', all: '#1baf7a' }

/**
 * Hoja que se abre al pulsar cualquier bloque de las estadísticas: total,
 * reparto por mes y por categoría (pulsables para seguir bajando) y la lista
 * de movimientos, que se pueden abrir y editar.
 */
export function DrillSheet({ drill }: { drill: ReturnType<typeof useDrill> }) {
  const d = drill.current
  const [selected, setSelected] = useState<Transaction | null>(null)
  return (
    <>
      <Modal open={!!d && !selected} onClose={drill.close} title={d?.title ?? ''} wide>
        {d && <DrillBody key={drill.stack.length} d={d} canGoBack={drill.stack.length > 1} onBack={drill.back} onPush={drill.push} onSelectTx={setSelected} />}
      </Modal>
      <TransactionDetail tx={selected} onClose={() => setSelected(null)} />
    </>
  )
}

function DrillBody({ d, canGoBack, onBack, onPush, onSelectTx }: {
  d: Drill; canGoBack: boolean; onBack: () => void; onPush: (d: Drill) => void; onSelectTx: (t: Transaction) => void
}) {
  const q = usePeriodTransactions(d.from, d.to)
  const accounts = useAccounts()
  const categories = useCategories()
  const [sort, setSort] = useState<'date' | 'amount'>('date')
  const [shown, setShown] = useState(30)

  const lookups = useMemo(() => {
    const cat = new Map((categories.data ?? []).map((c) => [c.id, c]))
    const acc = new Map((accounts.data ?? []).map((a) => [a.id, a]))
    return {
      cat: (id: string | null): Category | null => (id ? cat.get(id) ?? null : null),
      kindOf: (id: string): AccountKind | undefined => acc.get(id)?.kind,
      accountName: (id: string) => acc.get(id)?.name ?? null,
    }
  }, [categories.data, accounts.data])

  const rows = useMemo(() => {
    let r = q.data ?? []
    if (d.visibility) r = r.filter((t) => t.visibility === d.visibility)
    if (d.mode === 'expense') r = r.filter((t) => t.type === 'expense' || t.type === 'refund')
    if (d.mode === 'income') r = r.filter((t) => t.type === 'income')
    if (d.mode === 'invested') r = r.filter((t) => investedEffect(t, lookups.kindOf) !== 0)
    if (d.categoryId !== undefined || d.subcategoryId !== undefined) r = r.filter((t) => matchesCategory(t, d))
    if (d.accountId) r = r.filter((t) => (d.mode === 'all' || d.mode === 'invested' ? t.account_id === d.accountId || t.to_account_id === d.accountId : t.account_id === d.accountId))
    return r
  }, [q.data, d, lookups])

  const valueOf = (t: Transaction) =>
    d.mode === 'expense' ? expenseNet(t) : d.mode === 'income' ? (t.type === 'income' ? t.amount_cents : 0) : d.mode === 'invested' ? investedEffect(t, lookups.kindOf) : 0
  const tot = totals(rows, lookups.kindOf)
  const total = d.mode === 'expense' ? tot.expense : d.mode === 'income' ? tot.income : d.mode === 'invested' ? tot.invested : tot.savings
  const multiMonth = startOfMonth(d.from) !== startOfMonth(d.to)
  const months = multiMonth ? byMonth(rows, d.from, d.to, lookups.kindOf) : []

  // Desglose: de categorías a subcategorías; en un mes completo, por categoría de gasto
  let breakdown: { title: string; groups: Group[]; next: (g: Group) => Drill } | null = null
  const base = { from: d.from, to: d.to, visibility: d.visibility, accountId: d.accountId, mode: d.mode }
  if ((d.mode === 'expense' || d.mode === 'all') && d.categoryId === undefined) {
    breakdown = {
      title: 'Por categoría',
      groups: expenseByCategory(rows, lookups.cat),
      next: (g) => ({ ...base, mode: 'expense', title: g.name, color: g.color, categoryId: g.key }),
    }
  } else if (d.mode === 'expense' && d.categoryId && d.categoryId !== NO_CATEGORY && d.subcategoryId === undefined) {
    breakdown = {
      title: 'Por subcategoría',
      groups: expenseBySubcategory(rows, lookups.cat),
      next: (g) => ({ ...base, title: `${d.title} › ${g.name}`, color: g.color, categoryId: d.categoryId, subcategoryId: g.key }),
    }
  } else if (d.mode === 'income' && d.categoryId === undefined) {
    breakdown = {
      title: 'Por concepto',
      groups: incomeByCategory(rows, lookups.cat),
      next: (g) => {
        const c = lookups.cat(g.key === NO_CATEGORY ? null : g.key)
        const filter = !c ? { categoryId: NO_CATEGORY } : c.parent_id ? { categoryId: c.parent_id, subcategoryId: c.id } : { categoryId: c.id, subcategoryId: NO_CATEGORY }
        return { ...base, title: g.name, color: g.color, ...filter }
      },
    }
  }
  const accountGroups = !d.accountId && (d.mode === 'expense' || d.mode === 'income') ? byAccount(rows, d.mode, lookups.accountName) : []

  const list = useMemo(() => {
    const r = [...rows]
    if (sort === 'amount') r.sort((a, b) => Math.abs(valueOf(b) || b.amount_cents) - Math.abs(valueOf(a) || a.amount_cents))
    return r
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort])

  const color = d.color ?? MODE_COLOR[d.mode]

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        {canGoBack && (
          <button onClick={onBack} className="mt-1 shrink-0 rounded-lg p-1.5 text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50" aria-label="Volver">
            <ArrowLeft className="size-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-500 capitalize">{rangeLabel(d.from, d.to)}{d.visibility ? ` · ${d.visibility === 'shared' ? 'compartidos' : 'personales'}` : ''}</p>
          {d.mode === 'all' ? (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {d.visibility === 'shared' ? (
                <>
                  <Tile label="Entradas" value={tot.income + tot.contributions} tone="text-sky-700" />
                  <Tile label="Gastos" value={tot.expense} />
                  <Tile label="Balance" value={tot.income + tot.contributions - tot.expense} tone={tot.income + tot.contributions - tot.expense >= 0 ? 'text-emerald-600' : 'text-red-600'} />
                </>
              ) : (
                <>
                  <Tile label="Ingresos" value={tot.income} tone="text-sky-700" />
                  <Tile label="Gastos" value={tot.expense} />
                  <Tile label="Ahorro" value={tot.savings} tone={tot.savings >= 0 ? 'text-emerald-600' : 'text-red-600'} />
                </>
              )}
            </div>
          ) : (
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-3xl font-semibold tracking-tight tabular" style={{ color: d.mode === 'income' ? '#0369a1' : undefined }}>{q.isLoading ? '…' : formatCents(total)}</span>
              <span className="text-sm text-slate-500">{MODE_LABEL[d.mode].toLowerCase()} · {rows.length} {rows.length === 1 ? 'movimiento' : 'movimientos'}</span>
            </p>
          )}
          {d.mode !== 'all' && rows.length > 1 && !q.isLoading && (
            <p className="mt-1 text-xs text-slate-500">
              Media por movimiento: {formatCents(Math.round(total / rows.length))}
              {multiMonth && months.length > 1 && <> · Media al mes: {formatCents(Math.round(total / months.length))}</>}
            </p>
          )}
        </div>
      </div>

      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      {q.isLoading ? <Skeleton rows={5} /> : (
        <>
          {multiMonth && months.length > 1 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Mes a mes</h3>
              <MonthColumns
                color={color}
                data={months.map((m) => ({ month: m.month, value: d.mode === 'expense' ? m.expense : d.mode === 'income' ? m.income : d.mode === 'invested' ? m.invested : m.savings }))}
                onSelect={(m) => onPush({ ...d, from: m < d.from ? d.from : m, to: endOfMonth(m) > d.to ? d.to : endOfMonth(m), title: `${d.title} · ${monthLong(m)}` })}
              />
              <p className="mt-1 text-xs text-slate-400">Pulsa un mes para ver solo ese mes.</p>
            </section>
          )}

          {breakdown && breakdown.groups.length > 1 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">{breakdown.title}</h3>
              <GroupList groups={breakdown.groups} onSelect={(g) => onPush(breakdown!.next(g))} />
            </section>
          )}

          {accountGroups.length > 1 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Por cuenta</h3>
              <GroupList groups={accountGroups} onSelect={(g) => g.key !== NO_CATEGORY && onPush({ ...d, accountId: g.key, title: `${d.title} · ${g.name}` })} />
            </section>
          )}

          <section>
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Movimientos</h3>
              <Segmented value={sort} onChange={setSort} options={[{ value: 'date', label: 'Recientes' }, { value: 'amount', label: 'Mayor importe' }]} />
            </div>
            {!list.length ? <p className="py-8 text-center text-sm text-slate-500">No hay movimientos.</p> : (
              <>
                <ul className={clsx('-mx-2 divide-y divide-slate-100', q.isFetching && 'opacity-70')}>
                  {list.slice(0, shown).map((tx) => <TransactionRow key={tx.id} tx={tx} onClick={() => onSelectTx(tx)} />)}
                </ul>
                {list.length > shown && (
                  <button onClick={() => setShown((s) => s + 50)} className="mt-2 w-full rounded-xl py-2.5 text-sm font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
                    Ver más ({list.length - shown})
                  </button>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-2.5 py-2">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className={clsx('truncate text-sm font-semibold tabular sm:text-base', tone)}>{formatCents(value)}</p>
    </div>
  )
}
