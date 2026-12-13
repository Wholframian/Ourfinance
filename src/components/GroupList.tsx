import { clsx } from 'clsx'
import { ChevronRight, TrendingDown, TrendingUp } from 'lucide-react'
import { monthShort } from '../lib/dates'
import { formatCents, formatCentsCompact } from '../lib/money'
import { change, fmtPct, type Group } from '../lib/stats'

/**
 * Lista de bloques (categorías, cuentas…) con barra proporcional. Cada fila se
 * puede pulsar para ver sus movimientos. Opcionalmente compara con el periodo
 * anterior.
 */
export function GroupList({ groups, onSelect, previous, limit, total: totalProp, emptyText = 'Sin movimientos en este periodo', higherIsGood = false }: {
  groups: Group[]
  onSelect?: (g: Group) => void
  previous?: Group[] | null
  limit?: number
  total?: number
  emptyText?: string
  /** en ingresos, subir es bueno; en gastos, bajar */
  higherIsGood?: boolean
}) {
  const positive = groups.filter((g) => g.cents > 0)
  if (!positive.length) return <p className="py-6 text-center text-sm text-slate-500">{emptyText}</p>
  const total = totalProp ?? positive.reduce((a, g) => a + g.cents, 0)
  const max = positive[0].cents
  const prevBy = previous ? new Map(previous.map((g) => [g.key, g.cents])) : null
  const shown = limit ? positive.slice(0, limit) : positive
  return (
    <ul className="-mx-2 space-y-0.5 stagger">
      {shown.map((g) => {
        const prev = prevBy?.get(g.key) ?? 0
        const c = prevBy ? change(g.cents, prev) : null
        const good = c !== null && (higherIsGood ? c > 0 : c < 0)
        return (
          <li key={g.key}>
            <button
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(g)}
              className="group w-full rounded-xl px-2 py-2 text-left transition enabled:hover:bg-slate-50 enabled:active:scale-[0.99] enabled:active:bg-slate-100"
            >
              <div className="flex items-center gap-2 text-sm">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: g.color }} />
                <span className="min-w-0 flex-1 truncate text-slate-800">{g.name}</span>
                <span className="shrink-0 text-xs text-slate-400 tabular">{fmtPct(total ? (g.cents / total) * 100 : 0)}</span>
                <span className="w-24 shrink-0 text-right font-semibold tabular">{formatCents(g.cents)}</span>
                {onSelect && <ChevronRight className="size-4 shrink-0 text-slate-300 group-hover:text-slate-500" />}
              </div>
              <div className="mt-1.5 flex items-center gap-2 pl-[18px]">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full origin-left animate-grow-x rounded-full" style={{ width: `${Math.max(2, (g.cents / max) * 100)}%`, background: g.color }} />
                </div>
                <span className={clsx('flex w-[124px] shrink-0 items-center justify-end gap-1 text-[11px] tabular', onSelect && 'mr-6')}>
                  {prevBy && (c === null
                    ? (prev === 0 ? <span className="text-slate-400">nuevo</span> : null)
                    : Math.abs(c) < 1 ? <span className="text-slate-400">igual</span> : (
                      <span className={clsx('inline-flex items-center gap-0.5', good ? 'text-emerald-600' : 'text-red-600')}>
                        {c > 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}{fmtPct(c)}
                      </span>
                    ))}
                  <span className="text-slate-400">· {g.count} mov.</span>
                </span>
              </div>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Columnas por mes, pulsables (más fáciles de tocar en el móvil que un gráfico) */
export function MonthColumns({ data, color = '#2a78d6', onSelect, selected }: {
  data: { month: string; value: number }[]
  color?: string
  onSelect?: (month: string) => void
  selected?: string | null
}) {
  const max = Math.max(1, ...data.map((d) => Math.abs(d.value)))
  return (
    <div className="-mx-1 flex h-36 items-end gap-1 overflow-x-auto px-1 pb-1">
      {data.map((d) => (
        <button
          key={d.month}
          type="button"
          disabled={!onSelect}
          onClick={() => onSelect?.(d.month)}
          title={`${monthShort(d.month)}: ${formatCents(d.value)}`}
          className={clsx('flex h-full min-w-8 flex-1 flex-col items-center justify-end gap-1 rounded-lg px-0.5 pt-1 enabled:hover:bg-slate-50',
            selected === d.month && 'bg-slate-100')}
        >
          <span className="text-[9px] leading-none text-slate-500 tabular">{d.value ? formatCentsCompact(d.value).replace(/\s?€/, '') : ''}</span>
          <span className="flex min-h-0 w-full flex-1 items-end justify-center">
            <span className="w-full max-w-7 origin-bottom animate-grow-y rounded-t-md" style={{ height: `${(Math.abs(d.value) / max) * 100}%`, background: d.value < 0 ? '#e34948' : color, minHeight: d.value ? 3 : 0 }} />
          </span>
          <span className="text-[10px] leading-none text-slate-500 capitalize">{monthShort(d.month).split(' ')[0]}</span>
        </button>
      ))}
    </div>
  )
}
