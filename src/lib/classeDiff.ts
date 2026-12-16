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

/** Vero quando l'annotazione diventa una riga valida della tabella, cioè con id, tempi finiti,
 * tassonomia e termine presenti, testi come stringhe e versione locale leggibile. Le altre
 * restano nel solo progetto locale (un progetto importato porta i dati com'erano). */
export function isShareable(a: Annotation): boolean {
  return (
    typeof a === 'object' &&
    a !== null &&
    typeof a.id === 'string' &&
    a.id.length >= 1 &&
    Number.isFinite(a.startSec) &&
    Number.isFinite(a.endSec) &&
    typeof a.taxonomy === 'string' &&
    testoPerTabella(a.taxonomy, 32).trim().length >= 1 &&
    typeof a.termId === 'string' &&
    testoPerTabella(a.termId, 120).trim().length >= 1 &&
    (a.termLabel == null || typeof a.termLabel === 'string') &&
    (a.note == null || typeof a.note === 'string') &&
    typeof a.updatedAt === 'string' &&
    Number.isFinite(Date.parse(a.updatedAt))
  )
}

/** Testo per una colonna di Postgres, senza il carattere nullo (che il tipo text rifiuta) e
 * accorciato per caratteri interi, così una coppia surrogata resta intera. */
export function testoPerTabella(t: string, massimo: number): string {
  // Le metà di coppie surrogate rimaste sole diventano il carattere di sostituzione.
  const benFormato = (t as { toWellFormed?: () => string }).toWellFormed?.() ?? t
  const pulito = benFormato.split('\u0000').join('')
  const caratteri = Array.from(pulito)
  return caratteri.length > massimo ? caratteri.slice(0, massimo).join('') : pulito
}

/** Termine ed etichetta come arrivano alla tabella, gli stessi per invio, confronto e riepilogo. */
export function termineCondiviso(a: Pick<Annotation, 'termId' | 'termLabel'>): { termId: string; termLabel: string } {
  const termId = testoPerTabella(a.termId, 120)
  const etichetta = typeof a.termLabel === 'string' ? testoPerTabella(a.termLabel, 160) : ''
  // L'etichetta vuota dopo la pulizia prende il termine, come vuole il vincolo della tabella.
  return { termId, termLabel: etichetta.trim() ? etichetta : termId }
}

/** Annotazioni che entrano nella classe, una per id (l'ultima), le stesse per invio, riepilogo
 * e pannello d'ingresso. */
export function condivisibili(local: Annotation[]): Annotation[] {
  return [...new Map(local.filter(isShareable).map((a) => [a.id, a])).values()]
}

/** Istante di un timestamp ISO in microsecondi, con le cifre oltre il millisecondo che
 * Postgres scrive in updated_at. */
