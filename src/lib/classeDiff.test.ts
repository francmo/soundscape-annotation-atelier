import { describe, expect, it } from 'vitest'
import type { Annotation } from '../types/annotation'
import {
  applyPlan,
  applyRemoteRow,
  colorForMember,
  normalizeCode,
  normalizeNickname,
  planSync,
  reconcileOnJoin,
  summarizeTerms,
  toRow,
  type AnnotationRow,
} from './classeDiff'

function ann(id: string, updatedAt: string, extra: Partial<Annotation> = {}): Annotation {
  return {
    id,
    startSec: 1,
    endSec: 2,
    taxonomy: 'schafer',
    termId: 'keynote',
    termLabel: 'Keynote',
    note: '',
    color: '#ff0000',
    createdAt: updatedAt,
    updatedAt,
    ...extra,
  }
}

function row(id: string, author: string, extra: Partial<AnnotationRow> = {}): AnnotationRow {
  return {
    id,
    class_id: 'c1',
    author,
    start_sec: 1,
    end_sec: 2,
    taxonomy: 'schafer',
    term_id: 'keynote',
    term_label: 'Keynote',
    note: '',
    color: '#ff0000',
    updated_at: '2026-12-13T10:00:00Z',
    deleted_at: null,
    ...extra,
  }
}

describe('planSync', () => {
  it('invia le annotazioni nuove e quelle cambiate, cancella quelle tolte', () => {
    const local = [ann('a', 't1'), ann('b', 't2-nuovo')]
    const synced = { b: 't2', c: 't3' }
    const plan = planSync(local, synced)
    expect(plan.upserts.map((a) => a.id)).toEqual(['a', 'b'])
    expect(plan.deletes).toEqual(['c'])
    expect(applyPlan(synced, plan)).toEqual({ a: 't1', b: 't2-nuovo' })
  })

  it('non manda nulla quando tutto è già inviato', () => {
    const local = [ann('a', 't1')]
    expect(planSync(local, { a: 't1' })).toEqual({ upserts: [], deletes: [] })
  })
})

describe('toRow', () => {
  it('rispetta i vincoli della tabella', () => {
    const r = toRow(ann('a', 't', { startSec: -1, endSec: -3, color: 'rosso', termLabel: 'x'.repeat(200) }), 'c1')
    expect(r.start_sec).toBe(0)
    expect(r.end_sec).toBeGreaterThanOrEqual(r.start_sec)
    expect(r.color).toBe('#94a3b8')
    expect(r.term_label).toHaveLength(160)
    expect(r.class_id).toBe('c1')
  })
})

describe('applyRemoteRow, versioni', () => {
  it('scarta una versione più vecchia di quella in mappa', () => {
    const recente = applyRemoteRow({}, row('x', 'altro', { updated_at: '2026-12-13T12:00:00Z', note: 'nuova' }), 'io')
    const dopo = applyRemoteRow(recente, row('x', 'altro', { updated_at: '2026-12-13T11:00:00Z', note: 'vecchia' }), 'io')
    expect(dopo).toBe(recente)
    expect(dopo.x.note).toBe('nuova')
  })

  it('scarta una rimozione più vecchia della versione in mappa', () => {
    const recente = applyRemoteRow({}, row('x', 'altro', { updated_at: '2026-12-13T12:00:00Z' }), 'io')
    const dopo = applyRemoteRow(
      recente,
      row('x', 'altro', { updated_at: '2026-12-13T11:00:00Z', deleted_at: '2026-12-13T11:00:00Z' }),
      'io',
    )
    expect(dopo).toBe(recente)
  })

  it('tiene la rimozione come segnaposto, e una versione viva più vecchia resta fuori', () => {
    const viva = applyRemoteRow({}, row('x', 'altro', { updated_at: '2026-12-13T11:00:00Z' }), 'io')
    const tolta = applyRemoteRow(viva, row('x', 'altro', { updated_at: '2026-12-13T12:00:00Z', deleted_at: '2026-12-13T12:00:00Z' }), 'io')
    expect(tolta.x.deleted).toBe(true)
    const ritardo = applyRemoteRow(tolta, row('x', 'altro', { updated_at: '2026-12-13T11:30:00Z' }), 'io')
    expect(ritardo).toBe(tolta)
    const ripristino = applyRemoteRow(tolta, row('x', 'altro', { updated_at: '2026-12-13T13:00:00Z' }), 'io')
    expect(ripristino.x.deleted).toBeUndefined()
  })

  it('tiene updatedAt nella forma letta dalla riga', () => {
    const dopo = applyRemoteRow({}, row('x', 'altro', { updated_at: '2026-12-13T12:00:00.123+00:00' }), 'io')
    expect(dopo.x.updatedAt).toBe('2026-12-13T12:00:00.123+00:00')
  })
})

