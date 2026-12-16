// Logica pura della classe d'ascolto condivisa, cioè confronto fra le annotazioni locali e
// quelle già inviate a Supabase, conversione da e verso le righe della tabella,
// colori dei partecipanti e riepilogo dei termini. Codice puro, provato con vitest.
import { v5 as uuidv5 } from 'uuid'
import type { Annotation, TaxonomyId } from '../types/annotation'

/** Spazio dei nomi fisso degli id lato server (uuid v5). Cambiarlo rende irriconoscibili
 * come proprie tutte le righe già condivise. */
const SPAZIO_ID_SERVER = 'ac82be5d-7ec7-44ab-9441-4353ade43bfd'

/** Id della riga sul server, derivato da autore e id locale. Due autori con lo stesso id
 * locale (un progetto JSON distribuito alla classe, lo stesso progetto aperto con un'altra
 * identità anonima) scrivono su righe distinte, e un id locale in qualunque formato diventa
 * un uuid valido per la colonna della tabella. */
export function serverIdOf(userId: string, localId: string): string {
  return uuidv5(`${userId}:${localId}`, SPAZIO_ID_SERVER)
}

/** Vero quando l'annotazione diventa una riga valida della tabella, cioè con tempi finiti,
 * tassonomia e termine presenti. Le altre restano nel solo progetto locale. */
export function isShareable(a: Annotation): boolean {
  return (
    Number.isFinite(a.startSec) &&
    Number.isFinite(a.endSec) &&
    typeof a.taxonomy === 'string' &&
    a.taxonomy.length >= 1 &&
    a.taxonomy.length <= 32 &&
    typeof a.termId === 'string' &&
    a.termId.trim().length >= 1
  )
}

/** Riga della tabella public.annotations, come la restituisce Supabase. */
export interface AnnotationRow {
  id: string
  class_id: string
  author: string
  start_sec: number
  end_sec: number
  taxonomy: string
  term_id: string
  term_label: string
  note: string
  color: string
  updated_at: string
  deleted_at: string | null
}

/** Annotazione di un altro partecipante, mostrata in sola lettura. */
export interface RemoteAnnotation {
  id: string
  author: string
  startSec: number
  endSec: number
  taxonomy: TaxonomyId
  termId: string
  termLabel: string
  note: string
  /** updated_at della riga, scritto dal database, per tenere la versione più recente. */
  updatedAt: string
  /** Segnaposto di un'annotazione rimossa, che tiene la sua versione e resta fuori dalla vista. */
  deleted?: boolean
}

/** Stato inviato, con l'updatedAt dell'ultima versione mandata per ogni id locale. */
export type SyncedState = Record<string, string>

export interface SyncPlan {
  /** Annotazioni nuove o cambiate da inviare. */
  upserts: Annotation[]
  /** Id inviati in passato e tolti in locale, da segnare come cancellati. */
  deletes: string[]
}

/** Piano d'invio sulle sole annotazioni condivisibili. Una già inviata che smette di
 * esserlo conta come tolta e si segna cancellata. */
export function planSync(local: Annotation[], synced: SyncedState): SyncPlan {
  const condivisibili = local.filter(isShareable)
  const upserts = condivisibili.filter((a) => synced[a.id] !== a.updatedAt)
  const presenti = new Set(condivisibili.map((a) => a.id))
  const deletes = Object.keys(synced).filter((id) => !presenti.has(id))
  return { upserts, deletes }
}

/** Stato inviato dopo un piano andato a buon fine. */
export function applyPlan(synced: SyncedState, plan: SyncPlan): SyncedState {
  const next: SyncedState = { ...synced }
  for (const a of plan.upserts) next[a.id] = a.updatedAt
  for (const id of plan.deletes) delete next[id]
  return next
}

/** Riga della tabella per un'annotazione condivisibile dell'utente, con l'id derivato e i
 * valori portati dentro i vincoli della tabella. */
export function toRow(
  a: Annotation,
  classId: string,
  userId: string,
): Omit<AnnotationRow, 'author' | 'updated_at' | 'deleted_at'> {
  const start = Math.max(0, a.startSec)
  const etichetta = typeof a.termLabel === 'string' && a.termLabel.trim() ? a.termLabel : a.termId
  return {
    id: serverIdOf(userId, a.id),
    class_id: classId,
    start_sec: start,
    end_sec: Math.max(start, a.endSec),
    taxonomy: a.taxonomy,
    term_id: a.termId.slice(0, 120),
    term_label: etichetta.slice(0, 160),
    note: (a.note ?? '').slice(0, 1000),
    color: /^#[0-9a-fA-F]{6}$/.test(a.color) ? a.color : '#94a3b8',
  }
}

export function fromRow(row: AnnotationRow): RemoteAnnotation {
  return {
    id: row.id,
    author: row.author,
    startSec: row.start_sec,
    endSec: row.end_sec,
    taxonomy: row.taxonomy as TaxonomyId,
    termId: row.term_id,
    termLabel: row.term_label,
    note: row.note,
    updatedAt: row.updated_at,
  }
}