export function versioneDi(ts: string): number {
  const m = /^(.*T\d\d:\d\d:\d\d)(?:\.(\d+))?(.*)$/.exec(ts)
  if (!m) return Date.parse(ts) * 1000
  return Date.parse(m[1] + m[3]) * 1000 + Number((m[2] ?? '').padEnd(6, '0').slice(0, 6))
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

/** Stato inviato, con l'updatedAt dell'ultima versione mandata per ogni id locale. Il valore
 * vuoto indica una riga forse presente sul server in una versione da confermare (invio in
 * corso o fallito, versione diversa trovata al rientro), così una rimozione locale parte comunque.
 * Gli oggetti nascono senza prototipo, perché gli id importati sono testi qualsiasi. */
export type SyncedState = Record<string, string>

const statoVuoto = (): SyncedState => Object.create(null) as SyncedState

export interface SyncPlan {
  /** Annotazioni nuove o cambiate da inviare. */
  upserts: Annotation[]
  /** Id inviati in passato e tolti in locale, da segnare come cancellati. */
  deletes: string[]
}

/** Piano d'invio sulle sole annotazioni condivisibili. Una già inviata che smette di
 * esserlo conta come tolta e si segna cancellata. */
export function planSync(local: Annotation[], synced: SyncedState): SyncPlan {
  // Un id ripetuto nel progetto vale una volta sola, con l'ultima annotazione.
  const scelte = condivisibili(local)
  const upserts = scelte.filter((a) => synced[a.id] !== a.updatedAt)
  const presenti = new Set(scelte.map((a) => a.id))
  const deletes = Object.keys(synced).filter((id) => !presenti.has(id))
  return { upserts, deletes }
}

/** Stato inviato dopo un piano andato a buon fine. */
export function applyPlan(synced: SyncedState, plan: SyncPlan): SyncedState {
  const next = Object.assign(statoVuoto(), synced)
  for (const a of plan.upserts) next[a.id] = a.updatedAt
  for (const id of plan.deletes) delete next[id]
  return next
}

/** Stato prima di un invio. Gli id nuovi diventano righe forse presenti sul server, così una
 * risposta persa dopo un inserimento riuscito lascia comunque partire la rimozione successiva. */
export function segnaInCorso(synced: SyncedState, upserts: Annotation[]): SyncedState {
  const next = Object.assign(statoVuoto(), synced)
  for (const a of upserts) if (!(a.id in next)) next[a.id] = ''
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
  const { termId, termLabel } = termineCondiviso(a)
  return {
    id: serverIdOf(userId, a.id),
    class_id: classId,
    start_sec: start,
    end_sec: Math.max(start, a.endSec),
    taxonomy: testoPerTabella(a.taxonomy, 32),
    term_id: termId,
    term_label: termLabel,
    note: testoPerTabella(typeof a.note === 'string' ? a.note : '', 1000),
    color: typeof a.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.color) ? a.color : '#94a3b8',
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
  if (presente && versioneDi(presente.updatedAt) > versioneDi(row.updated_at)) return current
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

/** Registro salvato nel browser per classe, utente e progetto. `versioni` dà, per id locale, la
 * versione (updatedAt) dell'ultima scrittura confermata dal server; `rimosse` l'istante
 * dell'ultima cancellazione confermata; `rimozioniLocali` l'istante in cui un'annotazione già
 * condivisa è sparita dal progetto, scritto subito, prima della conferma. Gli istanti vengono
 * tutti dall'orologio di questo dispositivo. */
export interface RegistroInviati {
  progetto: string | null
  versioni: Record<string, string>
  rimosse: Record<string, string>
  rimozioniLocali: Record<string, string>
  salvatoIl: string
}

export function registroVuoto(progetto: string | null = null): RegistroInviati {
  return { progetto, versioni: statoVuoto(), rimosse: statoVuoto(), rimozioniLocali: statoVuoto(), salvatoIl: new Date(0).toISOString() }
}

const versioneValida = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v))

/** Registro letto dal browser con le sole voci valide; una forma diversa vale registro vuoto. */
export function leggiRegistro(grezzo: unknown): RegistroInviati {
  const r = registroVuoto()
  if (!grezzo || typeof grezzo !== 'object' || Array.isArray(grezzo)) return r
  const g = grezzo as Record<string, unknown>
  if (typeof g.progetto === 'string') r.progetto = g.progetto
  for (const [campo, dest] of [['versioni', r.versioni], ['rimosse', r.rimosse], ['rimozioniLocali', r.rimozioniLocali]] as const) {
    const sorgente = g[campo]
    if (!sorgente || typeof sorgente !== 'object' || Array.isArray(sorgente)) continue
    for (const [id, v] of Object.entries(sorgente as Record<string, unknown>)) if (versioneValida(v)) dest[id] = v
  }
  if (versioneValida(g.salvatoIl)) r.salvatoIl = g.salvatoIl
  return r
}

/** Registro dopo scritture confermate dal server. */
export function registraInvii(r: RegistroInviati, inviate: Annotation[], adesso: string): RegistroInviati {
  const versioni = Object.assign(statoVuoto(), r.versioni)
  const rimosse = Object.assign(statoVuoto(), r.rimosse)
  for (const a of inviate) {
    versioni[a.id] = a.updatedAt
    delete rimosse[a.id]
  }
  return { ...r, versioni, rimosse, salvatoIl: adesso }
}

/** Registro dopo cancellazioni confermate dal server. */
export function registraRimozioni(r: RegistroInviati, ids: string[], adesso: string): RegistroInviati {
  const versioni = Object.assign(statoVuoto(), r.versioni)
  const rimosse = Object.assign(statoVuoto(), r.rimosse)
  const rimozioniLocali = Object.assign(statoVuoto(), r.rimozioniLocali)
  for (const id of ids) {
    delete versioni[id]
    delete rimozioniLocali[id]
    rimosse[id] = adesso
  }
  return { ...r, versioni, rimosse, rimozioniLocali, salvatoIl: adesso }
}

/** Registro con le rimozioni locali da cancellare sul server, scritte prima dell'invio, così
 * una ricarica prima della conferma non le perde. Restituisce lo stesso registro senza novità. */
