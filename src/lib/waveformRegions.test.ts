import { describe, expect, it } from 'vitest'
import type { Annotation, StructuralSection } from '../types/annotation'
import type { RemoteAnnotation } from './classeDiff'
import { arrangeLabels, moveSpan, regionItems, regionKey, remoteItems, type TaggedRegion } from './waveformRegions'

const rowsOf = (...args: Parameters<typeof arrangeLabels>) => arrangeLabels(...args).map((p) => p.row)

describe('arrangeLabels', () => {
  it('tiene sulla prima fila le etichette che non si toccano', () => {
    expect(rowsOf([{ left: 0, width: 50 }, { left: 60, width: 50 }, { left: 120, width: 50 }], 3, 800)).toEqual([0, 0, 0])
  })

  it('porta sulla fila dopo una etichetta che coprirebbe la precedente', () => {
    expect(rowsOf([{ left: 0, width: 80 }, { left: 40, width: 80 }, { left: 90, width: 40 }], 3, 800)).toEqual([0, 1, 0])
  })

  it('rispetta la sequenza di ingresso anche quando le etichette arrivano mescolate', () => {
    expect(rowsOf([{ left: 40, width: 80 }, { left: 0, width: 80 }], 3, 800)).toEqual([1, 0])
  })

  it('con le file piene scorre a destra, dopo la etichetta che finisce prima', () => {
    expect(arrangeLabels([{ left: 0, width: 100 }, { left: 0, width: 40 }, { left: 0, width: 40 }], 2, 800)).toEqual([
      { row: 0, left: 0 },
      { row: 1, left: 0 },
      { row: 1, left: 44 },
    ])
  })

  it('se dovrebbe allontanarsi troppo si sovrappone, lasciando scoperto un inizio alla volta', () => {
    const coincidenti = Array.from({ length: 4 }, () => ({ left: 0, width: 190 }))
    expect(arrangeLabels(coincidenti, 1, 800).map((p) => p.left)).toEqual([0, 28, 56, 84])
    expect(arrangeLabels(coincidenti, 2, 800)).toEqual([
      { row: 0, left: 0 },
      { row: 1, left: 0 },
      { row: 0, left: 28 },
      { row: 1, left: 28 },
    ])
  })

  it('in fondo alla forma d onda le etichette arretrano e ognuna conserva il suo pezzo scoperto', () => {
    const spans = Array.from({ length: 3 }, () => ({ left: 40, width: 60 }))
    expect(arrangeLabels(spans, 1, 100).map((p) => p.left)).toEqual([16, 44, 72])
    const lontana = [{ left: 0, width: 60 }, ...Array.from({ length: 4 }, () => ({ left: 740, width: 60 }))]
    expect(arrangeLabels(lontana, 1, 800).map((p) => p.left)).toEqual([0, 688, 716, 744, 772])
  })

  it('una etichetta corta sopra una lunga tiene conto di dove finisce la lunga', () => {
    const places = arrangeLabels([{ left: 0, width: 190 }, { left: 0, width: 40 }, { left: 80, width: 40 }], 1, 800)
    expect(places.map((p) => p.left)).toEqual([0, 28, 194])
  })

  it('rispetta la distanza minima fra due etichette', () => {
    expect(rowsOf([{ left: 0, width: 50 }, { left: 52, width: 50 }], 3, 800)).toEqual([0, 1])
    expect(rowsOf([{ left: 0, width: 50 }, { left: 54, width: 50 }], 3, 800)).toEqual([0, 0])
  })

  it('accetta un elenco vuoto', () => {
    expect(arrangeLabels([], 3, 800)).toEqual([])
  })
})

describe('moveSpan', () => {
  it('lascia invariato un riquadro spostato in mezzo alla registrazione', () => {
    expect(moveSpan(10, 5, 60)).toEqual({ startSec: 10, endSec: 15 })
  })

  it('ferma il riquadro al tempo zero con la sua durata', () => {
    expect(moveSpan(-3, 5, 60)).toEqual({ startSec: 0, endSec: 5 })
  })

  it('ferma il riquadro alla fine con la sua durata', () => {
    expect(moveSpan(58, 5, 60)).toEqual({ startSec: 55, endSec: 60 })
  })

  it('tiene un punto senza durata dentro la registrazione', () => {
    expect(moveSpan(70, 0, 60)).toEqual({ startSec: 60, endSec: 60 })
  })

  it('riduce alla registrazione un riquadro più lungo', () => {
    expect(moveSpan(4, 90, 60)).toEqual({ startSec: 0, endSec: 60 })
  })
})

describe('regionItems e regionKey', () => {
  const annotation = { id: 'a1', startSec: 1, endSec: 2, termLabel: 'Biofonia', color: '#22d3ee' } as Annotation
  const section: StructuralSection = { id: 'a1', startSec: 0, endSec: 9, label: 'Apertura' }

  it('tiene distinti una annotazione e una sezione con lo stesso id', () => {
    const items = regionItems([annotation], [section])
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual(['annotation:a1', 'structure:a1'])
    expect(items[1]).toMatchObject({ label: 'Apertura', color: '#38bdf8' })
  })

  it('mette il soprannome davanti alle annotazioni altrui e toglie una nota vuota', () => {
    const base = { startSec: 1, endSec: 2, termLabel: 'Biofonia', author: 'u1' }
    const remote = [{ ...base, id: 'r1', note: 'Gabbiani.' }, { ...base, id: 'r2', note: '' }] as RemoteAnnotation[]
    const items = remoteItems(remote, () => '#f472b6', () => 'Giulia')
    expect(items[0]).toEqual({ kind: 'remote', id: 'r1', startSec: 1, endSec: 2, label: 'Giulia: Biofonia', color: '#f472b6', note: 'Gabbiani.' })
    expect(items[1].note).toBeUndefined()
  })

  it('dà una chiave ai soli riquadri del progetto', () => {
    const region = (data?: TaggedRegion['data']) => ({ data }) as TaggedRegion
    expect(regionKey(region({ kind: 'structure', id: 's1' }))).toBe('structure:s1')
    expect(regionKey(region({ kind: 'selection' }))).toBeNull()
    expect(regionKey(region())).toBeNull()
  })
})