/** Mappa delle annotazioni remote dopo un evento di Realtime o una lettura. Le righe
 * dell'utente stesso restano fuori. Ogni riga vale per la sua versione (updated_at, scritto
 * dal database a ogni insert e update, rimozioni comprese): una versione più vecchia di quella
 * in mappa si scarta, e una rimozione diventa un segnaposto che ricorda la sua versione. */
export function applyRemoteRow(
  current: Record<string, RemoteAnnotation>,
  row: AnnotationRow,
  myUserId: string,
): Record<string, RemoteAnnotation> {
  if (row.author === myUserId) return current
  const presente = current[row.id]
  if (presente && Date.parse(presente.updatedAt) > Date.parse(row.updated_at)) return current
  return { ...current, [row.id]: row.deleted_at ? { ...fromRow(row), deleted: true } : fromRow(row) }
}

/** Vero quando la riga sul server porta già la versione locale, con tempi uguali a meno di
 * un milionesimo di secondo e campi di testo identici. */
function sameContent(r: AnnotationRow, atteso: Omit<AnnotationRow, 'author' | 'updated_at' | 'deleted_at'>): boolean {
  return (
    Math.abs(r.start_sec - atteso.start_sec) < 1e-6 &&
    Math.abs(r.end_sec - atteso.end_sec) < 1e-6 &&
    r.taxonomy === atteso.taxonomy &&
    r.term_id === atteso.term_id &&
    r.term_label === atteso.term_label &&
    r.note === atteso.note &&
    r.color === atteso.color
  )
}

/** Stato di partenza quando si entra in una classe, dalle righe lette sul server. Una propria
 * riga si riconosce dall'id derivato. Se l'annotazione locale corrispondente ha lo stesso
 * contenuto della riga, vale già inviata e parte solo alla modifica successiva; se è cambiata
 * (per esempio offline, prima di una ricarica) resta fuori dallo stato inviato e si ripropone.
 * Una propria riga senza annotazione locale resta nella classe, fuori dallo stato inviato,
 * così il rientro con un progetto diverso lascia intatte le annotazioni condivise prima. Le
 * righe degli altri formano la mappa remota. */
export function reconcileOnJoin(
  local: Annotation[],
  rows: AnnotationRow[],
  myUserId: string,
): { synced: SyncedState; others: Record<string, RemoteAnnotation> } {
  const localByServerId = new Map(local.filter(isShareable).map((a) => [serverIdOf(myUserId, a.id), a]))
  const synced: SyncedState = {}
  let others: Record<string, RemoteAnnotation> = {}
  for (const r of rows) {
    if (r.author === myUserId) {
      const mine = localByServerId.get(r.id)
      if (mine && !r.deleted_at && sameContent(r, toRow(mine, r.class_id, myUserId))) synced[mine.id] = mine.updatedAt
    } else {
      others = applyRemoteRow(others, r, myUserId)
    }
  }
  return { synced, others }
}

// Otto colori ben distinti sul fondo scuro dell'Atelier.
const PALETTE = ['#f97316', '#22d3ee', '#a3e635', '#f472b6', '#facc15', '#818cf8', '#34d399', '#fb7185']

/** Colore stabile per partecipante, dall'ordine d'ingresso. */
export function colorForMember(userId: string, orderedMemberIds: string[]): string {
  const idx = orderedMemberIds.indexOf(userId)
  if (idx >= 0) return PALETTE[idx % PALETTE.length]
  let h = 0
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export interface TermCount {
  taxonomy: TaxonomyId
  termId: string
  termLabel: string
  count: number
  /** Quanti partecipanti diversi hanno usato il termine. */
  people: number
}

/** Termini usati nella classe, dal più frequente, contando una volta per
 * partecipante il numero di persone. */
export function summarizeTerms(
  items: Array<{ author: string; taxonomy: TaxonomyId; termId: string; termLabel: string }>,
): TermCount[] {
  const map = new Map<string, { t: TermCount; authors: Set<string> }>()
  for (const it of items) {
    const key = `${it.taxonomy}|${it.termId}`
    const cur = map.get(key) ?? {
      t: { taxonomy: it.taxonomy, termId: it.termId, termLabel: it.termLabel, count: 0, people: 0 },
      authors: new Set<string>(),
    }
    cur.t.count += 1
    cur.authors.add(it.author)
    cur.t.people = cur.authors.size
    map.set(key, cur)
  }
  return [...map.values()]
    .map((v) => v.t)
    .sort((a, b) => b.people - a.people || b.count - a.count || a.termLabel.localeCompare(b.termLabel))
}

const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/

/** Normalizza il codice digitato dallo studente (maiuscole, senza spazi). */
export function normalizeCode(input: string): string | null {
  const c = input.replace(/\s+/g, '').toUpperCase()
  return CODE_RE.test(c) ? c : null
}

/** Soprannome ripulito, da 1 a 24 caratteri con gli spazi compressi. */
export function normalizeNickname(input: string): string | null {
  const n = input.replace(/\s+/g, ' ').trim()
  if (!n) return null
  return n.slice(0, 24)
}
