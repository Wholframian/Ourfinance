import { clsx } from 'clsx'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { monthLong, todayISO, startOfMonth } from '../lib/dates'
import { formatCents } from '../lib/money'
import type { BarSeries } from './charts'
import { Legend } from './charts'
import { EmptyState } from './ui'

const pct = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 })

/**
 * Ingresos, gastos e inversión por mes en filas: cada mes con sus barras
 * horizontales anchas y el importe al lado. Se lee bien en el móvil y cada
 * mes se puede pulsar para ver su detalle.
 */
export function MonthlyFlow({ data, series, onSelectMonth, initial = 6, deductKeys = [] }: {
  data: Record<string, number | string>[]
  series: BarSeries[]
  onSelectMonth?: (month: string) => void
  initial?: number
  /** importes que también restan del ahorro (p. ej. lo enviado a la cuenta común) */
  deductKeys?: string[]
}) {
  const [all, setAll] = useState(false)
  const rows = [...data].reverse().filter((r) => series.some((s) => Number(r[s.key]) !== 0))
  if (!rows.length) return <EmptyState title="Sin datos en este periodo" />
  const max = Math.max(1, ...rows.flatMap((r) => series.map((s) => Math.abs(Number(r[s.key]) || 0))))
  const withSavings = series.some((s) => s.key === 'income_cents') && series.some((s) => s.key === 'expense_cents')
  const shown = all ? rows : rows.slice(0, initial)
  const thisMonth = startOfMonth(todayISO())

  // Medias de los meses mostrados en la ventana
  const avg = (k: string) => Math.round(rows.reduce((a, r) => a + (Number(r[k]) || 0), 0) / rows.length)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {series.length > 1 ? <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} /> : <span />}
        {rows.length > 1 && (
          <span className="text-xs text-slate-500">
            Media: {series.map((s, i) => <span key={s.key}>{i > 0 && ' · '}<span className="font-medium tabular" style={{ color: s.color }}>{formatCents(avg(s.key))}</span></span>)}
          </span>
        )}
      </div>

      <ul className="-mx-2 stagger">
        {shown.map((r) => {
          const month = String(r.month)
          const income = Number(r.income_cents) || 0
          const savings = income - (Number(r.expense_cents) || 0) - deductKeys.reduce((a, k) => a + (Number(r[k]) || 0), 0)
          return (
            <li key={month}>
              <button
                type="button"
                disabled={!onSelectMonth}
                onClick={() => onSelectMonth?.(month)}
                className="group w-full rounded-2xl px-2 py-2.5 text-left transition enabled:hover:bg-slate-50 enabled:active:scale-[0.99] enabled:active:bg-slate-100"
              >
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-sm font-semibold whitespace-nowrap capitalize">{monthLong(month)}</span>
                  {month === thisMonth && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" title="Mes en curso" aria-label="Mes en curso" />}
                  {withSavings && (
                    <span className={clsx('ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular',
                      savings >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700')}>
                      {savings >= 0 ? 'Ahorro ' : 'Déficit '}{formatCents(Math.abs(savings))}
                      {income > 0 && savings > 0 && <span className="hidden font-normal opacity-70 min-[400px]:inline"> · {pct.format((savings / income) * 100)} %</span>}
                    </span>
                  )}
                  {onSelectMonth && <ChevronRight className={clsx('size-4 shrink-0 text-slate-300 group-hover:text-slate-500', !withSavings && 'ml-auto')} />}
                </div>
                <div className="space-y-1">
                  {series.map((s) => {
                    const v = Number(r[s.key]) || 0
                    if (!v && s.key !== 'income_cents' && s.key !== 'expense_cents') return null
                    return (
                      <div key={s.key} className="flex items-center gap-2">
                        <div className="h-3.5 flex-1 overflow-hidden rounded-full bg-slate-100/80">
                          <div className="h-full origin-left animate-grow-x rounded-full" title={s.label}
                            style={{ width: `${Math.max(v ? 1.5 : 0, (Math.abs(v) / max) * 100)}%`, background: s.color }} />
                        </div>
                        <span className="w-[5.5rem] shrink-0 text-right text-xs font-medium tabular" style={{ color: v ? s.color : '#94a3b8' }}>
                          {formatCents(v)}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </button>
            </li>
          )
        })}
      </ul>

      {rows.length > initial && (
        <button onClick={() => setAll((v) => !v)}
          className="flex w-full items-center justify-center gap-1 rounded-xl py-2 text-sm font-medium text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 active:scale-[0.99]">
          {all ? 'Ver menos' : `Ver los ${rows.length} meses`}
          <ChevronDown className={clsx('size-4 transition-transform', all && 'rotate-180')} />
        </button>
      )}
    </div>
  )
}
