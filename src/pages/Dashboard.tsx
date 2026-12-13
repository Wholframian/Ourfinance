import { CalendarCheck, ChevronRight, Landmark, PiggyBank, TrendingUp, User, Users, Wallet } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { DonutWithTable, GROUP_COLOR, NEUTRAL, SERIES, ShareBar, TrendArea } from '../components/charts'
import { MonthlyFlow } from '../components/MonthlyFlow'
import { openMonthlyRecap } from '../components/MonthlyRecap'
import { MODULES, PageHeader } from '../components/Layout'
import { PeriodFilter } from '../components/PeriodFilter'
import { TransactionList } from '../components/TransactionList'
import { DrillSheet, useDrill } from '../components/DrillSheet'
import { Card, ErrorBox, Segmented, Skeleton, StatCard } from '../components/ui'
import {
  useAccountFlows, useAccounts, useCategoryBreakdown, useContributions, useMonthlyFlows, useNetWorthSeries, usePeriodSummary, useTransactions,
} from '../hooks/data'
import { useAccountValues, useHouseholdNetWorth, useInvestments, usePositions } from '../hooks/phase3'
import { addMonths, endOfMonth, monthLong, periodLabel, startOfMonth, todayISO } from '../lib/dates'
import { formatCents } from '../lib/money'
import { recapMonth } from '../lib/stats'
import { useAuth } from '../providers/AuthProvider'
import { useHousehold } from '../providers/HouseholdProvider'
import { usePeriod } from '../providers/PeriodProvider'

/** Ventana de 12 meses que termina en el último mes del periodo elegido */
export function trendWindow(to: string, from: string) {
  const end = endOfMonth(to)
  const twelveBack = addMonths(startOfMonth(to), -11)
  return { from: from < twelveBack ? startOfMonth(from) : twelveBack, to: end }
}

