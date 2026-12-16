import { describe, expect, it } from 'vitest'
import type { Annotation } from '../types/annotation'
import {
  applyPlan,
  applyRemoteRow,
  colorForMember,
  isShareable,
  leggiRegistro,
  registraInvii,
  registraRimozioni,
  registroVuoto,
  applicaRegistro,
  segnaRimozioniLocali,
  segnaInCorso,
  testoPerTabella,
  type RegistroInviati,
  termineCondiviso,
  versioneDi,
  normalizeCode,
  normalizeNickname,
  planSync,
  reconcileOnJoin,
  serverIdOf,
  summarizeTerms,
  toRow,
  type AnnotationRow,
} from './classeDiff'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
// Versioni locali (updatedAt), in ordine.
const T = '2026-12-16T10:00:00.000Z'
const T1 = '2026-12-16T10:00:01.000Z'
const T2 = '2026-12-16T10:00:02.000Z'
const T3 = '2026-12-16T10:00:03.000Z'
const T2_NUOVO = '2026-12-16T10:00:04.000Z'
const T_LOCALE = '2026-12-16T10:00:05.000Z'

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
    const local = [ann('a', T1), ann('b', T2_NUOVO)]
    const synced = { b: T2, c: T3 }
    const plan = planSync(local, synced)
    expect(plan.upserts.map((a) => a.id)).toEqual(['a', 'b'])
    expect(plan.deletes).toEqual(['c'])
    expect(applyPlan(synced, plan)).toEqual({ a: T1, b: T2_NUOVO })
  })

  it('non manda nulla quando tutto è già inviato', () => {
    const local = [ann('a', T1)]
    expect(planSync(local, { a: T1 })).toEqual({ upserts: [], deletes: [] })
  })

  it('lascia fuori le annotazioni non condivisibili e cancella quelle già inviate', () => {
    const local = [ann('a', T1, { startSec: Number.NaN }), ann('b', T2, { termId: '  ' })]
    expect(planSync(local, { a: T1 })).toEqual({ upserts: [], deletes: ['a'] })
  })
})

describe('serverIdOf', () => {
  it('è stabile, cambia con l\'autore e dà un uuid anche da un id qualsiasi', () => {
    const id = serverIdOf('io', 'a')
    expect(id).toMatch(UUID)
    expect(serverIdOf('io', 'a')).toBe(id)
    expect(serverIdOf('altro', 'a')).not.toBe(id)
    expect(serverIdOf('io', 'ann_001 con spazi')).toMatch(UUID)
  })
})

describe('isShareable', () => {
  it('vuole tempi finiti, tassonomia e termine', () => {
    expect(isShareable(ann('a', T))).toBe(true)
    expect(isShareable(ann('a', T, { endSec: Number.POSITIVE_INFINITY }))).toBe(false)
    expect(isShareable(ann('a', T, { termId: '' }))).toBe(false)
    expect(isShareable({ ...ann('a', T), taxonomy: undefined } as unknown as Annotation)).toBe(false)
  })
})

