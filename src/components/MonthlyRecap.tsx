import { clsx } from 'clsx'
import { ArrowDownLeft, ArrowUpRight, BarChart3, Check, ChevronLeft, ChevronRight, Landmark, Lightbulb, PiggyBank, Share2, TrendingDown, TrendingUp } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccounts, useCategories, useNetWorthSeries, usePeriodTransactions } from '../hooks/data'
import { addMonths, endOfMonth, monthLong, monthShort, periodFor, todayISO } from '../lib/dates'
import { formatCents } from '../lib/money'
import {
  buildInsights, change, expenseByCategory, fmtPct, recapHeadline, recapMonth, shouldShowRecap, summaryText, totals,
} from '../lib/stats'
import type { AccountKind, Category } from '../lib/types'
import { useAuth } from '../providers/AuthProvider'
import { usePeriod } from '../providers/PeriodProvider'
import { DrillSheet, useDrill } from './DrillSheet'
import { GroupList } from './GroupList'
import { Button, CountUp, Modal, Skeleton } from './ui'

/*
 * Resumen del mes anterior. Se abre solo la primera vez que se entra en la app
 * en un mes nuevo, y desde Inicio con «Resumen de <mes>».
 * Recordar qué mes ya se ha visto es solo un detalle de pantalla de este
 * dispositivo (no son datos de dinero), por eso va en el almacenamiento local.
 */
const OPEN_EVENT = 'etxea:open-recap'
const seenKey = (uid: string) => `etxea.recap.seen.${uid}`

/** Abre el resumen de un mes (por defecto, el anterior) desde cualquier pantalla */
export function openMonthlyRecap(month?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: month ?? recapMonth(todayISO()) }))
}

function readSeen(uid: string): string | null {
  try { return localStorage.getItem(seenKey(uid)) } catch { return null }
}
function markSeen(uid: string, month: string) {
  try { localStorage.setItem(seenKey(uid), month) } catch { /* modo privado: se volverá a enseñar */ }
}

