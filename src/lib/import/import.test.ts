import { describe, expect, it } from 'vitest'
import { buildSuggester, findDuplicates, normalizeText, toTransaction, type HistoryTx } from './categorize'
import { esAmountToCents, looseAmountToCents, parseCsvStatement, parseLaboralKutxa, type PdfTextItem } from './parse'

// ---------------------------------------------------------------- Lectura
describe('importes', () => {
  it('formato español del PDF', () => {
    expect(esAmountToCents('-1.234,56 €')).toBe(-123456)
    expect(esAmountToCents('2,72 €')).toBe(272)
    expect(esAmountToCents('hola')).toBeNull()
  })
  it('CSV de cualquier tipo', () => {
    expect(looseAmountToCents('5000.000000')).toBe(500000)
    expect(looseAmountToCents('-6.290000')).toBe(-629)
    expect(looseAmountToCents('1.234,56')).toBe(123456)
    expect(looseAmountToCents('1,234.56')).toBe(123456)
    expect(looseAmountToCents('-2.24')).toBe(-224)
    expect(looseAmountToCents('1.234')).toBe(123400)
    expect(looseAmountToCents('12,5')).toBe(1250)
    expect(looseAmountToCents('')).toBeNull()
  })
})

/** Simula el texto de un PDF de Laboral Kutxa (del más nuevo al más antiguo) */
function lkItems(): PdfTextItem[] {
  const it = (page: number, x: number, y: number, str: string) => ({ page, x, y, str })
  return [
    it(1, 40, 794, '12/12/2026 13:21'),
    it(1, 40, 652, 'Cuenta Plus (ES0000000000000000000000)'),
    it(1, 45, 624, 'Fecha'), it(1, 159, 624, 'Concepto'), it(1, 398, 624, 'Importe'), it(1, 479, 624, 'Saldo'),
    it(1, 45, 584, '07/12/2026'), it(1, 159, 584, 'RBO INDEXA MAS RENTABILIDAD'), it(1, 420, 584, '-300,00 €'), it(1, 495, 584, '1.700,00 €'),
    it(1, 159, 570, 'ACCIONE'),
    it(1, 45, 544, '05/12/2026'), it(1, 45, 530, 'Valor 04/12/2026'), it(1, 159, 544, 'INGRESO NOMINA. EMPRESA'), it(1, 414, 544, '1.500,00 €'), it(1, 495, 544, '2.000,00 €'),
    it(1, 159, 530, 'KOOP.'),
    it(1, 45, 504, '01/12/2026'), it(1, 159, 504, 'BIZUM AMIGO'), it(1, 308, 504, 'MADR'), it(1, 427, 504, '-20,00 €'), it(1, 495, 504, '500,00 €'),
    // Salto de página: la fecha valor del último movimiento sale arriba de la página 2
    it(2, 45, 788, 'Fecha'), it(2, 159, 788, 'Concepto'), it(2, 398, 788, 'Importe'), it(2, 479, 788, 'Saldo'),
    it(1, 45, 64, '30/11/2026'), it(1, 159, 64, 'MERCADONA'), it(1, 427, 64, '-80,00 €'), it(1, 495, 64, '520,00 €'),
    it(2, 45, 748, 'Valor 29/11/2026'),
  ]
}

describe('PDF de Laboral Kutxa', () => {
  it('lee movimientos, conceptos en varias líneas y fechas valor', () => {
    const st = parseLaboralKutxa(lkItems())
    expect(st.iban).toBe('ES0000000000000000000000')
    expect(st.warnings).toEqual([])
    expect(st.rows.map((r) => [r.date, r.description, r.amountCents, r.balanceCents, r.valueDate])).toEqual([
      ['2026-11-30', 'MERCADONA', -8000, 52000, '2026-11-29'],
      ['2026-12-01', 'BIZUM AMIGO MADR', -2000, 50000, undefined],
      ['2026-12-05', 'INGRESO NOMINA. EMPRESA KOOP.', 150000, 200000, '2026-12-04'],
      ['2026-12-07', 'RBO INDEXA MAS RENTABILIDAD ACCIONE', -30000, 170000, undefined],
    ])
  })
  it('avisa si el saldo no cuadra (falta un movimiento)', () => {
    const items = lkItems().filter((i) => !(i.y === 504 || i.str === 'MADR'))
    expect(parseLaboralKutxa(items).warnings[0]).toMatch(/no cuadra/)
  })
})

