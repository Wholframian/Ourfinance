import { clsx } from 'clsx'
import { ArrowDownLeft, ArrowUpRight, Check, ChevronRight, Lightbulb, PiggyBank, Share2, TrendingDown, TrendingUp } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Donut, MonthlyBars, PercentBars, SERIES, ShareBar, StackedMonthlyBars, TrendArea, DonutWithTable } from '../components/charts'
import { DrillSheet, rangeLabel, useDrill, type Drill, type DrillMode } from '../components/DrillSheet'
import { GroupList } from '../components/GroupList'
import { PageHeader } from '../components/Layout'
import { PeriodFilter } from '../components/PeriodFilter'
import { Card, ErrorBox, PageLoader, Segmented, Select } from '../components/ui'
import { useAccounts, useCategories, useContributions, useMonthlyFlows, useNetWorthSeries, usePeriodTransactions } from '../hooks/data'
import {
  useExpenseByPayer, useHouseholdNetWorth, useHouseholdNetWorthSeries, useNetWorthBreakdown,
} from '../hooks/phase3'
import { endOfMonth, monthLong, monthShort, periodLabel, todayISO } from '../lib/dates'
import { memberSeriesColor } from '../lib/members'
import { formatCents } from '../lib/money'
import {
  buildInsights, byAccount, change, expenseByCategory, expenseByLeaf, fmtPct, incomeByCategory, NO_CATEGORY,
  previousPeriod, summaryText, totals, type Group, type Totals,
} from '../lib/stats'
import { ASSET_TYPE_LABEL, type AccountKind, type AssetType, type Category, type Visibility } from '../lib/types'
import { useAuth } from '../providers/AuthProvider'
import { useHousehold } from '../providers/HouseholdProvider'
import { usePeriod } from '../providers/PeriodProvider'
import { trendWindow } from './Dashboard'
import { ASSET_COLOR } from './Investments'

type Tab = 'resumen' | 'gastos' | 'ingresos' | 'evolucion' | 'patrimonio'
const TABS: { value: Tab; label: string }[] = [
  { value: 'resumen', label: 'Resumen' },
  { value: 'gastos', label: 'Gastos' },
  { value: 'ingresos', label: 'Ingresos' },
  { value: 'evolucion', label: 'Evolución' },
  { value: 'patrimonio', label: 'Patrimonio' },
]

