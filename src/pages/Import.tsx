import { clsx } from 'clsx'
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, FileUp, Sparkles, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { CategoryOptions, parentCategoriesFor } from '../components/CategoryOptions'
import { PageHeader } from '../components/Layout'
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Money, PageLoader, Segmented, Select } from '../components/ui'
import { useAccounts, useCategories, type AccountWithBalance } from '../hooks/data'
import { batchLabel, newBatchTag, useImportBatches, useImportHistory, useSaveImport, useUndoImport } from '../hooks/imports'
import { formatDate } from '../lib/dates'
import {
  buildSuggester, findDuplicates, normalizeText, toTransaction, typesFor,
  type DraftTx, type Duplicate, type HistoryTx, type Suggestion,
} from '../lib/import/categorize'
import { parseCsvStatement, parseLaboralKutxa, type BankRow, type ParsedStatement } from '../lib/import/parse'
import { formatCents } from '../lib/money'
import { TX_TYPE_LABEL, type Category, type TransactionType } from '../lib/types'
import { uuid } from '../lib/uuid'
import { useAuth } from '../providers/AuthProvider'
import { useHousehold } from '../providers/HouseholdProvider'

interface ReviewRow {
  row: BankRow
  key: string
  s: Suggestion
  include: boolean
  dup: Duplicate | null
  /** Lo ha tocado el usuario: ya no se le aplican cambios de filas iguales */
  edited: boolean
  crid: string
}

type Tab = 'new' | 'dup' | 'all'

async function readStatement(file: File): Promise<ParsedStatement> {
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 5))
  const isPdf = String.fromCharCode(...head) === '%PDF-'
  if (isPdf) {
    const { extractPdfItems } = await import('../lib/import/pdf')
    const st = parseLaboralKutxa(await extractPdfItems(buf))
    if (!st.rows.length) throw new Error('No he encontrado movimientos en el PDF. De momento se leen los PDF de «Movimientos de cuenta» de Laboral Kutxa.')
    return st
  }
  if (/\.xlsx?$/i.test(file.name)) throw new Error('Los Excel aún no se leen: guárdalo como CSV o descarga el PDF de movimientos.')
  // Algunos bancos exportan en Windows-1252 en vez de UTF-8
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { text = new TextDecoder('windows-1252').decode(buf) }
  const st = parseCsvStatement(text)
  if (!st.rows.length) throw new Error('No he encontrado movimientos en el fichero.')
  return st
}

/** La cuenta con más movimientos en común con el extracto (o la del mismo banco) */
function guessAccount(st: ParsedStatement, accounts: AccountWithBalance[], history: HistoryTx[], myId: string | undefined) {
  const candidates = accounts.filter((a) => !a.is_archived && (a.visibility === 'shared' || a.owner_id === myId))
  let best: { id: string; score: number } | null = null
  const bank = normalizeText(st.bankName).split(' ')[0]
  for (const a of candidates) {
    const touching = history.filter((t) => t.account_id === a.id || t.to_account_id === a.id)
    const matches = findDuplicates(st.rows, touching, a.id).filter(Boolean).length
    const byName = bank && normalizeText(`${a.name} ${a.institution ?? ''}`).includes(bank) ? 0.5 : 0
    const score = matches + byName
    if (score > 0 && (!best || score > best.score)) best = { id: a.id, score }
  }
  return best?.id ?? ''
}