describe('toRow', () => {
  it('rispetta i vincoli della tabella', () => {
    const r = toRow(ann('a', T, { startSec: -1, endSec: -3, color: 'rosso', termLabel: 'x'.repeat(200) }), 'c1', 'io')
    expect(r.start_sec).toBe(0)
    expect(r.end_sec).toBeGreaterThanOrEqual(r.start_sec)
    expect(r.color).toBe('#94a3b8')
    expect(r.term_label).toHaveLength(160)
    expect(r.class_id).toBe('c1')
  })

  it('usa l\'id derivato, sostituisce un\'etichetta vuota col termine e accorcia il termine', () => {
    const r = toRow(ann('a', T, { termLabel: '  ', termId: 'k'.repeat(130) }), 'c1', 'io')
    expect(r.id).toBe(serverIdOf('io', 'a'))
    expect(r.term_id).toHaveLength(120)
    expect(r.term_label).toBe('k'.repeat(120))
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
    const righe = [
      row(serverIdOf('io', 'mia-vecchia'), 'io'),
      row(serverIdOf('io', 'mia-anche-qui'), 'io'),
      row('sua', 'altro'),
    ]
    const { synced, others } = reconcileOnJoin([ann('mia-anche-qui', T_LOCALE)], righe, 'io')
    expect(synced).toEqual({ 'mia-anche-qui': T_LOCALE })
    expect(Object.keys(others)).toEqual(['sua'])
    // Con lo stato così ricostruito il primo invio non segna nulla come cancellato.
    expect(planSync([ann('mia-anche-qui', T_LOCALE)], synced)).toEqual({ upserts: [], deletes: [] })
  })

  it('rimanda una propria annotazione rimossa sul server ma ancora presente nel progetto', () => {
    const righe = [row(serverIdOf('io', 'a'), 'io', { deleted_at: '2026-12-13T11:00:00Z' })]
    const { synced } = reconcileOnJoin([ann('a', T1)], righe, 'io')
    expect(synced).toEqual({})
    expect(planSync([ann('a', T1)], synced).upserts.map((a) => a.id)).toEqual(['a'])
  })

  it('tratta come altrui la riga di un altro autore con lo stesso id locale', () => {
    const righe = [row(serverIdOf('altro', 'a'), 'altro')]
    const { synced, others } = reconcileOnJoin([ann('a', T1)], righe, 'io')
    expect(synced).toEqual({})
    expect(Object.keys(others)).toEqual([serverIdOf('altro', 'a')])
    expect(planSync([ann('a', T1)], synced).upserts.map((a) => a.id)).toEqual(['a'])
  })

  it('ripropone una propria annotazione cambiata in locale dopo l\'ultimo invio', () => {
    const spostata = ann('a', T2, { startSec: 1.5 })
    const conNota = ann('b', T2, { note: 'scritta offline' })
    const uguale = ann('c', T1)
    const righe = [row(serverIdOf('io', 'a'), 'io'), row(serverIdOf('io', 'b'), 'io'), row(serverIdOf('io', 'c'), 'io')]
    const { synced } = reconcileOnJoin([spostata, conNota, uguale], righe, 'io')
    expect(synced).toEqual({ a: '', b: '', c: T1 })
    expect(planSync([spostata, conNota, uguale], synced).upserts.map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('porta le rimozioni degli altri come segnaposto', () => {
    const righe = [row('b', 'altro', { deleted_at: '2026-12-13T11:00:00Z', updated_at: '2026-12-13T11:00:00Z' })]
    const { others } = reconcileOnJoin([], righe, 'io')
    expect(others.b.deleted).toBe(true)
  })
})

describe('dati importati e stato inviato', () => {
  it('lascia nel progetto le annotazioni con nota, versione o tassonomia illeggibili', () => {
    expect(isShareable({ ...ann('a', T1), note: 42 } as unknown as Annotation)).toBe(false)
    expect(isShareable({ ...ann('a', T1), updatedAt: undefined } as unknown as Annotation)).toBe(false)
    expect(isShareable(ann('a', 'ieri'))).toBe(false)
    expect(isShareable(ann('a', T1, { taxonomy: '   ' as Annotation['taxonomy'] }))).toBe(false)
    expect(isShareable(ann('', T1))).toBe(false)
  })

  it('invia una sola volta un id ripetuto nel progetto', () => {
    const plan = planSync([ann('a', T1), ann('a', T2, { note: 'seconda' })], {})
    expect(plan.upserts).toHaveLength(1)
    expect(plan.upserts[0].note).toBe('seconda')
  })

  it('tratta __proto__ come un id qualsiasi', () => {
    const dopo = applyPlan(segnaInCorso({}, [ann('__proto__', T1)]), { upserts: [ann('__proto__', T1)], deletes: [] })
    expect(Object.keys(dopo)).toEqual(['__proto__'])
    expect(planSync([], dopo).deletes).toEqual(['__proto__'])
  })

  it('segna come forse presenti sul server gli id in invio, così la rimozione parte anche dopo un invio fallito', () => {
    const inCorso = segnaInCorso({ b: T2 }, [ann('a', T1), ann('b', T3)])
    expect(inCorso).toEqual({ a: '', b: T2 })
    expect(planSync([ann('b', T3)], inCorso).deletes).toEqual(['a'])
  })

  it('normalizza termine ed etichetta come la tabella', () => {
    expect(termineCondiviso({ termId: 'k'.repeat(130), termLabel: ' ' })).toEqual({ termId: 'k'.repeat(120), termLabel: 'k'.repeat(120) })
    expect(termineCondiviso({ termId: 'keynote', termLabel: '\u0000' })).toEqual({ termId: 'keynote', termLabel: 'keynote' })
    expect(isShareable(ann('a', T1, { termId: '\u0000' }))).toBe(false)
    expect(isShareable(ann('a', T1, { taxonomy: '\u0000' as Annotation['taxonomy'] }))).toBe(false)
  })
})

describe('versioni al microsecondo', () => {
  it('ordina due versioni nello stesso millisecondo', () => {
    expect(versioneDi('2026-12-16T10:00:00.123456+00:00')).toBeGreaterThan(versioneDi('2026-12-16T10:00:00.123455+00:00'))
    expect(versioneDi('2026-12-16T10:00:00Z')).toBe(Date.parse('2026-12-16T10:00:00Z') * 1000)
  })

  it('tiene la versione più recente anche nello stesso millisecondo', () => {
    const nuova = applyRemoteRow({}, row('x', 'altro', { updated_at: '2026-12-16T10:00:00.123402+00:00', note: 'nuova' }), 'io')
    const dopo = applyRemoteRow(nuova, row('x', 'altro', { updated_at: '2026-12-16T10:00:00.123401+00:00', note: 'vecchia' }), 'io')
    expect(dopo.x.note).toBe('nuova')
  })
})

describe('reconcileOnJoin con il registro del dispositivo', () => {
  const righe = [row(serverIdOf('io', 'a'), 'io', { start_sec: 9 })]
  const reg = (extra: Partial<RegistroInviati>): RegistroInviati => ({ ...registroVuoto('p1'), ...extra })

  it('invia una copia locale più recente della versione confermata', () => {
    expect(reconcileOnJoin([ann('a', T3)], righe, 'io', reg({ versioni: { a: T2 } }), 'p1').synced).toEqual({ a: '' })
  })

  it('lascia sul server la versione confermata quando la copia locale è più vecchia', () => {
    const { synced } = reconcileOnJoin([ann('a', T1)], righe, 'io', reg({ versioni: { a: T2 } }), 'p1')
    expect(synced).toEqual({ a: T1 })
    expect(planSync([ann('a', T1)], synced).upserts).toEqual([])
  })

  it('senza versione confermata decide il contenuto', () => {
    expect(reconcileOnJoin([ann('a', T1)], righe, 'io', registroVuoto('p1'), 'p1').synced).toEqual({ a: '' })
  })

  it('cancella una riga con la rimozione locale registrata da questo progetto, anche tolta offline', () => {
    const { synced } = reconcileOnJoin([], righe, 'io', reg({ rimozioniLocali: { a: T2 } }), 'p1')
    expect(planSync([], synced).deletes).toEqual(['a'])
  })

  it('lascia nella classe una riga confermata assente da una copia salvata prima dell\'invio', () => {
    expect(reconcileOnJoin([], righe, 'io', reg({ versioni: { a: T2 } }), 'p1').synced).toEqual({})
  })

  it('tiene ferma una copia locale cancellata anche quando la pulizia ha tolto il segnaposto', () => {
    const { synced } = reconcileOnJoin([ann('a', T1)], [], 'io', reg({ rimosse: { a: T2 } }), 'p1')
    expect(planSync([ann('a', T1)], synced)).toEqual({ upserts: [], deletes: [] })
  })

  it('con un altro progetto lascia la riga nella classe', () => {
    expect(reconcileOnJoin([], righe, 'io', reg({ versioni: { a: T2 } }), 'p2').synced).toEqual({})
  })

  it('tiene fuori dalla classe una copia locale più vecchia di una cancellazione confermata', () => {
    const cancellata = [row(serverIdOf('io', 'a'), 'io', { deleted_at: T3 })]
    const { synced } = reconcileOnJoin([ann('a', T1)], cancellata, 'io', reg({ rimosse: { a: T2 } }), 'p1')
    expect(planSync([ann('a', T1)], synced)).toEqual({ upserts: [], deletes: [] })
  })

  it('ripropone una riga cancellata e poi modificata in locale', () => {
    const cancellata = [row(serverIdOf('io', 'a'), 'io', { deleted_at: T3 })]
    const { synced } = reconcileOnJoin([ann('a', T3)], cancellata, 'io', reg({ rimosse: { a: T2 } }), 'p1')
    expect(planSync([ann('a', T3)], synced).upserts.map((x) => x.id)).toEqual(['a'])
  })
})

describe('registro del dispositivo', () => {
  it('legge solo voci valide', () => {
    const r = leggiRegistro({ progetto: 'p1', versioni: { a: T1, b: 'ieri', c: 3 }, rimosse: ['x'], salvatoIl: T2 })
    expect(r.progetto).toBe('p1')
    expect({ ...r.versioni }).toEqual({ a: T1 })
    expect({ ...r.rimosse }).toEqual({})
    expect(r.salvatoIl).toBe(T2)
    expect({ ...leggiRegistro([1, 2]).versioni }).toEqual({})
    expect(leggiRegistro(null).progetto).toBeNull()
  })

  it('aggiorna solo gli id confermati e conserva le altre conferme', () => {
    let r = registraInvii(registroVuoto('p1'), [ann('a', T3)], T3)
    r = registraInvii(r, [ann('b', T1)], T3)
    expect({ ...r.versioni }).toEqual({ a: T3, b: T1 })
    r = registraRimozioni(r, ['a'], T3)
    expect({ ...r.versioni }).toEqual({ b: T1 })
    expect({ ...r.rimosse }).toEqual({ a: T3 })
    r = registraInvii(r, [ann('a', T2_NUOVO)], T2_NUOVO)
    expect({ ...r.rimosse }).toEqual({})
  })

  it('accorcia i testi per caratteri interi e toglie il carattere nullo', () => {
    expect(testoPerTabella('ab\u0000c', 10)).toBe('abc')
    expect(testoPerTabella('😀😀😀', 2)).toBe('😀😀')
    expect(isShareable(null as unknown as Annotation)).toBe(false)
  })
})

describe('registro dopo il ritorno a una copia del progetto', () => {
  const r = { ...registroVuoto('p1'), versioni: { b: T3 } as Record<string, string>, rimosse: { a: T2 } as Record<string, string> }
  it('tiene ferme le copie più vecchie di cancellazioni e versioni confermate, e invia le più recenti', () => {
    const local = [ann('a', T1), ann('b', T2), ann('c', T3)]
    const synced = applicaRegistro(local, {}, r)
    expect(planSync(local, synced).upserts.map((x) => x.id)).toEqual(['c'])
    const dopo = applicaRegistro([ann('a', T2_NUOVO)], {}, r)
    expect(planSync([ann('a', T2_NUOVO)], dopo).upserts.map((x) => x.id)).toEqual(['a'])
  })

  it('registra le rimozioni locali e le toglie alla conferma', () => {
    let reg = segnaRimozioniLocali(registroVuoto('p1'), ['a'], T1)
    expect({ ...reg.rimozioniLocali }).toEqual({ a: T1 })
    expect(segnaRimozioniLocali(reg, ['a'], T2)).toBe(reg)
    reg = registraRimozioni(reg, ['a'], T2)
    expect({ ...reg.rimozioniLocali }).toEqual({})
    expect({ ...reg.rimosse }).toEqual({ a: T2 })
  })
})