describe('applyRemoteRow', () => {
  it('aggiunge le righe degli altri e ignora le proprie', () => {
    const dopo = applyRemoteRow({}, row('x', 'altro'), 'io')
    expect(Object.keys(dopo)).toEqual(['x'])
    expect(applyRemoteRow(dopo, row('y', 'io'), 'io')).toBe(dopo)
  })

  it('toglie le righe cancellate', () => {
    const prima = applyRemoteRow({}, row('x', 'altro'), 'io')
    const dopo = applyRemoteRow(prima, row('x', 'altro', { deleted_at: '2026-12-13T11:00:00Z', updated_at: '2026-12-13T11:00:00Z' }), 'io')
    expect(Object.keys(dopo)).toEqual(['x'])
    expect(dopo.x.deleted).toBe(true)
  })
})

describe('colorForMember', () => {
  it('dà colori diversi ai primi partecipanti e uno stabile agli altri', () => {
    const ordine = ['u1', 'u2', 'u3']
    const colori = ordine.map((u) => colorForMember(u, ordine))
    expect(new Set(colori).size).toBe(3)
    expect(colorForMember('sconosciuto', ordine)).toBe(colorForMember('sconosciuto', ordine))
  })
})

describe('summarizeTerms', () => {
  it('conta persone e occorrenze per termine', () => {
    const out = summarizeTerms([
      { author: 'u1', taxonomy: 'schafer', termId: 'keynote', termLabel: 'Keynote' },
      { author: 'u1', taxonomy: 'schafer', termId: 'keynote', termLabel: 'Keynote' },
      { author: 'u2', taxonomy: 'schafer', termId: 'keynote', termLabel: 'Keynote' },
      { author: 'u2', taxonomy: 'krause', termId: 'biofonia', termLabel: 'Biofonia' },
    ])
    expect(out[0]).toMatchObject({ termId: 'keynote', count: 3, people: 2 })
    expect(out[1]).toMatchObject({ termId: 'biofonia', count: 1, people: 1 })
  })
})

describe('normalizeCode e normalizeNickname', () => {
  it('accetta il codice con spazi e minuscole, rifiuta lettere ambigue', () => {
    expect(normalizeCode(' k7p 2qa ')).toBe('K7P2QA')
    expect(normalizeCode('KO7P2Q')).toBeNull()
    expect(normalizeCode('ABC')).toBeNull()
  })

  it('ripulisce e accorcia il soprannome', () => {
    expect(normalizeNickname('  Giulia   B. ')).toBe('Giulia B.')
    expect(normalizeNickname('   ')).toBeNull()
    expect(normalizeNickname('x'.repeat(40))).toHaveLength(24)
  })
})

describe('reconcileOnJoin', () => {
  it('lascia nella classe le proprie annotazioni assenti dal progetto locale', () => {
    const righe = [row('mia-vecchia', 'io'), row('mia-anche-qui', 'io'), row('sua', 'altro')]
    const { synced, others } = reconcileOnJoin([ann('mia-anche-qui', 't-locale')], righe, 'io')
    expect(synced).toEqual({ 'mia-anche-qui': 't-locale' })
    expect(Object.keys(others)).toEqual(['sua'])
    // Con lo stato così ricostruito il primo invio non segna nulla come cancellato.
    expect(planSync([ann('mia-anche-qui', 't-locale')], synced)).toEqual({ upserts: [], deletes: [] })
  })

  it('rimanda una propria annotazione rimossa sul server ma ancora presente nel progetto', () => {
    const righe = [row('a', 'io', { deleted_at: '2026-12-13T11:00:00Z' })]
    const { synced } = reconcileOnJoin([ann('a', 't1')], righe, 'io')
    expect(synced).toEqual({})
    expect(planSync([ann('a', 't1')], synced).upserts.map((a) => a.id)).toEqual(['a'])
  })

  it('porta le rimozioni degli altri come segnaposto', () => {
    const righe = [row('b', 'altro', { deleted_at: '2026-12-13T11:00:00Z', updated_at: '2026-12-13T11:00:00Z' })]
    const { others } = reconcileOnJoin([], righe, 'io')
    expect(others.b.deleted).toBe(true)
  })
})