export function StatsPage() {
  const { period } = usePeriod()
  const [params, setParams] = useSearchParams()
  const tab = (TABS.some((t) => t.value === params.get('vista')) ? params.get('vista') : 'resumen') as Tab
  const setTab = (t: Tab) => setParams((p) => { p.set('vista', t); return p }, { replace: true })
  const [visibility, setVisibility] = useState<Visibility | 'all'>('all')
  const vis = visibility === 'all' ? null : visibility
  const drill = useDrill()

  const prevP = previousPeriod(period)
  const cur = usePeriodTransactions(period.from, period.to)
  const prev = usePeriodTransactions(prevP.from, prevP.to, tab !== 'patrimonio')
  const accounts = useAccounts()
  const categories = useCategories()

  const lk = useMemo(() => {
    const cat = new Map((categories.data ?? []).map((c) => [c.id, c]))
    const acc = new Map((accounts.data ?? []).map((a) => [a.id, a]))
    return {
      cat: (id: string | null): Category | null => (id ? cat.get(id) ?? null : null),
      kindOf: (id: string): AccountKind | undefined => acc.get(id)?.kind,
      accountName: (id: string) => acc.get(id)?.name ?? null,
    }
  }, [categories.data, accounts.data])

  const curRows = useMemo(() => (cur.data ?? []).filter((t) => !vis || t.visibility === vis), [cur.data, vis])
  const prevRows = useMemo(() => (prev.data ?? []).filter((t) => !vis || t.visibility === vis), [prev.data, vis])
  const curT = useMemo(() => totals(curRows, lk.kindOf), [curRows, lk])
  const prevT = useMemo(() => (prev.data ? totals(prevRows, lk.kindOf) : null), [prev.data, prevRows, lk])
  const curCats = useMemo(() => expenseByCategory(curRows, lk.cat), [curRows, lk])
  const prevCats = useMemo(() => (prev.data ? expenseByCategory(prevRows, lk.cat) : null), [prev.data, prevRows, lk])

  const base = { from: period.from, to: period.to, visibility: vis }
  const pLabel = periodLabel(period)
  const openMode = (mode: DrillMode, title: string) => drill.open({ ...base, mode, title })
  const openMonth = (m: string) => drill.open({ from: m, to: endOfMonth(m), visibility: vis, mode: 'all', title: `Resumen de ${monthLong(m)}` })

  return (
    <>
      <PageHeader title="Estadísticas" subtitle={`${pLabel} · pulsa cualquier bloque para ver sus movimientos`} actions={<PeriodFilter />} />

      <div className="mb-5 flex flex-col gap-3">
        <div role="tablist" aria-label="Secciones" className="grid grid-cols-5 gap-1 rounded-xl bg-slate-100 p-1 sm:inline-grid sm:self-start">
          {TABS.map((t) => (
            <button key={t.value} role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)}
              className={clsx('truncate rounded-lg px-1 py-2 text-xs font-medium transition-colors sm:px-4',
                tab === t.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
              {t.label}
            </button>
          ))}
        </div>
        {tab !== 'patrimonio' && (
          <Segmented value={visibility} onChange={setVisibility} className="self-start" options={[
            { value: 'all', label: 'Todo lo que veo' },
            { value: 'personal', label: 'Mis personales' },
            { value: 'shared', label: 'Compartidos' },
          ]} />
        )}
      </div>
      <ErrorBox error={cur.error ?? prev.error} onRetry={() => { cur.refetch(); prev.refetch() }} />

      {tab === 'resumen' && (
        <SummaryTab loading={cur.isLoading} curT={curT} prevT={prevT} curRows={curRows} curCats={curCats} prevCats={prevCats}
          vis={vis} onMode={openMode} onMonth={openMonth} onCategory={(g) => drill.open({ ...base, mode: 'expense', title: g.name, color: g.color, categoryId: g.key })}
          onAll={() => setTab('gastos')} />
      )}
      {tab === 'gastos' && (
        <ExpensesTab loading={cur.isLoading} rows={curRows} cats={curCats} prevCats={prevCats} total={curT.expense} lk={lk} base={base} onDrill={drill.open} />
      )}
      {tab === 'ingresos' && (
        <IncomeTab loading={cur.isLoading} rows={curRows} prevRows={prev.data ? prevRows : null} total={curT.income} lk={lk} base={base} onDrill={drill.open} />
      )}
      {tab === 'evolucion' && <EvolutionTab vis={vis} onMonth={openMonth} onDrill={drill.open} />}
      {tab === 'patrimonio' && <NetWorthTab />}

      <DrillSheet drill={drill} />
    </>
  )
}

