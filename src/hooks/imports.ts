import { useMutation, useQuery } from '@tanstack/react-query'
import type { DraftTx, HistoryTx } from '../lib/import/categorize'
import { supabase } from '../lib/supabase'
import { useHouseholdId } from '../providers/HouseholdProvider'
import { useInvalidateFinance } from './data'

const num = (v: unknown) => (typeof v === 'string' ? Number(v) : (v as number) ?? 0)

/** Etiqueta común de todo lo importado desde la app */
export const IMPORT_TAG = 'importado-app'

/**
 * Todos los movimientos visibles (solo las columnas necesarias): sirven para
 * aprender cómo categorizas y para detectar duplicados.
 */
export function useImportHistory(enabled: boolean) {
  const hid = useHouseholdId()
  return useQuery({
    queryKey: ['tx', 'import-history', hid],
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<HistoryTx[]> => {
      const out: HistoryTx[] = []
      const size = 1000
      for (let page = 0; page < 50; page++) {
        const { data, error } = await supabase
          .from('transactions')
          .select('id, type, amount_cents, occurred_on, description, category_id, subcategory_id, account_id, to_account_id, paid_by, tags')
          .eq('household_id', hid)
          .order('occurred_on', { ascending: false })
          .order('id')
          .range(page * size, page * size + size - 1)
        if (error) throw error
        out.push(...(data as HistoryTx[]).map((t) => ({ ...t, amount_cents: num(t.amount_cents) })))
        if (data.length < size) break
      }
      return out
    },
  })
}

export interface ImportBatch {
  tag: string
  count: number
  from: string
  to: string
}

/** Importaciones hechas desde la app (agrupadas por su etiqueta imp-…) */
export function useImportBatches() {
  const hid = useHouseholdId()
  return useQuery({
    queryKey: ['tx', 'import-batches', hid],
    queryFn: async (): Promise<ImportBatch[]> => {
      const { data, error } = await supabase
        .from('transactions')
        .select('tags, occurred_on')
        .eq('household_id', hid)
        .contains('tags', [IMPORT_TAG])
        .limit(10000)
      if (error) throw error
      const map = new Map<string, ImportBatch>()
      for (const r of data as { tags: string[]; occurred_on: string }[]) {
        const tag = r.tags.find((t) => t.startsWith('imp-'))
        if (!tag) continue
        const b = map.get(tag)
        if (!b) map.set(tag, { tag, count: 1, from: r.occurred_on, to: r.occurred_on })
        else {
          b.count++
          if (r.occurred_on < b.from) b.from = r.occurred_on
          if (r.occurred_on > b.to) b.to = r.occurred_on
        }
      }
      return [...map.values()].sort((a, b) => b.tag.localeCompare(a.tag))
    },
  })
}

/** imp-20261213-2215 → fecha y hora legibles */
export function batchLabel(tag: string) {
  const m = /^imp-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(tag)
  return m ? `${m[3]}/${m[2]}/${m[1]} a las ${m[4]}:${m[5]}` : tag
}

export function newBatchTag(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `imp-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
}

/**
 * Guarda los movimientos en bloques. Cada uno lleva su clave de idempotencia:
 * si se corta la conexión y se reintenta, no se duplican.
 */
export function useSaveImport() {
  const hid = useHouseholdId()
  const invalidate = useInvalidateFinance()
  return useMutation({
    mutationFn: async ({ rows, tag, onProgress }: { rows: (DraftTx & { client_request_id: string })[]; tag: string; onProgress?: (done: number) => void }) => {
      const size = 100
      for (let i = 0; i < rows.length; i += size) {
        const chunk = rows.slice(i, i + size).map((r) => ({
          ...r,
          household_id: hid,
          tags: [IMPORT_TAG, tag],
          notes: null,
        }))
        const { error } = await supabase.from('transactions')
          .upsert(chunk, { onConflict: 'client_request_id', ignoreDuplicates: true })
        if (error) throw error
        onProgress?.(Math.min(rows.length, i + size))
      }
    },
    onSettled: () => invalidate(),
  })
}

/** Borra todos los movimientos de una importación */
export function useUndoImport() {
  const hid = useHouseholdId()
  const invalidate = useInvalidateFinance()
  return useMutation({
    mutationFn: async (tag: string) => {
      const { error } = await supabase.from('transactions').delete().eq('household_id', hid).contains('tags', [tag])
      if (error) throw error
    },
    onSettled: () => invalidate(),
  })
}
