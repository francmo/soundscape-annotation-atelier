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

/** Client finto di PostgREST: la tabella delle annotazioni risponde con al più `massimo` righe
 * per richiesta, come il massimo di righe dell'API, e col conteggio solo quando richiesto. */
function clientFinto(righe: AnnotationRow[], massimo: number, dopoLettura?: (n: number) => void) {
  const letture: Array<{ dopo: string | null; righe: number }> = []
  const from = (tabella: string) => {
    let dopo: string | null = null
    let limite = Number.POSITIVE_INFINITY
    let conta = false
    const esegui = () => {
      if (tabella === 'classes')
        return { data: { id: 'c1', code: 'ABCDEF', title: 'Prova', audio_sha256: 'a'.repeat(64), owner: 'u0', closed_at: null }, error: null }
      if (tabella === 'members') return { data: dopo === null ? [{ user_id: 'u2', nickname: 'B', joined_at: '2' }, { user_id: 'u1', nickname: 'A', joined_at: '1' }] : [], error: null }
      const pagina = righe
        .filter((r) => dopo === null || r.id > dopo)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, Math.min(limite, massimo))
      letture.push({ dopo, righe: pagina.length })
      dopoLettura?.(letture.length)
      return { data: pagina, error: null, count: conta ? righe.length : null }
    }
    const q = {
      select: (_colonne: string, opzioni?: { count?: string }) => {
        conta = Boolean(opzioni?.count)
        return q
      },
      eq: () => q,
      gt: (_colonna: string, valore: string) => {
        dopo = valore
        return q
      },
      order: () => q,
      limit: (n: number) => {
        limite = n
        return q
      },
      single: () => q,
      abortSignal: () => q,
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko),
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
    expect(letture.map((l) => l.righe)).toEqual([1000, 1000, 500, 0])
    expect(stato.members.map((m) => m.nickname)).toEqual(['A', 'B'])
  })

  it('regge un massimo di righe dell\'API più basso della pagina', async () => {
    const righe = Array.from({ length: 700 }, (_, i) => riga(i))
    const { client, letture } = clientFinto(righe, 300)
    const stato = await fetchClassState(client, 'c1')
    expect(stato.rows).toHaveLength(700)
    expect(letture.map((l) => l.righe)).toEqual([300, 300, 100, 0])
  })

  it('legge anche una riga inserita fra una pagina e l\'altra', async () => {
    const righe = Array.from({ length: 2000 }, (_, i) => riga(i * 2))
    // Dopo la prima pagina entra una riga con l'id fra il cursore e l'ultima riga vecchia.
    const { client } = clientFinto(righe, 1000, (n) => {
      if (n === 1) righe.push(riga(2501))
    })
    const stato = await fetchClassState(client, 'c1')
    expect(stato.rows).toHaveLength(2001)
    expect(stato.rows.some((r) => r.id === riga(3998).id)).toBe(true)
  })
})