describe('CSV', () => {
  it('Trade Republic: intereses netos, tarjeta y transferencias', () => {
    const csv = [
      '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"',
      '"x","2026-04-01","DEFAULT","CASH","INTEREST_PAYMENT","","","","","","11.780000","","-2.24","EUR","","","","Interest","id1","","","",""',
      '"x","2026-03-13","DEFAULT","CASH","TRANSFER_INBOUND","","","","","","5000.000000","","","EUR","","","","Incoming transfer from X","id2","","","",""',
      '"x","2026-06-28","DEFAULT","CASH","CARD_TRANSACTION","","SUPER TIENDA","","","","-6.290000","","","EUR","","","","SUPER TIENDA","id3","","","","5411"',
    ].join('\n')
    const st = parseCsvStatement(csv)
    expect(st.format).toBe('trade-republic-csv')
    expect(st.rows.map((r) => [r.date, r.description, r.amountCents])).toEqual([
      ['2026-03-13', 'Incoming transfer from X', 500000],
      ['2026-04-01', 'Intereses Trade Republic (netos)', 954],
      ['2026-06-28', 'SUPER TIENDA', -629],
    ])
  })
  it('genérico con punto y coma, cabecera tardía y cargo/abono', () => {
    const csv = 'Cuenta;ES00\n\nFecha;Concepto;Cargo;Abono;Saldo\n02/01/2026;Café;1,50;;98,50\n01/01/2026;Nómina;;100,00;100,00\n'
    const st = parseCsvStatement(csv)
    expect(st.format).toBe('csv')
    expect(st.warnings).toEqual([])
    expect(st.rows.map((r) => [r.date, r.description, r.amountCents])).toEqual([
      ['2026-01-01', 'Nómina', 10000],
      ['2026-01-02', 'Café', -150],
    ])
  })
})

// ---------------------------------------------------------------- Categorización
const accounts = [
  { id: 'lk', name: 'Cuenta Laboral', kind: 'checking', visibility: 'personal', owner_id: 'u1', institution: 'Laboral Kutxa', is_archived: false },
  { id: 'indexa', name: 'Indexa', kind: 'investment', visibility: 'personal', owner_id: 'u1', institution: null, is_archived: false },
  { id: 'comun', name: 'Cuenta común', kind: 'common', visibility: 'shared', owner_id: 'u1', institution: null, is_archived: false },
] as const
const categories = [
  { id: 'ali', name: 'Alimentación', parent_id: null, kind: 'expense', is_archived: false },
  { id: 'ali-super', name: 'Supermercado', parent_id: 'ali', kind: 'expense', is_archived: false },
  { id: 'ali-rest', name: 'Restaurantes', parent_id: 'ali', kind: 'expense', is_archived: false },
  { id: 'per', name: 'Personal', parent_id: null, kind: 'expense', is_archived: false },
  { id: 'per-compras', name: 'Compras personales', parent_id: 'per', kind: 'expense', is_archived: false },
  { id: 'ing', name: 'Ingresos', parent_id: null, kind: 'income', is_archived: false },
  { id: 'ing-nomina', name: 'Nómina', parent_id: 'ing', kind: 'income', is_archived: false },
  { id: 'ing-otros', name: 'Otros ingresos', parent_id: 'ing', kind: 'income', is_archived: false },
] as const
let n = 0
const tx = (p: Partial<HistoryTx>): HistoryTx => ({
  id: `t${n++}`, type: 'expense', amount_cents: 1000, occurred_on: '2026-10-01', description: 'X', category_id: null,
  subcategory_id: null, account_id: 'lk', to_account_id: null, paid_by: null, tags: [], ...p,
})
const history: HistoryTx[] = [
  tx({ description: 'RBO PayPal Europe S.a.r.l. et Cie S', amount_cents: 1999, category_id: 'per', subcategory_id: 'per-compras' }),
  tx({ description: 'RBO PayPal Europe S.a.r.l. et Cie S', amount_cents: 4550, category_id: 'per', subcategory_id: 'per-compras' }),
  tx({ description: 'RBO PayPal Europe S.a.r.l. et Cie S', amount_cents: 100000, type: 'investment', to_account_id: 'indexa' }),
  tx({ description: 'TRASPASO MENSUAL PAUL', amount_cents: 10000, type: 'contribution', to_account_id: 'comun' }),
  tx({ description: 'EROSKI ABADINO', amount_cents: 3000, category_id: 'ali', subcategory_id: 'ali-super' }),
]
const ctx = { accountId: 'lk', accounts: [...accounts], categories: [...categories], history }
const row = (description: string, amountCents: number, date = '2026-12-01') => ({ date, description, amountCents })