export function ImportPage() {
  const { user } = useAuth()
  const accounts = useAccounts()
  const categories = useCategories()
  const batches = useImportBatches()
  const save = useSaveImport()
  const undo = useUndoImport()

  const [fileName, setFileName] = useState('')
  const [statement, setStatement] = useState<ParsedStatement | null>(null)
  const [parsing, setParsing] = useState(false)
  const [parseError, setParseError] = useState<unknown>(null)
  const [accountId, setAccountId] = useState('')
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [tab, setTab] = useState<Tab>('new')
  const [open, setOpen] = useState<number | null>(null)
  const [progress, setProgress] = useState(0)
  const [done, setDone] = useState<{ count: number; tag: string; accountId: string } | null>(null)
  const [undoing, setUndoing] = useState<string | null>(null)
  const tagRef = useRef('')
  const history = useImportHistory(!!statement)
  const inputRef = useRef<HTMLInputElement>(null)

  const accList = useMemo(() => accounts.data ?? [], [accounts.data])
  const catList = useMemo(() => categories.data ?? [], [categories.data])
  const account = accList.find((a) => a.id === accountId)

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setParseError(null)
    setStatement(null)
    setRows([])
    setDone(null)
    setAccountId('')
    setParsing(true)
    setFileName(file.name)
    try {
      setStatement(await readStatement(file))
      tagRef.current = newBatchTag()
    } catch (err) {
      setParseError(err)
    } finally {
      setParsing(false)
    }
  }

  // Cuenta propuesta en cuanto están el extracto y el historial
  useEffect(() => {
    if (!statement || !history.data || !accounts.data || accountId) return
    setAccountId(guessAccount(statement, accounts.data, history.data, user?.id))
  }, [statement, history.data, accounts.data, accountId, user?.id])

  // Propuestas para cada fila (al cambiar de cuenta se recalculan)
  useEffect(() => {
    if (!statement || !history.data || !accountId || !accList.length) { setRows([]); return }
    const visible = new Set(accList.map((a) => a.id))
    const catIds = new Set(catList.map((c) => c.id))
    const suggest = buildSuggester({ accountId, accounts: accList, categories: catList, history: history.data })
    const touching = history.data.filter((t) => t.account_id === accountId || t.to_account_id === accountId)
    const dups = findDuplicates(statement.rows, touching, accountId)
    setRows(statement.rows.map((row, i) => {
      const s = suggest(row)
      // Lo aprendido puede apuntar a cuentas o categorías que ya no existen o no ves
      if (s.other_account_id && !visible.has(s.other_account_id)) s.other_account_id = null
      if (s.category_id && !catIds.has(s.category_id)) { s.category_id = null; s.subcategory_id = null }
      if (s.subcategory_id && !catIds.has(s.subcategory_id)) s.subcategory_id = null
      return { row, key: `${row.amountCents < 0 ? 'out' : 'in'}|${normalizeText(row.description)}`, s, include: !dups[i], dup: dups[i], edited: false, crid: uuid() }
    }))
    setOpen(null)
    setTab('new')
  }, [statement, history.data, accountId, accList, catList])

  const drafts = useMemo(() => rows.map((r) => (r.include ? toTransaction(r.row, r.s, accountId, accList) : null)), [rows, accountId, accList])
  const selected = drafts.filter((d): d is DraftTx => !!d && typeof d !== 'string')
  const withErrors = drafts.filter((d) => typeof d === 'string').length
  const uncategorized = selected.filter((d) => (d.type === 'expense' || d.type === 'income' || d.type === 'refund') && !d.category_id).length
  const dupCount = rows.filter((r) => r.dup).length
  const visibleIdx = rows.map((_, i) => i).filter((i) => tab === 'all' || (tab === 'new' ? !rows[i].dup : !!rows[i].dup))

  // Comprobación de saldo: lo que dice el banco frente a lo que quedaría en la app
  const lastWithBalance = statement ? [...statement.rows].reverse().find((r) => r.balanceCents !== undefined) : undefined
  const effect = (d: DraftTx) => (d.to_account_id === accountId ? d.amount_cents : d.type === 'income' || d.type === 'refund' ? d.amount_cents : -d.amount_cents)
  const appAfter = account ? account.balance_cents + selected.reduce((s, d) => s + effect(d), 0) : null

  function update(i: number, patch: Partial<Suggestion>) {
    setRows((prev) => {
      const target = prev[i]
      const next = { ...target.s, ...patch }
      return prev.map((r, j) => {
        if (j === i) return { ...r, s: next, edited: true, include: true }
        // Las filas con el mismo concepto que no has tocado se cambian igual
        if (!r.edited && r.key === target.key) return { ...r, s: { ...next, source: r.s.source === 'history' ? r.s.source : 'similar' } }
        return r
      })
    })
  }

  function setInclude(idx: number[], include: boolean) {
    const set = new Set(idx)
    setRows((prev) => prev.map((r, j) => (set.has(j) ? { ...r, include } : r)))
  }

  async function doSave() {
    const payload = rows.flatMap((r, i) => {
      const d = drafts[i]
      return d && typeof d !== 'string' ? [{ ...d, client_request_id: r.crid }] : []
    })
    setProgress(0)
    try {
      await save.mutateAsync({ rows: payload, tag: tagRef.current, onProgress: setProgress })
      setDone({ count: payload.length, tag: tagRef.current, accountId })
      setStatement(null)
      setRows([])
      window.scrollTo({ top: 0 })
    } catch { /* se muestra abajo */ }
  }

  const loading = statement && (history.isLoading || accounts.isLoading || categories.isLoading)

  return (
    <>
      <Link to="/movimientos" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900"><ArrowLeft className="size-4" />Movimientos</Link>
      <PageHeader title="Importar extracto" subtitle="Sube el fichero del banco: se categoriza solo y lo revisas antes de guardar" />

      {done && (
        <Card className="mb-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{done.count} {done.count === 1 ? 'movimiento guardado' : 'movimientos guardados'}</p>
              <p className="mt-1 text-slate-500">Llevan la etiqueta «importado-app». Si algo no está bien, puedes deshacer la importación entera.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link to={`/cuentas/${done.accountId}`}><Button size="sm">Ver la cuenta</Button></Link>
                <Button size="sm" variant="secondary" onClick={() => setUndoing(done.tag)}><Undo2 className="size-4" />Deshacer</Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {!statement && (
        <Card>
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><FileUp className="size-6" /></span>
            <div>
              <p className="font-medium">Elige el extracto</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
                PDF de «Movimientos de cuenta» de Laboral Kutxa, CSV de Trade Republic o cualquier CSV con fecha, concepto e importe.
              </p>
            </div>
            <input ref={inputRef} type="file" accept=".pdf,.csv,.txt,application/pdf,text/csv" className="hidden" onChange={onFile} />
            <Button loading={parsing} onClick={() => inputRef.current?.click()}>{parsing ? 'Leyendo…' : 'Elegir fichero'}</Button>
            <ErrorBox error={parseError} />
          </div>
        </Card>
      )}

      {statement && (
        <Card className="mb-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 text-sm">
              <p className="truncate font-medium">{fileName}</p>
              <p className="text-slate-500">
                {statement.bankName} · {statement.rows.length} movimientos del {formatDate(statement.rows[0]?.date)} al {formatDate(statement.rows[statement.rows.length - 1]?.date)}
              </p>
            </div>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { setStatement(null); setRows([]) }}>Cambiar</Button>
          </div>
          <div className="mt-4 max-w-sm">
            <Field label="¿A qué cuenta corresponde?" htmlFor="imp-acc" hint={accountId ? 'Propuesta por los movimientos que ya coinciden. Cámbiala si no es.' : undefined}>
              <Select id="imp-acc" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Elige la cuenta…</option>
                {accList.filter((a) => !a.is_archived).map((a) => <option key={a.id} value={a.id}>{a.name}{a.visibility === 'shared' ? ' (compartida)' : ''}</option>)}
              </Select>
            </Field>
          </div>
          {statement.warnings.map((w) => (
            <p key={w} className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{w}</p>
          ))}
        </Card>
      )}

      {loading && <PageLoader />}
      <ErrorBox error={history.error} onRetry={() => history.refetch()} />

      {statement && !loading && accountId && rows.length > 0 && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center text-xs">
            <Summary label="Nuevos" value={rows.length - dupCount} />
            <Summary label="Ya en la app" value={dupCount} />
            <Summary label="Se guardarán" value={selected.length} strong />
          </div>

          {lastWithBalance?.balanceCents !== undefined && appAfter !== null && (
            <p className={clsx('mb-3 rounded-xl px-3 py-2 text-xs ring-1',
              appAfter === lastWithBalance.balanceCents ? 'bg-emerald-50 text-emerald-800 ring-emerald-100' : 'bg-slate-50 text-slate-600 ring-slate-200')}>
              Saldo según el banco el {formatDate(lastWithBalance.date)}: <b>{formatCents(lastWithBalance.balanceCents)}</b>. En la app quedaría en <b>{formatCents(appAfter)}</b>
              {appAfter === lastWithBalance.balanceCents ? ' ✓ cuadra.' : '. Si no cuadra, puede faltar o sobrar algún movimiento (o haber movimientos posteriores en la app).'}
            </p>
          )}

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented value={tab} onChange={(v) => { setTab(v); setOpen(null) }} options={[
              { value: 'new', label: `Nuevos (${rows.length - dupCount})` },
              { value: 'dup', label: `Ya en la app (${dupCount})` },
              { value: 'all', label: 'Todos' },
            ]} />
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setInclude(visibleIdx, true)}>Marcar todos</Button>
              <Button size="sm" variant="ghost" onClick={() => setInclude(visibleIdx, false)}>Ninguno</Button>
            </div>
          </div>

          <Card className="!p-0">
            {!visibleIdx.length ? (
              <EmptyState title={tab === 'new' ? 'Nada nuevo' : 'Ningún duplicado'}>
                {tab === 'new' ? 'Todos los movimientos del fichero ya están en la app.' : 'Ninguno de estos movimientos estaba ya en la app.'}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {visibleIdx.map((i) => (
                  <RowItem key={rows[i].crid} r={rows[i]} draft={drafts[i]} open={open === i}
                    onToggleOpen={() => setOpen(open === i ? null : i)}
                    onInclude={(v) => setInclude([i], v)}
                    onChange={(p) => update(i, p)}
                    accountId={accountId} accounts={accList} categories={catList} />
                ))}
              </ul>
            )}
          </Card>

          <div className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-20 mt-4 lg:bottom-4">
            <div className="rounded-2xl bg-white/95 p-3 shadow-lg ring-1 ring-slate-200 backdrop-blur">
              <ErrorBox error={save.error} />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-xs leading-snug">
                  {save.isPending ? <p className="text-slate-500">Guardando {progress} de {selected.length}…</p> : <>
                    <p className="font-medium text-slate-900">{selected.length} {selected.length === 1 ? 'movimiento' : 'movimientos'}</p>
                    {withErrors > 0 ? <p className="text-red-600">{withErrors} con datos sin completar (en rojo)</p>
                      : uncategorized > 0 ? <p className="text-amber-700">{uncategorized} sin categoría</p>
                      : <p className="text-slate-500">Todo categorizado</p>}
                  </>}
                </div>
                <Button className="shrink-0 whitespace-nowrap" onClick={doSave} loading={save.isPending} disabled={!selected.length || withErrors > 0}>
                  <Check className="size-4" />Guardar
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {statement && !loading && !accountId && !history.error && (
        <p className="text-sm text-slate-500">Elige la cuenta para ver la propuesta.</p>
      )}

      {!statement && !!batches.data?.length && (
        <Card className="mt-6" title="Importaciones anteriores">
          <ul className="divide-y divide-slate-100">
            {batches.data.slice(0, 10).map((b) => (
              <li key={b.tag} className="flex items-center gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{batchLabel(b.tag)}</p>
                  <p className="text-xs text-slate-500">{b.count} movimientos · del {formatDate(b.from)} al {formatDate(b.to)}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setUndoing(b.tag)}><Undo2 className="size-4" />Deshacer</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ConfirmDialog open={!!undoing} title="Deshacer importación" confirmLabel="Borrar movimientos"
        message={<p>Se borrarán todos los movimientos de la importación del {undoing && batchLabel(undoing)}. Los que apuntaste a mano no se tocan.</p>}
        loading={undo.isPending} error={undo.error}
        onCancel={() => { setUndoing(null); undo.reset() }}
        onConfirm={() => undoing && undo.mutateAsync(undoing).then(() => { if (done?.tag === undoing) setDone(null); setUndoing(null) }).catch(() => undefined)} />
    </>
  )
}

function Summary({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={clsx('rounded-xl px-2 py-2 ring-1', strong ? 'bg-ink text-white ring-ink' : 'bg-white ring-slate-200/70')}>
      <p className="text-lg font-semibold tabular">{value}</p>
      <p className={strong ? 'text-slate-300' : 'text-slate-500'}>{label}</p>
    </div>
  )
}

const SOURCE_LABEL: Record<Suggestion['source'], string> = {
  history: 'Como otras veces',
  similar: 'Parecido a otro',
  'other-account': 'Como en otra cuenta',
  rule: 'Por el concepto',
  usual: 'Lo más habitual',
  none: 'Sin pistas',
}

function suggestionLabel(s: Suggestion, out: boolean, accounts: AccountWithBalance[], categories: Category[]) {
  const name = (id: string | null) => accounts.find((a) => a.id === id)?.name
  const cat = (id: string | null) => categories.find((c) => c.id === id)?.name
  if (s.type === 'transfer' || s.type === 'investment' || s.type === 'contribution') {
    const other = name(s.other_account_id) ?? (s.type === 'contribution' && !out ? 'sin cuenta de origen' : '¿qué cuenta?')
    return `${TX_TYPE_LABEL[s.type]} ${out ? '→' : '←'} ${other}`
  }
  const c = cat(s.category_id)
  return `${TX_TYPE_LABEL[s.type]} · ${c ? `${c}${s.subcategory_id ? ` › ${cat(s.subcategory_id)}` : ''}` : 'sin categoría'}`
}

function RowItem({ r, draft, open, onToggleOpen, onInclude, onChange, accountId, accounts, categories }: {
  r: ReviewRow; draft: DraftTx | string | null; open: boolean
  onToggleOpen: () => void; onInclude: (v: boolean) => void; onChange: (p: Partial<Suggestion>) => void
  accountId: string; accounts: AccountWithBalance[]; categories: Category[]
}) {
  const { members } = useHousehold()
  const { user } = useAuth()
  const out = r.row.amountCents < 0
  const error = typeof draft === 'string' ? draft : null
  const hasCategory = r.s.type === 'expense' || r.s.type === 'income' || r.s.type === 'refund'
  const groups = parentCategoriesFor(r.s.type, categories, r.s.category_id ?? undefined)
  const children = categories.filter((c) => c.parent_id === r.s.category_id && (!c.is_archived || c.id === r.s.subcategory_id))
  const others = accounts.filter((a) => a.id !== accountId && !a.is_archived)
  const id = r.crid

  return (
    <li className={clsx('px-3 py-2.5 sm:px-4', !r.include && 'opacity-60')}>
      <div className="flex items-start gap-3">
        <input type="checkbox" checked={r.include} onChange={(e) => onInclude(e.target.checked)} aria-label="Incluir"
          className="mt-1 size-5 shrink-0 accent-slate-900" />
        <button type="button" onClick={onToggleOpen} className="min-w-0 flex-1 text-left">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.row.description}</span>
            <Money cents={r.row.amountCents} signed={out ? -1 : 1} className="shrink-0 text-sm font-semibold" />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="tabular">{formatDate(r.row.date)}</span>
            <span className={clsx('min-w-0 truncate', error ? 'text-red-600' : r.s.source === 'none' && hasCategory && !r.s.category_id ? 'text-amber-700' : 'text-slate-700')}>
              {suggestionLabel(r.s, out, accounts, categories)}
            </span>
            {r.edited ? <Badge tone="violet">Cambiado</Badge> : r.s.source !== 'history' && <Badge tone={r.s.source === 'none' ? 'amber' : 'brand'}>{r.s.source === 'none' ? 'Sin pistas' : <><Sparkles className="mr-0.5 size-3" />{SOURCE_LABEL[r.s.source]}</>}</Badge>}
          </div>
          {r.dup && (
            <p className="mt-1 text-xs text-slate-500">
              {r.dup.kind === 'exists' ? 'Ya está en la app' : 'Puede que ya esté'}: «{r.dup.tx.description}» del {formatDate(r.dup.tx.occurred_on)}
            </p>
          )}
          {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
        </button>
      </div>

      {open && (
        <div className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
          <Field label="Tipo" htmlFor={`t-${id}`}>
            <Select id={`t-${id}`} value={r.s.type} onChange={(e) => {
              const type = e.target.value as TransactionType
              const keepCat = (type === 'expense' || type === 'refund' || type === 'income') && hasCategory
              onChange({ type, ...(keepCat ? {} : { category_id: null, subcategory_id: null }) })
            }}>
              {typesFor(out ? 'out' : 'in').map((t) => <option key={t} value={t}>{TX_TYPE_LABEL[t]}</option>)}
            </Select>
          </Field>
          {hasCategory ? (
            <>
              <Field label="Categoría" htmlFor={`c-${id}`}>
                <Select id={`c-${id}`} value={r.s.category_id ?? ''} onChange={(e) => onChange({ category_id: e.target.value || null, subcategory_id: null })}>
                  <option value="">Sin categoría</option>
                  <CategoryOptions groups={groups} />
                </Select>
              </Field>
              <Field label="Subcategoría" htmlFor={`s-${id}`}>
                <Select id={`s-${id}`} value={r.s.subcategory_id ?? ''} disabled={!children.length} onChange={(e) => onChange({ subcategory_id: e.target.value || null })}>
                  <option value="">—</option>
                  {children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            </>
          ) : (
            <Field label={out ? 'Hacia la cuenta' : 'Desde la cuenta'} htmlFor={`o-${id}`}>
              <Select id={`o-${id}`} value={r.s.other_account_id ?? ''} onChange={(e) => onChange({ other_account_id: e.target.value || null })}>
                <option value="">{r.s.type === 'contribution' && !out ? 'Sin cuenta de origen' : 'Elige…'}</option>
                {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          )}
          {r.s.type === 'contribution' && !out && !r.s.other_account_id && (
            <Field label="Quién aporta" htmlFor={`p-${id}`}>
              <Select id={`p-${id}`} value={r.s.paid_by ?? ''} onChange={(e) => onChange({ paid_by: e.target.value || null })}>
                <option value="">Yo</option>
                {members.filter((m) => m.user_id !== user?.id).map((m) => <option key={m.user_id} value={m.user_id}>{m.profile?.full_name ?? 'Miembro'}</option>)}
              </Select>
            </Field>
          )}
          {r.s.basedOn && !r.edited && (
            <p className="text-xs text-slate-500 sm:col-span-2">Propuesto por «{r.s.basedOn.description}» del {formatDate(r.s.basedOn.occurred_on)}.</p>
          )}
          <p className="text-xs text-slate-500 sm:col-span-2">Los cambios se aplican también a los demás movimientos con el mismo concepto que no hayas tocado.</p>
        </div>
      )}
    </li>
  )
}