/** Se monta una vez en la app: decide si abrir el resumen y lo muestra */
export function MonthlyRecapHost() {
  const { user } = useAuth()
  const [month, setMonth] = useState<string | null>(null)
  const [auto, setAuto] = useState(false)

  useEffect(() => {
    const onOpen = (e: Event) => { setAuto(false); setMonth((e as CustomEvent<string>).detail) }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  // Primera vez en un mes nuevo: abre el resumen del anterior (con un pequeño margen para que cargue Inicio)
  useEffect(() => {
    if (!user) return
    const today = todayISO()
    if (!shouldShowRecap(today, readSeen(user.id))) return
    const t = setTimeout(() => { setAuto(true); setMonth(recapMonth(today)) }, 900)
    return () => clearTimeout(t)
  }, [user])

  const close = () => {
    if (user && month) markSeen(user.id, recapMonth(todayISO()))
    setMonth(null)
  }

  if (!month) return null
  return <RecapSheet month={month} onMonth={(m) => { setAuto(false); setMonth(m) }} onClose={close} auto={auto} />
}

function RecapSheet({ month, onMonth, onClose, auto }: { month: string; onMonth: (m: string) => void; onClose: () => void; auto: boolean }) {
  const to = endOfMonth(month)
  const prevMonth = addMonths(month, -1)
  const cur = usePeriodTransactions(month, to)
  const prev = usePeriodTransactions(prevMonth, endOfMonth(prevMonth))
  const nw = useNetWorthSeries(prevMonth, to)
  const accounts = useAccounts()
  const categories = useCategories()
  const drill = useDrill()
  const navigate = useNavigate()
  const { setPeriod } = usePeriod()
  const [copied, setCopied] = useState(false)

  const lk = useMemo(() => {
    const cat = new Map((categories.data ?? []).map((c) => [c.id, c]))
    const acc = new Map((accounts.data ?? []).map((a) => [a.id, a]))
    return {
      cat: (id: string | null): Category | null => (id ? cat.get(id) ?? null : null),
      kindOf: (id: string): AccountKind | undefined => acc.get(id)?.kind,
    }
  }, [categories.data, accounts.data])

  const loading = cur.isLoading || prev.isLoading || !accounts.data || !categories.data
  const rows = useMemo(() => cur.data ?? [], [cur.data])
  const curT = useMemo(() => totals(rows, lk.kindOf), [rows, lk])
  const prevT = useMemo(() => (prev.data ? totals(prev.data, lk.kindOf) : null), [prev.data, lk])
  const curCats = useMemo(() => expenseByCategory(rows, lk.cat), [rows, lk])
  const prevCats = useMemo(() => (prev.data ? expenseByCategory(prev.data, lk.cat) : null), [prev.data, lk])
  const period = periodFor('month', month)
  const insights = useMemo(
    () => (loading ? [] : buildInsights({ period, cur: curT, prev: prevT?.count ? prevT : null, curCats, prevCats: prevT?.count ? prevCats : null, rows }).slice(curT.income > 0 || curT.expense > 0 ? 1 : 0)),
    [loading, period.from, curT, prevT, curCats, prevCats, rows], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Al abrirse solo: si ese mes no tiene nada (cuenta nueva), no molesta
  useEffect(() => {
    if (auto && cur.data && cur.data.length === 0) onClose()
  }, [auto, cur.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const series = nw.data ?? []
  const nwEnd = series.find((p) => p.month === month)?.net_worth_cents
  const nwStart = series.find((p) => p.month === prevMonth)?.net_worth_cents
  const title = `Resumen de ${monthLong(month)}`
  const vs = monthShort(prevMonth)
  const canNext = addMonths(month, 1) <= recapMonth(todayISO())

  const share = async () => {
    const text = summaryText(title, curT, [{ tone: 'neutral', text: recapHeadline(month, curT) }, ...insights], curCats)
    try {
      if (navigator.share) await navigator.share({ title, text })
      else { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500) }
    } catch { /* compartir cancelado */ }
  }
  const toStats = () => {
    setPeriod(period)
    onClose()
    navigate('/estadisticas')
  }

  return (
    <>
      <Modal open={!drill.current} onClose={onClose} title={title} wide footer={<>
        <Button variant="secondary" className="flex-1 px-2 sm:flex-none sm:px-4" onClick={share} disabled={loading || !curT.count}>
          {copied ? <><Check className="size-4" />Copiado</> : <><Share2 className="size-4" />Compartir</>}
        </Button>
        <Button variant="secondary" className="flex-1 px-2 sm:flex-none sm:px-4" onClick={toStats}><BarChart3 className="size-4" />Estadísticas</Button>
        <Button className="w-full sm:w-auto" onClick={onClose}>Entendido</Button>
      </>}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <button onClick={() => onMonth(prevMonth)} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100">
            <ChevronLeft className="size-4" />{monthShort(prevMonth)}
          </button>
          <span className="min-w-0 truncate text-center text-xs text-slate-400">Toca una categoría</span>
          <button onClick={() => onMonth(addMonths(month, 1))} disabled={!canNext}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 disabled:invisible">
            {monthShort(addMonths(month, 1))}<ChevronRight className="size-4" />
          </button>
        </div>

        {loading ? <Skeleton rows={6} /> : (
          <div className="space-y-5 animate-page">
            <div className={clsx('rounded-2xl p-4', curT.savings >= 0 ? 'bg-emerald-50' : 'bg-red-50')}>
              <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500"><PiggyBank className="size-3.5" />Ahorro del mes</p>
              <p className={clsx('mt-1 text-3xl font-semibold tracking-tight tabular', curT.savings >= 0 ? 'text-emerald-700' : 'text-red-600')}>
                <CountUp cents={curT.savings} />
              </p>
              <p className="mt-1 text-sm text-slate-700">{recapHeadline(month, curT)}</p>
            </div>

            <div className="grid grid-cols-2 gap-2 stagger sm:grid-cols-4">
              <Tile label="Ingresos" icon={<ArrowDownLeft className="size-3.5" />} cents={curT.income} prev={prevT?.count ? prevT.income : undefined} higherIsGood vs={vs} />
              <Tile label="Gastos" icon={<ArrowUpRight className="size-3.5" />} cents={curT.expense} prev={prevT?.count ? prevT.expense : undefined} vs={vs} />
              <Tile label="Invertido" icon={<TrendingUp className="size-3.5" />} cents={curT.invested} prev={prevT?.count ? prevT.invested : undefined} higherIsGood vs={vs} />
              <Tile label="Patrimonio" icon={<Landmark className="size-3.5" />} cents={nwEnd} delta={nwEnd !== undefined && nwStart !== undefined ? nwEnd - nwStart : undefined} />
            </div>

            <section>
              <h3 className="mb-1 text-sm font-semibold text-slate-700">¿En qué se ha ido el dinero?</h3>
              <GroupList groups={curCats} previous={prevT?.count ? prevCats : null} limit={5} total={curT.expense} emptyText="Sin gastos este mes"
                onSelect={(g) => drill.open({ from: month, to, mode: 'expense', title: `${g.name} · ${monthLong(month)}`, color: g.color, categoryId: g.key })} />
              {!!prevT?.count && <p className="mt-1 text-xs text-slate-400">Las flechas comparan con {monthLong(prevMonth)}.</p>}
            </section>

            {insights.length > 0 && (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700"><Lightbulb className="size-4 text-amber-500" />Lo más destacado</h3>
                <ul className="space-y-2.5 stagger">
                  {insights.map((i, n) => (
                    <li key={n} className="flex gap-2.5 text-sm text-slate-700">
                      <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', i.tone === 'good' ? 'bg-emerald-500' : i.tone === 'bad' ? 'bg-red-500' : 'bg-slate-300')} />
                      <span>{i.text}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </Modal>
      <DrillSheet drill={drill} />
    </>
  )
}

function Tile({ label, icon, cents, prev, delta, higherIsGood, vs }: {
  label: string; icon: ReactNode; cents?: number; prev?: number; delta?: number; higherIsGood?: boolean; vs?: string
}) {
  const c = prev !== undefined && cents !== undefined ? change(cents, prev) : null
  const good = c !== null && (higherIsGood ? c > 0 : c < 0)
  return (
    <div className="min-w-0 rounded-2xl bg-white p-3 ring-1 ring-slate-200/70">
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">{icon}{label}</p>
      <p className="mt-1 truncate text-lg font-semibold tracking-tight tabular">
        {cents === undefined ? <span className="inline-block h-6 w-20 rounded skeleton" /> : formatCents(cents)}
      </p>
      {c !== null && Math.abs(c) >= 1 && (
        <p className={clsx('flex items-center gap-1 truncate text-[11px]', good ? 'text-emerald-600' : 'text-red-600')}>
          {c > 0 ? <TrendingUp className="size-3 shrink-0" /> : <TrendingDown className="size-3 shrink-0" />}{fmtPct(c)} vs {vs}
        </p>
      )}
      {delta !== undefined && delta !== 0 && (
        <p className={clsx('flex items-center gap-1 truncate text-[11px]', delta > 0 ? 'text-emerald-600' : 'text-red-600')}>
          {delta > 0 ? <TrendingUp className="size-3 shrink-0" /> : <TrendingDown className="size-3 shrink-0" />}
          {delta > 0 ? '+' : '−'}{formatCents(Math.abs(delta))} en el mes
        </p>
      )}
    </div>
  )
}
