import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchClassState } from './classe'
import type { AnnotationRow } from './classeDiff'

/** Riga d'annotazione con un id ordinabile come gli uuid in Postgres. */
function riga(n: number): AnnotationRow {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  return {
    id,
    class_id: 'c1',
    author: `u${n % 7}`,
    start_sec: 1,
    end_sec: 2,
    taxonomy: 'schafer',
    term_id: 'keynote',
    term_label: 'Keynote',
    note: '',
    color: '#ff0000',
    updated_at: '2026-12-16T10:00:00Z',
    deleted_at: null,
  }
}

interface MembroFinto {
  user_id: string
  nickname: string
  joined_at: string
}

/** Il client finto di PostgREST risponde con al più `massimo` righe per richiesta, come il
 * massimo di righe dell'API, per annotazioni e partecipanti, in ordine di chiave e dopo il
 * cursore. Il conteggio, quando richiesto, vale per le righe presenti all'istante della pagina,
 * prima della funzione `dopoLettura` che può aggiungerne. */
function clientFinto(
  righe: AnnotationRow[],
  massimo: number,
  dopoLettura?: (n: number) => void,
  membri: MembroFinto[] = [],
) {
  const letture: Array<{ tabella: string; dopo: string | null; righe: number }> = []
  const from = (tabella: string) => {
    let dopo: string | null = null
    let chiave = 'id'
    let limite = Number.POSITIVE_INFINITY
    let conta = false
    let segnale: AbortSignal | undefined
    const esegui = () => {
      if (segnale?.aborted) return Promise.reject(new DOMException('annullata', 'AbortError'))
      if (tabella === 'classes')
        return { data: { id: 'c1', code: 'ABCDEF', title: 'Prova', audio_sha256: 'a'.repeat(64), owner: 'u0', closed_at: null }, error: null }
      const sorgente = (tabella === 'members' ? [...membri] : [...righe]) as unknown as Array<Record<string, unknown>>
      const pagina = sorgente
        .filter((r) => dopo === null || String(r[chiave]) > dopo)
        .sort((x, y) => (String(x[chiave]) < String(y[chiave]) ? -1 : 1))
        .slice(0, Math.min(limite, massimo))
      const totale = sorgente.length
      letture.push({ tabella, dopo, righe: pagina.length })
      if (tabella === 'annotations') dopoLettura?.(letture.filter((l) => l.tabella === 'annotations').length)
      return { data: pagina, error: null, count: conta ? totale : null }
    }
    const q = {
      select: (_colonne: string, opzioni?: { count?: string }) => {
        conta = Boolean(opzioni?.count)
        return q
      },
      eq: () => q,
      gt: (colonna: string, valore: string) => {
        chiave = colonna
        dopo = valore
        return q
      },
      order: (colonna: string) => {
        chiave = colonna
        return q
      },
      limit: (n: number) => {
        limite = n
        return q
      },
      single: () => q,
      abortSignal: (s: AbortSignal) => {
        segnale = s
        return q
      },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve().then(esegui).then(ok, ko),
    }
    return q
  }
  return { client: { from } as unknown as SupabaseClient, letture }
}

describe('fetchClassState, lettura a pagine', () => {
  it('legge tutte le annotazioni oltre le 1.000 righe di una richiesta', async () => {
    const righe = Array.from({ length: 2500 }, (_, i) => riga(i))
    const { client, letture } = clientFinto(righe, 1000)
    const stato = await fetchClassState(client, 'c1')
    expect(stato.rows).toHaveLength(2500)
    expect(new Set(stato.rows.map((r) => r.id)).size).toBe(2500)
    expect(letture.filter((l) => l.tabella === 'annotations').map((l) => l.righe)).toEqual([1000, 1000, 500, 0])
  })

  it('regge un massimo di righe dell\'API più basso della pagina', async () => {
    const righe = Array.from({ length: 700 }, (_, i) => riga(i))
    const { client, letture } = clientFinto(righe, 300)
    const stato = await fetchClassState(client, 'c1')
    expect(stato.rows).toHaveLength(700)
    expect(letture.filter((l) => l.tabella === 'annotations').map((l) => l.righe)).toEqual([300, 300, 100, 0])
  })

  it('legge anche una riga inserita fra una pagina e l\'altra', async () => {
    const righe = Array.from({ length: 2000 }, (_, i) => riga(i * 2))
    // Dopo la prima pagina, contata con 2.000 righe, entra una riga con l'id fra il cursore e
    // l'ultima riga vecchia; un arresto sul conteggio perderebbe proprio l'ultima.
    const { client } = clientFinto(righe, 1000, (n) => {
      if (n === 1) righe.push(riga(2501))
    })
    const stato = await fetchClassState(client, 'c1')
    const ids = stato.rows.map((r) => r.id)
    expect(ids).toHaveLength(2001)
    expect(ids.filter((id) => id === riga(2501).id)).toHaveLength(1)
    expect(ids.filter((id) => id === riga(3998).id)).toHaveLength(1)
  })

  it('chiude con una pagina vuota anche dopo una pagina piena esatta', async () => {
    const righe = Array.from({ length: 600 }, (_, i) => riga(i))
    const { client, letture } = clientFinto(righe, 300)
    const stato = await fetchClassState(client, 'c1')
    expect(stato.rows).toHaveLength(600)
    expect(letture.filter((l) => l.tabella === 'annotations').map((l) => l.righe)).toEqual([300, 300, 0])
  })

  it('legge i partecipanti a pagine per utente e li ordina per ingresso', async () => {
    const membri = Array.from({ length: 5 }, (_, i) => ({ user_id: `u${i}`, nickname: `N${i}`, joined_at: `2026-12-16T10:00:0${4 - i}Z` }))
    const { client, letture } = clientFinto([], 2, undefined, membri)
    const stato = await fetchClassState(client, 'c1')
    expect(stato.members.map((m) => m.nickname)).toEqual(['N4', 'N3', 'N2', 'N1', 'N0'])
    expect(letture.filter((l) => l.tabella === 'members').map((l) => l.righe)).toEqual([2, 2, 1, 0])
  })

  it('si ferma quando la lettura viene annullata dopo la prima pagina', async () => {
    const controllo = new AbortController()
    const righe = Array.from({ length: 5 }, (_, i) => riga(i))
    const { client, letture } = clientFinto(righe, 2, (n) => {
      if (n === 1) controllo.abort()
    })
    await expect(fetchClassState(client, 'c1', controllo.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(letture.filter((l) => l.tabella === 'annotations')).toHaveLength(1)
  })
})