// ---------------------------------------------------------------- Resumen
function SummaryTab({ loading, curT, prevT, curRows, curCats, prevCats, vis, onMode, onMonth, onCategory, onAll }: {
  loading: boolean; curT: Totals; prevT: Totals | null; curRows: Parameters<typeof buildInsights>[0]['rows']
  curCats: Group[]; prevCats: Group[] | null; vis: Visibility | null
  onMode: (m: DrillMode, title: string) => void; onMonth: (m: string) => void; onCategory: (g: Group) => void; onAll: () => void
}) {
  const { period } = usePeriod()
  const win = period.kind === 'month' ? trendWindow(period.to, period.from) : { from: period.from, to: period.to }
  const flows = useMonthlyFlows(win.from, win.to, null, vis)
  const [copied, setCopied] = useState(false)
  const pLabel = periodLabel(period)
  const prevP = previousPeriod(period)
  const vsLabel = period.kind === 'custom' ? 'periodo anterior' : periodLabel(prevP)
  const vsShort = period.kind === 'month' ? monthShort(prevP.from) : period.kind === 'custom' ? 'anterior' : periodLabel(prevP).replace('.º trimestre', 'T')
  const insights = buildInsights({ period, cur: curT, prev: prevT, curCats, prevCats, rows: curRows, today: todayISO() })

  const share = async () => {
    const text = summaryText(`Resumen ${pLabel}`, curT, insights, curCats)
    try {
      if (navigator.share) await navigator.share({ title: `Resumen ${pLabel}`, text })
      else { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500) }
    } catch { /* compartir cancelado */ }
  }

  const months = (flows.data ?? []).filter((f) => f.income_cents || f.expense_cents || f.invested_cents)
  const sum = months.reduce((a, f) => ({ inc: a.inc + f.income_cents, exp: a.exp + f.expense_cents, sav: a.sav + f.savings_cents }), { inc: 0, exp: 0, sav: 0 })

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Ingresos" icon={<ArrowDownLeft className="size-3.5" />} cents={curT.income} prev={prevT?.income} higherIsGood vs={vsShort} loading={loading}
          onClick={() => onMode('income', `Ingresos · ${pLabel}`)} />
        <Kpi label="Gastos" icon={<ArrowUpRight className="size-3.5" />} cents={curT.expense} prev={prevT?.expense} vs={vsShort} loading={loading}
          onClick={() => onMode('expense', `Gastos · ${pLabel}`)} />
        <Kpi label="Ahorro" icon={<PiggyBank className="size-3.5" />} cents={curT.savings} prev={prevT?.savings} higherIsGood vs={vsShort} loading={loading}
          extra={curT.savingsRate !== null ? `${fmtPct(curT.savingsRate)} de lo ingresado` : undefined}
          onClick={() => onMode('all', `Resumen · ${pLabel}`)} />
        <Kpi label="Invertido" icon={<TrendingUp className="size-3.5" />} cents={curT.invested} prev={prevT?.invested} higherIsGood vs={vsShort} loading={loading}
          onClick={() => onMode('invested', `Invertido · ${pLabel}`)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><Lightbulb className="size-4 text-amber-500" />Resumen de {pLabel}</span>}
          action={!loading && curT.count > 0 && (
            <button onClick={share} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
              {copied ? <><Check className="size-4" />Copiado</> : <><Share2 className="size-4" />Compartir</>}
            </button>
          )}>
          {loading ? <PageLoader /> : (
            <ul className="space-y-2.5">
              {insights.map((i, n) => (
                <li key={n} className="flex gap-2.5 text-sm text-slate-700">
                  <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', i.tone === 'good' ? 'bg-emerald-500' : i.tone === 'bad' ? 'bg-red-500' : 'bg-slate-300')} />
                  <span>{i.text}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="¿En qué se ha ido el dinero?" action={curCats.length > 5 && <button onClick={onAll} className="text-sm font-medium text-slate-500 hover:text-slate-900">Ver todo</button>}>
          {loading ? <PageLoader /> : <GroupList groups={curCats} previous={prevCats} limit={5} total={curT.expense} onSelect={onCategory} emptyText="Sin gastos en este periodo" />}
          {!!prevCats?.length && !loading && <p className="mt-2 text-xs text-slate-400">Las flechas comparan con {vsLabel}.</p>}
        </Card>
      </div>

      <Card title={period.kind === 'month' ? 'Mes a mes · últimos 12 meses' : `Mes a mes · ${pLabel}`}>
        {flows.isLoading ? <PageLoader /> : !months.length ? <p className="py-6 text-center text-sm text-slate-500">Sin movimientos.</p> : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full text-[13px] sm:text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="px-2 py-2 font-medium">Mes</th>
                  <th className="px-2 py-2 text-right font-medium">Ingresos</th>
                  <th className="px-2 py-2 text-right font-medium">Gastos</th>
                  <th className="px-2 py-2 text-right font-medium">Ahorro</th>
                  <th className="hidden w-6 sm:table-cell" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...months].reverse().map((f) => (
                  <tr key={f.month} className="cursor-pointer hover:bg-slate-50 active:bg-slate-100" onClick={() => onMonth(f.month)}>
                    <td className="px-2 py-2.5 font-medium whitespace-nowrap capitalize"><span className="sm:hidden">{monthShort(f.month)}</span><span className="hidden sm:inline">{monthLong(f.month)}</span></td>
                    <td className="px-1.5 py-2.5 text-right whitespace-nowrap text-sky-700 tabular">{formatCents(f.income_cents)}</td>
                    <td className="px-1.5 py-2.5 text-right whitespace-nowrap tabular">{formatCents(f.expense_cents)}</td>
                    <td className={clsx('px-1.5 py-2.5 text-right whitespace-nowrap font-semibold tabular', f.savings_cents >= 0 ? 'text-emerald-600' : 'text-red-600')}>{formatCents(f.savings_cents)}</td>
                    <td className="hidden pr-2 text-slate-300 sm:table-cell"><ChevronRight className="size-4" /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 text-sm">
                <tr>
                  <td className="px-2 py-2.5 font-semibold">Total</td>
                  <td className="px-1.5 py-2.5 text-right whitespace-nowrap font-semibold text-sky-700 tabular">{formatCents(sum.inc)}</td>
                  <td className="px-1.5 py-2.5 text-right whitespace-nowrap font-semibold tabular">{formatCents(sum.exp)}</td>
                  <td className={clsx('px-1.5 py-2.5 text-right whitespace-nowrap font-semibold tabular', sum.sav >= 0 ? 'text-emerald-600' : 'text-red-600')}>{formatCents(sum.sav)}</td>
                  <td className="hidden sm:table-cell" />
                </tr>
                <tr className="text-slate-500">
                  <td className="px-2 pb-2.5">Media</td>
                  <td className="px-1.5 pb-2.5 text-right whitespace-nowrap tabular">{formatCents(Math.round(sum.inc / months.length))}</td>
                  <td className="px-1.5 pb-2.5 text-right whitespace-nowrap tabular">{formatCents(Math.round(sum.exp / months.length))}</td>
                  <td className="px-1.5 pb-2.5 text-right whitespace-nowrap tabular">{formatCents(Math.round(sum.sav / months.length))}</td>
                  <td className="hidden sm:table-cell" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-400">Pulsa un mes para ver su resumen y sus movimientos.</p>
      </Card>
    </div>
  )
}

function Kpi({ label, icon, cents, prev, higherIsGood, vs, extra, loading, onClick }: {
  label: string; icon: ReactNode; cents: number; prev?: number; higherIsGood?: boolean; vs: string; extra?: string; loading: boolean; onClick: () => void
}) {
  const c = prev !== undefined ? change(cents, prev) : null
  const good = c !== null && (higherIsGood ? c > 0 : c < 0)
  return (
    <button onClick={onClick} className="group min-w-0 rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200/70 transition hover:ring-slate-300 active:bg-slate-50 min-[380px]:p-4">
      <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500">{icon}{label}<ChevronRight className="ml-auto size-4 text-slate-300 group-hover:text-slate-500" /></span>
      <span className={clsx('mt-1.5 block truncate text-lg font-semibold tracking-tight tabular sm:text-2xl', label === 'Ahorro' && cents < 0 && 'text-red-600')}>
        {loading ? <span className="inline-block h-7 w-24 animate-pulse rounded bg-slate-200/60" /> : formatCents(cents)}
      </span>
      {extra && <span className="block truncate text-xs text-slate-500">{extra}</span>}
      {!loading && c !== null && Math.abs(c) >= 1 && (
        <span className={clsx('mt-0.5 flex items-center gap-1 truncate text-[11px]', good ? 'text-emerald-600' : 'text-red-600')}>
          {c > 0 ? <TrendingUp className="size-3 shrink-0" /> : <TrendingDown className="size-3 shrink-0" />}
          {fmtPct(c)} vs {vs}
        </span>
      )}
    </button>
  )
}

// ---------------------------------------------------------------- Gastos
interface Lookups { cat: (id: string | null) => Category | null; kindOf: (id: string) => AccountKind | undefined; accountName: (id: string) => string | null }
type Base = { from: string; to: string; visibility: Visibility | null }

function ExpensesTab({ loading, rows, cats, prevCats, total, lk, base, onDrill }: {
  loading: boolean; rows: Parameters<typeof buildInsights>[0]['rows']; cats: Group[]; prevCats: Group[] | null; total: number; lk: Lookups; base: Base; onDrill: (d: Drill) => void
}) {
  const { period } = usePeriod()
  const { members } = useHousehold()
  const win = period.kind === 'month' ? trendWindow(period.to, period.from) : { from: period.from, to: period.to }
  const flows = useMonthlyFlows(win.from, win.to, null, base.visibility)
  const byPayer = useExpenseByPayer(period.from, period.to)
  const leaves = useMemo(() => expenseByLeaf(rows, lk.cat), [rows, lk])
  const accs = useMemo(() => byAccount(rows, 'expense', lk.accountName), [rows, lk])
  const sharedByPayer = (byPayer.data ?? []).filter((r) => r.visibility === 'shared')
  const openCat = (g: Group) => onDrill({ ...base, mode: 'expense', title: g.name, color: g.color, categoryId: g.key })

  if (loading) return <PageLoader />
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={`Gastos por categoría · ${formatCents(total)}`} className="lg:row-span-2">
        <Donut slices={cats.map((c) => ({ name: c.name, value: c.cents, color: c.color }))} totalLabel="Gastado"
          onSelect={(s) => { const g = cats.find((c) => c.name === s.name); if (g) openCat(g) }} />
        <div className="mt-4"><GroupList groups={cats} previous={prevCats} total={total} onSelect={openCat} emptyText="Sin gastos en este periodo" /></div>
        <p className="mt-2 text-xs text-slate-400">Pulsa una categoría para ver sus subcategorías y movimientos.</p>
      </Card>

      <Card title="Dónde se va más dinero">
        <GroupList groups={leaves.map((l) => ({ ...l, name: l.parentName && l.parentName !== l.name ? `${l.name} · ${l.parentName}` : l.name }))} limit={8} total={total}
          onSelect={(g) => {
            const l = leaves.find((x) => x.key === g.key)!
            onDrill({ ...base, mode: 'expense', title: l.parentName && l.parentName !== l.name ? `${l.parentName} › ${l.name}` : l.name, color: l.color, categoryId: l.categoryId, subcategoryId: l.subcategoryId })
          }} />
      </Card>

      <Card title="Gastos por cuenta">
        <GroupList groups={accs} total={total} onSelect={(g) => g.key !== NO_CATEGORY && onDrill({ ...base, mode: 'expense', title: `Gastos · ${g.name}`, color: g.color, accountId: g.key })} />
      </Card>

      <Card title="Gastos personales y compartidos por mes">
        {flows.isLoading ? <PageLoader /> : (
          <StackedMonthlyBars data={(flows.data ?? []) as never} onSelectMonth={(m) => onDrill({ from: m, to: endOfMonth(m), visibility: base.visibility, mode: 'expense', title: `Gastos · ${monthLong(m)}` })} series={[
            { key: 'personal_expense_cents', label: 'Mis personales', color: SERIES[2] },
            { key: 'shared_expense_cents', label: 'Compartidos', color: SERIES[0] },
          ]} />
        )}
        <p className="mt-2 text-xs text-slate-400">Pulsa una columna para ver los gastos de ese mes.</p>
      </Card>

      <Card title="Gastos compartidos según quién paga">
        {byPayer.isLoading ? <PageLoader /> : !sharedByPayer.length ? <p className="text-sm text-slate-500">Sin gastos compartidos en este periodo.</p> : (
          <ShareBar parts={members.map((m, i) => ({
            label: m.profile?.full_name ?? 'Miembro',
            value: sharedByPayer.filter((r) => r.user_id === m.user_id).reduce((a, r) => a + r.expense_cents, 0),
            color: memberSeriesColor(i),
          }))} />
        )}
        <p className="mt-3 text-xs text-slate-500">Incluye lo pagado desde la cuenta común por quien registró el gasto.</p>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Ingresos
function IncomeTab({ loading, rows, prevRows, total, lk, base, onDrill }: {
  loading: boolean; rows: Parameters<typeof buildInsights>[0]['rows']; prevRows: Parameters<typeof buildInsights>[0]['rows'] | null; total: number; lk: Lookups; base: Base; onDrill: (d: Drill) => void
}) {
  const { period } = usePeriod()
  const { members } = useHousehold()
  const win = period.kind === 'month' ? trendWindow(period.to, period.from) : { from: period.from, to: period.to }
  const contrib = useContributions(win.from, win.to)
  const groups = useMemo(() => incomeByCategory(rows, lk.cat), [rows, lk])
  const prevGroups = useMemo(() => (prevRows ? incomeByCategory(prevRows, lk.cat) : null), [prevRows, lk])
  const accs = useMemo(() => byAccount(rows, 'income', lk.accountName), [rows, lk])
  const open = (g: Group) => {
    const c = lk.cat(g.key === NO_CATEGORY ? null : g.key)
    const filter = !c ? { categoryId: NO_CATEGORY } : c.parent_id ? { categoryId: c.parent_id, subcategoryId: c.id } : { categoryId: c.id, subcategoryId: NO_CATEGORY }
    onDrill({ ...base, mode: 'income', title: `Ingresos · ${g.name}`, color: g.color, ...filter })
  }
  const contribData = Object.values(
    (contrib.data ?? []).reduce<Record<string, Record<string, number | string>>>((m, c) => {
      m[c.month] ??= { month: c.month }
      m[c.month][`m_${c.user_id}`] = c.contribution_cents
      return m
    }, {}),
  ).sort((a, b) => String(a.month).localeCompare(String(b.month)))

  if (loading) return <PageLoader />
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={`Ingresos por concepto · ${formatCents(total)}`} className="lg:row-span-2">
        <Donut slices={groups.map((c) => ({ name: c.name, value: c.cents, color: c.color }))} totalLabel="Ingresado"
          onSelect={(s) => { const g = groups.find((c) => c.name === s.name); if (g) open(g) }} />
        <div className="mt-4"><GroupList groups={groups} previous={prevGroups} total={total} higherIsGood onSelect={open} emptyText="Sin ingresos en este periodo" /></div>
      </Card>
      <Card title="Ingresos por cuenta">
        <GroupList groups={accs} total={total} onSelect={(g) => g.key !== NO_CATEGORY && onDrill({ ...base, mode: 'income', title: `Ingresos · ${g.name}`, color: g.color, accountId: g.key })} emptyText="Sin ingresos en este periodo" />
      </Card>
      <Card title="Aportaciones a lo común de cada uno">
        {contrib.isLoading ? <PageLoader /> : (
          <StackedMonthlyBars data={contribData} series={members.map((m, i) => ({ key: `m_${m.user_id}`, label: m.profile?.full_name ?? 'Miembro', color: memberSeriesColor(i) }))} />
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Evolución
function EvolutionTab({ vis, onMonth, onDrill }: { vis: Visibility | null; onMonth: (m: string) => void; onDrill: (d: Drill) => void }) {
  const { period } = usePeriod()
  const categories = useCategories()
  const [categoryId, setCategoryId] = useState('')
  const win = period.kind === 'month' ? trendWindow(period.to, period.from) : { from: period.from, to: period.to }
  const flows = useMonthlyFlows(win.from, win.to, categoryId || null, vis)
  const parents = (categories.data ?? []).filter((c) => !c.parent_id && c.kind === 'expense')
  const parent = parents.find((p) => p.id === categoryId)

  const savingsRate = (flows.data ?? []).map((f) => ({
    month: f.month,
    rate: f.income_cents > 0 ? Math.round((f.savings_cents / f.income_cents) * 1000) / 10 : null,
  }))
  const savingsCumulative = (flows.data ?? []).map((f, i, all) => ({
    month: f.month, cumulative: all.slice(0, i + 1).reduce((a, x) => a + x.savings_cents, 0),
  }))

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={parent ? `Gasto mensual · ${parent.name}` : 'Ingresos, gastos e inversión'} className="lg:col-span-2"
        action={<Select aria-label="Categoría" className="w-auto max-w-40" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Todo</option>
          {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>}>
        {flows.isLoading ? <PageLoader /> : (
          <MonthlyBars data={(flows.data ?? []) as never}
            onSelectMonth={(m) => parent
              ? onDrill({ from: m, to: endOfMonth(m), visibility: vis, mode: 'expense', title: `${parent.name} · ${monthLong(m)}`, categoryId: parent.id })
              : onMonth(m)}
            series={parent
              ? [{ key: 'expense_cents', label: 'Gasto', color: SERIES[1] }]
              : [{ key: 'income_cents', label: 'Ingresos', color: SERIES[0] }, { key: 'expense_cents', label: 'Gastos', color: SERIES[1] }, { key: 'invested_cents', label: 'Invertido', color: SERIES[3] }]} />
        )}
        <p className="mt-2 text-xs text-slate-400">Pulsa una columna para ver ese mes en detalle. {rangeLabel(win.from, win.to)}.</p>
      </Card>

      <Card title="Ahorro acumulado">
        {flows.isLoading ? <PageLoader /> : <TrendArea data={savingsCumulative} dataKey="cumulative" label="Ahorro acumulado" color={SERIES[2]} />}
        <p className="mt-2 text-xs text-slate-500">Suma de (ingresos − gastos) mes a mes.</p>
      </Card>

      <Card title="Tasa de ahorro mensual">
        {flows.isLoading ? <PageLoader /> : <PercentBars data={savingsRate} dataKey="rate" label="Ahorro sobre ingresos" />}
        <p className="mt-2 text-xs text-slate-500">En rojo, los meses en que se gastó más de lo ingresado.</p>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Patrimonio
function NetWorthTab() {
  const { period } = usePeriod()
  const { members, profileById } = useHousehold()
  const { user } = useAuth()
  const win = period.kind === 'month' ? trendWindow(period.to, period.from) : { from: period.from, to: period.to }
  const netWorth = useNetWorthSeries(win.from, win.to)
  const breakdown = useNetWorthBreakdown(period.to)
  const joint = useHouseholdNetWorth()
  const allSharing = !!joint.data?.length && joint.data.every((r) => r.is_sharing)
  const jointSeries = useHouseholdNetWorthSeries(win.from, win.to, allSharing)

  const comp: Record<string, { name: string; value: number; color: string }> = {}
  for (const r of breakdown.data ?? []) {
    const invAcc = r.source === 'account' && r.kind === 'investment'
    const key = r.source === 'investment' ? `i_${r.kind}` : invAcc ? 'a_investment' : r.visibility === 'shared' ? 'a_shared' : 'a_personal'
    const name = r.source === 'investment' ? ASSET_TYPE_LABEL[r.kind as AssetType] : invAcc ? 'Cuentas de inversión' : r.visibility === 'shared' ? 'Cuentas compartidas' : 'Mis cuentas'
    const color = r.source === 'investment' ? ASSET_COLOR[r.kind as AssetType] : invAcc ? SERIES[3] : r.visibility === 'shared' ? SERIES[0] : SERIES[2]
    comp[key] ??= { name, value: 0, color }
    comp[key].value += r.value_cents
  }
  const compTotal = (breakdown.data ?? []).reduce((a, r) => a + r.value_cents, 0)
  const memberIdx = new Map(members.map((m, i) => [m.user_id, i]))
  const jointData = Object.values(
    (jointSeries.data ?? []).reduce<Record<string, Record<string, number | string>>>((m, r) => {
      m[r.month] ??= { month: r.month }
      m[r.month][r.user_id ? `m_${r.user_id}` : 'shared'] = r.net_worth_cents
      return m
    }, {}),
  )
  const series = netWorth.data ?? []
  const first = series[0]?.net_worth_cents
  const last = series[series.length - 1]?.net_worth_cents

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Evolución de tu patrimonio">
        {netWorth.isLoading ? <PageLoader /> : <TrendArea data={series} dataKey="net_worth_cents" label="Patrimonio" />}
        {first !== undefined && last !== undefined && series.length > 1 && (
          <p className={clsx('mt-2 text-sm font-medium', last - first >= 0 ? 'text-emerald-600' : 'text-red-600')}>
            {last - first >= 0 ? '+' : '−'}{formatCents(Math.abs(last - first))} desde {monthLong(series[0].month)}
          </p>
        )}
        <p className="mt-1 text-xs text-slate-500">Tus cuentas, las compartidas y el valor de la cartera al final de cada mes.</p>
      </Card>
      <Card title={`Composición · ${formatCents(compTotal)}`}>
        {breakdown.isLoading ? <PageLoader /> : <DonutWithTable slices={Object.values(comp)} emptyText="Sin patrimonio registrado" />}
        {Object.values(comp).some((c) => c.value < 0) && <p className="mt-2 text-xs text-slate-500">Los saldos negativos (p. ej. tarjetas) restan del total pero no aparecen en el gráfico.</p>}
      </Card>
      <Card title="Patrimonio conjunto" className="lg:col-span-2">
        {joint.isLoading ? <PageLoader /> : allSharing ? (
          jointSeries.isLoading ? <PageLoader /> : (
            <StackedMonthlyBars data={jointData} series={[
              ...members.map((m) => ({ key: `m_${m.user_id}`, label: m.profile?.full_name ?? 'Miembro', color: memberSeriesColor(memberIdx.get(m.user_id) ?? 0) })),
              { key: 'shared', label: 'Compartido', color: SERIES[6] },
            ]} />
          )
        ) : (
          <div className="space-y-2 text-sm text-slate-600">
            <p>Cada uno puede compartir el <strong>total</strong> de su patrimonio personal con el otro, sin enseñar cuentas ni movimientos. Cuando los dos lo activéis veréis aquí el patrimonio de la pareja.</p>
            <ul className="space-y-1">
              {(joint.data ?? []).filter((r) => r.user_id).map((r) => (
                <li key={r.user_id}>· {r.user_id === user?.id ? 'Tú' : profileById(r.user_id)?.full_name ?? 'Miembro'}: {r.is_sharing ? 'lo comparte' : 'no lo comparte'}</li>
              ))}
            </ul>
            <Link to="/ajustes" className="inline-block font-medium underline">Activarlo en Ajustes</Link>
          </div>
        )}
      </Card>
    </div>
  )
}