export function segnaRimozioniLocali(r: RegistroInviati, ids: string[], adesso: string): RegistroInviati {
  const nuove = ids.filter((id) => !(id in r.rimozioniLocali))
  if (nuove.length === 0) return r
  const rimozioniLocali = Object.assign(statoVuoto(), r.rimozioniLocali)
  for (const id of nuove) rimozioniLocali[id] = adesso
  return { ...r, rimozioniLocali, salvatoIl: adesso }
}

/** Stato inviato dopo il ritorno a una copia del progetto (per esempio importata con lo stesso
 * id): una copia locale più vecchia di una cancellazione o di una versione confermata resta
 * ferma, così non sostituisce sul server ciò che questo dispositivo ha già inviato. */
export function applicaRegistro(local: Annotation[], synced: SyncedState, r: RegistroInviati): SyncedState {
  const next = Object.assign(statoVuoto(), synced)
  for (const a of condivisibili(local)) {
    const rimossa = r.rimosse[a.id]
    const confermata = r.versioni[a.id]
    if (rimossa && versioneDi(a.updatedAt) <= versioneDi(rimossa)) next[a.id] = a.updatedAt
    else if (confermata && versioneDi(a.updatedAt) <= versioneDi(confermata) && next[a.id] !== a.updatedAt) {
      // Versione locale uguale o più vecchia della confermata, da tenere ferma ma ancora
      // presente sul server, così una sua rimozione successiva parte.
      next[a.id] = a.updatedAt
    }
  }
  return next
}

/** Stato di partenza quando si entra in una classe, dalle righe lette sul server e dal registro
 * di questo dispositivo per il progetto aperto. Una propria riga si riconosce dall'id derivato.
 * - Con l'annotazione locale e la riga attiva decide la versione confermata, se c'è (una copia
 *   locale più recente si invia, una uguale o più vecchia lascia la versione del server),
 *   altrimenti il contenuto. Una riga da inviare entra nello stato col valore vuoto.
 * - Con l'annotazione locale e una cancellazione confermata dopo l'ultima modifica locale, la
 *   copia locale resta fuori dalla classe finché non cambia, anche quando la pulizia del server
 *   ha già tolto il segnaposto; senza cancellazione confermata la riga si ripropone.
 * - Senza annotazione locale, una riga con una rimozione locale registrata da questo progetto si
 *   cancella, anche se tolta senza rete prima della ricarica; ogni altra riga resta nella classe,
 *   così il rientro con un altro progetto, o con una copia salvata prima dell'ultimo invio,
 *   lascia intatte le condivisioni.
 * Le righe degli altri formano la mappa remota. */
export function reconcileOnJoin(
  local: Annotation[],
  rows: AnnotationRow[],
  myUserId: string,
  registro: RegistroInviati = registroVuoto(),
  progettoCorrente: string | null = null,
): { synced: SyncedState; others: Record<string, RemoteAnnotation> } {
  const scelte = condivisibili(local)
  const localByServerId = new Map(scelte.map((a) => [serverIdOf(myUserId, a.id), a]))
  const stessoProgetto = registro.progetto !== null && registro.progetto === progettoCorrente
  const rimozioniByServerId = new Map(
    stessoProgetto ? Object.keys(registro.rimozioniLocali).map((id) => [serverIdOf(myUserId, id), id] as const) : [],
  )
  const synced = statoVuoto()
  const conRiga = new Set<string>()
  let others: Record<string, RemoteAnnotation> = {}
  for (const r of rows) {
    if (r.author !== myUserId) {
      others = applyRemoteRow(others, r, myUserId)
      continue
    }
    const mine = localByServerId.get(r.id)
    if (!mine) {
      const idLocale = rimozioniByServerId.get(r.id)
      if (idLocale !== undefined && !r.deleted_at) synced[idLocale] = ''
      continue
    }
    conRiga.add(mine.id)
    if (r.deleted_at) {
      const rimossa = registro.rimosse[mine.id]
      if (rimossa && versioneDi(mine.updatedAt) <= versioneDi(rimossa)) synced[mine.id] = mine.updatedAt
      continue
    }
    const confermata = registro.versioni[mine.id]
    if (confermata) synced[mine.id] = versioneDi(mine.updatedAt) > versioneDi(confermata) ? '' : mine.updatedAt
    else synced[mine.id] = sameContent(r, toRow(mine, r.class_id, myUserId)) ? mine.updatedAt : ''
  }
  // Annotazioni locali senza riga sul server, con una cancellazione confermata più recente.
  for (const a of scelte) {
    if (conRiga.has(a.id)) continue
    const rimossa = registro.rimosse[a.id]
    if (rimossa && versioneDi(a.updatedAt) <= versioneDi(rimossa)) synced[a.id] = a.updatedAt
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