describe('propuestas', () => {
  const suggest = buildSuggester(ctx)
  it('repite lo de otras veces, y el mismo importe manda', () => {
    expect(suggest(row('RBO PayPal Europe S.a.r.l. et Cie S', -1500))).toMatchObject({ type: 'expense', subcategory_id: 'per-compras', source: 'history' })
    expect(suggest(row('RBO PayPal Europe S.a.r.l. et Cie S', -100000))).toMatchObject({ type: 'investment', other_account_id: 'indexa' })
    expect(suggest(row('TRASPASO MENSUAL PAUL', -10000))).toMatchObject({ type: 'contribution', other_account_id: 'comun' })
  })
  it('conceptos parecidos (otra tienda de la misma cadena)', () => {
    expect(suggest(row('EROSKI DURANGO', -2500))).toMatchObject({ subcategory_id: 'ali-super', source: 'similar' })
  })
  it('reglas por palabras clave cuando no hay historial', () => {
    expect(suggest(row('INGRESO NOMINA. OTRA EMPRESA', 200000))).toMatchObject({ type: 'income', subcategory_id: 'ing-nomina', source: 'rule' })
    expect(suggest(row('APORTACIóN INDEXA', -30000))).toMatchObject({ type: 'investment', other_account_id: 'indexa' })
    expect(suggest(row('MERCADONA IURRETA', -4000))).toMatchObject({ type: 'expense', subcategory_id: 'ali-super', source: 'rule' })
  })
  it('sin pistas: gasto sin categoría', () => {
    expect(suggest(row('XYZ', -700))).toMatchObject({ type: 'expense', category_id: null, source: 'none' })
  })
  it('normaliza acentos, mayúsculas y números', () => {
    expect(normalizeText('APORTACIóN  Indexa 123')).toBe('aportacion indexa')
  })
})

describe('duplicados', () => {
  const existing = [
    tx({ id: 'a', description: 'EROSKI ABADINO', amount_cents: 8599, occurred_on: '2026-11-23' }),
    tx({ id: 'b', description: 'Compra del super', amount_cents: 4000, occurred_on: '2026-11-20' }),
    tx({ id: 'c', description: 'Aportación', amount_cents: 10000, occurred_on: '2026-11-30', type: 'contribution', account_id: 'lk', to_account_id: 'comun' }),
  ]
  it('mismo día y concepto = ya está; fecha cercana = posible; cada uno tapa solo una fila', () => {
    const d = findDuplicates([
      row('EROSKI ABADINO', -8599, '2026-11-23'),
      row('EROSKI ABADINO', -8599, '2026-11-23'),
      row('MERCADONA', -4000, '2026-11-22'),
      row('TRASPASO MENSUAL', -10000, '2026-11-30'),
      row('MERCADONA', -4000, '2026-11-30'),
    ], existing, 'lk')
    expect(d.map((x) => x && [x.kind, x.tx.id])).toEqual([['exists', 'a'], null, ['maybe', 'b'], ['maybe', 'c'], null])
  })
  it('en la cuenta de destino, una transferencia es una entrada', () => {
    const d = findDuplicates([row('TRASPASO MENSUAL PAUL', 10000, '2026-11-30')], existing, 'comun')
    expect(d[0]?.tx.id).toBe('c')
  })
})

describe('movimiento final', () => {
  it('gasto, ingreso, inversión y aportación con visibilidad correcta', () => {
    const acc = [...accounts]
    expect(toTransaction(row('A', -500), { type: 'expense', category_id: 'ali', subcategory_id: null, other_account_id: null, paid_by: null, source: 'none' }, 'lk', acc))
      .toMatchObject({ type: 'expense', account_id: 'lk', to_account_id: null, amount_cents: 500, visibility: 'personal' })
    expect(toTransaction(row('B', -30000), { type: 'investment', category_id: null, subcategory_id: null, other_account_id: 'indexa', paid_by: null, source: 'rule' }, 'lk', acc))
      .toMatchObject({ account_id: 'lk', to_account_id: 'indexa' })
    expect(toTransaction(row('C', -10000), { type: 'contribution', category_id: null, subcategory_id: null, other_account_id: 'comun', paid_by: null, source: 'rule' }, 'lk', acc))
      .toMatchObject({ account_id: 'lk', to_account_id: 'comun', visibility: 'shared' })
    expect(toTransaction(row('D', 20000), { type: 'contribution', category_id: null, subcategory_id: null, other_account_id: null, paid_by: 'u2', source: 'history' }, 'comun', acc))
      .toMatchObject({ account_id: null, to_account_id: 'comun', visibility: 'shared', paid_by: 'u2' })
    expect(toTransaction(row('E', -500), { type: 'expense', category_id: 'ali', subcategory_id: null, other_account_id: null, paid_by: null, source: 'none' }, 'comun', acc))
      .toMatchObject({ visibility: 'shared' })
  })
  it('explica lo que falta o no tiene sentido', () => {
    const acc = [...accounts]
    expect(toTransaction(row('A', -500), { type: 'transfer', category_id: null, subcategory_id: null, other_account_id: null, paid_by: null, source: 'none' }, 'lk', acc)).toBe('Elige la otra cuenta')
    expect(typeof toTransaction(row('A', 500), { type: 'expense', category_id: null, subcategory_id: null, other_account_id: null, paid_by: null, source: 'none' }, 'lk', acc)).toBe('string')
  })
})