export function DashboardPage() {
  const { user } = useAuth()
  const { household, profileById } = useHousehold()
  const { period } = usePeriod()
  const win = trendWindow(period.to, period.from)

  const accounts = useAccounts()
  const summary = usePeriodSummary(period.from, period.to)
  const [flowVis, setFlowVis] = useState<'all' | 'personal' | 'shared'>('all')
  const flows = useMonthlyFlows(win.from, win.to, null, flowVis === 'all' ? null : flowVis)
  const myContrib = useContributions(win.from, win.to)
  const netWorth = useNetWorthSeries(win.from, win.to)
  const cats = useCategoryBreakdown(period.from, period.to)
  const accFlows = useAccountFlows(period.from, period.to)
  const latest = useTransactions({}, 0, 8)
  const positions = usePositions()
  const investments = useInvestments()
  const joint = useHouseholdNetWorth()
  const values = useAccountValues()

  const list = (accounts.data ?? []).filter((a) => !a.is_archived || a.balance_cents !== 0)
  const portfolio = (positions.data ?? []).reduce((s, p) => s + p.value_cents, 0)
  // En las cuentas de inversión cuenta su valor (última actualización), no solo lo aportado
  const valueOf = (a: (typeof list)[number]) => (a.kind === 'investment' ? values.data?.get(a.id)?.value_cents : undefined) ?? a.balance_cents
  const total = list.reduce((s, a) => s + valueOf(a), 0) + portfolio
  const ready = !!accounts.data && !!positions.data && !!investments.data && !!values.data
  const jointRows = joint.data ?? []
  const allSharing = jointRows.length > 0 && jointRows.every((r) => r.is_sharing)
  const jointTotal = jointRows.reduce((s, r) => s + (r.net_worth_cents ?? 0), 0)
  const mine = list.filter((a) => a.visibility === 'personal' && a.owner_id === user?.id)
  const shared = list.filter((a) => a.visibility === 'shared')
  const mineCash = mine.filter((a) => a.kind !== 'investment')
  const mineInv = mine.filter((a) => a.kind === 'investment')
  const sharedCash = shared.filter((a) => a.kind !== 'investment')
  const sharedInv = shared.filter((a) => a.kind === 'investment')
  const visOf = new Map((investments.data ?? []).map((i) => [i.id, i.visibility]))
  const portfolioOf = (v: 'personal' | 'shared') => (positions.data ?? []).filter((p) => visOf.get(p.investment_id) === v).reduce((t, p) => t + p.value_cents, 0)
  const flowById = new Map((accFlows.data ?? []).map((f) => [f.account_id, f]))
  const flowsReady = !!accFlows.data && !!accounts.data
  const flowSum = (xs: typeof list, k: 'income_cents' | 'expense_cents') => xs.reduce((t, a) => t + (flowById.get(a.id)?.[k] ?? 0), 0)
  const sum = (xs: typeof list) => xs.reduce((s, a) => s + valueOf(a), 0)
  const s = summary.data

  const me = profileById(user?.id)
  const drill = useDrill()

  return (
    <>
      <PageHeader
        title={`Hola, ${me?.full_name?.split(' ')[0] ?? ''}`}
        subtitle={`${household?.name} · ${periodLabel(period)}`}
        actions={<PeriodFilter />}
      />
      <ErrorBox error={accounts.error ?? summary.error} onRetry={() => { accounts.refetch(); summary.refetch() }} />

      <nav aria-label="Módulos" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:hidden">
        {MODULES.map(({ to, label, icon: Icon, color }) => (
          <Link key={to} to={to} className="flex shrink-0 items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium ring-1 ring-slate-200/70">
            <Icon className="size-4" style={{ color }} />{label}
          </Link>
        ))}
      </nav>

      <button onClick={() => openMonthlyRecap()}
        className="mb-3 flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left ring-1 ring-slate-200/70 transition hover:ring-slate-300 active:scale-[0.99]">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><CalendarCheck className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">Resumen de {monthLong(recapMonth(todayISO())).split(' ')[0]}</span>
          <span className="block truncate text-xs text-slate-500">Ahorro, gastos y lo más destacado del mes</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-slate-400" />
      </button>

      <StatCard tone="brand" label="Patrimonio total" icon={<Landmark className="size-3.5" />} cents={ready ? total : undefined}
        hint={<>
          {allSharing ? <>Conjunto: <strong className="tabular">{formatCents(jointTotal)}</strong> · </> : 'Tus cuentas, las compartidas y la cartera · '}
          Ahorro del periodo: <strong className="tabular">{s ? formatCents(s.savings_cents) : '…'}</strong>
          {s && s.invested_cents !== 0 ? <> · Invertido: <strong className="tabular">{formatCents(s.invested_cents)}</strong></> : null}
        </>} />

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <SidePanel title="Lo mío" icon={<User className="size-4" />}>
          <StatCard label="Mis cuentas" icon={<Wallet className="size-3.5" />} cents={accounts.data ? sum(mineCash) : undefined}
            hint={<Link to="/cuentas" className="underline">Ver cuentas ({mineCash.length})</Link>} />
          <StatCard label="Mis inversiones" icon={<TrendingUp className="size-3.5" />} cents={ready ? sum(mineInv) + portfolioOf('personal') : undefined}
            hint={<Link to="/inversiones" className="underline">Ver cartera</Link>} />
          <StatCard label="Mis ingresos" cents={flowsReady ? flowSum(mineCash, 'income_cents') : undefined} tone="positive" hint="En mis cuentas personales" />
          <StatCard label="Mis gastos" cents={flowsReady ? flowSum(mineCash, 'expense_cents') : undefined} hint="Pagados con mis cuentas" />
        </SidePanel>
        <SidePanel title="Común" icon={<Users className="size-4" />}>
          <StatCard label="Cuenta común" icon={<Wallet className="size-3.5" />} cents={accounts.data ? sum(sharedCash) : undefined}
            hint={<Link to="/cuenta-comun" className="underline">Ver detalle</Link>} />
          <StatCard label="Inversiones comunes" icon={<TrendingUp className="size-3.5" />} cents={ready ? sum(sharedInv) + portfolioOf('shared') : undefined}
            hint={<Link to="/inversiones" className="underline">Ver cartera</Link>} />
          <StatCard label="Ingresos comunes" cents={flowsReady ? flowSum(sharedCash, 'income_cents') : undefined} tone="positive"
            hint={<span className="inline-flex items-center gap-1"><PiggyBank className="size-3.5" />Aportaciones: {s ? formatCents(s.contribution_cents) : '…'}</span>} />
          <StatCard label="Gastos comunes" cents={flowsReady ? flowSum(sharedCash, 'expense_cents') : undefined} hint="Pagados con la cuenta común" />
        </SidePanel>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Evolución del patrimonio">
          {netWorth.isLoading ? <Skeleton /> : <TrendArea data={netWorth.data ?? []} dataKey="net_worth_cents" label="Patrimonio" />}
        </Card>
        <Card title="Ingresos, gastos e inversión por mes">
          <Segmented value={flowVis} onChange={setFlowVis} className="mb-4" options={[
            { value: 'all', label: 'Todo' },
            { value: 'personal', label: 'Lo mío' },
            { value: 'shared', label: 'Común' },
          ]} />
          {flows.isLoading ? <Skeleton /> : (
            <MonthlyFlow key={flowVis}
              data={(flowVis === 'shared'
                ? (flows.data ?? []).map((f) => ({ ...f, income_cents: f.income_cents + f.contribution_cents }))
                : flowVis === 'personal'
                  ? (flows.data ?? []).map((f) => ({
                    ...f,
                    to_common_cents: (myContrib.data ?? []).filter((c) => c.month === f.month && c.user_id === user?.id).reduce((a, c) => a + c.contribution_cents, 0),
                  }))
                  : flows.data ?? []) as never}
              deductKeys={flowVis === 'personal' ? ['to_common_cents'] : []}
              onSelectMonth={(m) => drill.open({
                from: m, to: endOfMonth(m), mode: 'all', visibility: flowVis === 'all' ? null : flowVis,
                title: `${flowVis === 'personal' ? 'Lo mío' : flowVis === 'shared' ? 'Común' : 'Resumen'} · ${monthLong(m)}`,
              })}
              series={[
              { key: 'income_cents', label: flowVis === 'shared' ? 'Entradas' : 'Ingresos', color: SERIES[0] },
              { key: 'expense_cents', label: 'Gastos', color: SERIES[1] },
              { key: 'invested_cents', label: 'Invertido', color: SERIES[3] },
              ...(flowVis === 'personal' ? [{ key: 'to_common_cents', label: 'A lo común', color: SERIES[6] }] : []),
            ]} />
          )}
          <p className="mt-2 text-xs text-slate-400">
            {flowVis === 'personal' ? 'Tus movimientos personales. El ahorro descuenta lo que aportas a la cuenta común.' : flowVis === 'shared' ? 'Movimientos compartidos. Las entradas incluyen las aportaciones de los dos a la cuenta común.' : 'Todo lo que ves: lo tuyo y lo común.'}
          </p>
        </Card>
        <Card title="Gastos por categoría" action={<Link to="/estadisticas" className="text-sm font-medium text-slate-500 hover:text-slate-900">Ver resumen</Link>}>
          {cats.isLoading ? <Skeleton /> : (
            <DonutWithTable
              slices={(cats.data ?? []).map((c) => ({ name: c.name, value: c.expense_cents, color: c.category_id ? GROUP_COLOR[c.group_key] ?? NEUTRAL : NEUTRAL }))}
              onSelect={(sl) => {
                const c = (cats.data ?? []).find((x) => x.name === sl.name)
                if (c) drill.open({ from: period.from, to: period.to, mode: 'expense', title: c.name, color: sl.color, categoryId: c.category_id ?? 'none' })
              }}
            />
          )}
          <p className="mt-2 text-xs text-slate-400">Pulsa una categoría para ver sus movimientos.</p>
        </Card>
        <Card title="Personales frente a compartidos">
          {summary.isLoading ? <Skeleton /> : (
            <ShareBar parts={[
              { label: 'Mis gastos personales', value: s?.personal_expense_cents ?? 0, color: SERIES[2] },
              { label: 'Gastos compartidos', value: s?.shared_expense_cents ?? 0, color: SERIES[0] },
            ]} />
          )}
          <p className="mt-4 text-xs text-slate-500">
            Los compartidos incluyen los que paga cualquiera de los dos y los de la cuenta común. Tus gastos personales solo los ves tú.
          </p>
        </Card>
      </div>

      <Card className="mt-6" title="Últimos movimientos" action={<Link to="/movimientos" className="text-sm font-medium text-slate-500 hover:text-slate-900">Ver todos</Link>}>
        {latest.isLoading ? <Skeleton /> : <TransactionList rows={latest.data?.rows ?? []} emptyText="Todavía no hay movimientos. Pulsa + para añadir el primero." />}
      </Card>

      <DrillSheet drill={drill} />
    </>
  )
}


function SidePanel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl bg-slate-100/70 p-2 ring-1 ring-slate-200/60 min-[380px]:p-3">
      <h2 className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold text-slate-700">{icon}{title}</h2>
      <div className="grid grid-cols-2 gap-2 min-[380px]:gap-3">{children}</div>
    </section>
  )
}
