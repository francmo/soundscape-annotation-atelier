// Accesso a Supabase per la classe d'ascolto condivisa. supabase-js si carica con un
// import dinamico quando si crea una classe o si entra, così la libreria resta fuori dal
// bundle iniziale.
// URL e chiave pubblicabile vengono dall'ambiente di build e sono dati pubblici del
// progetto; la protezione dei dati sta nelle politiche RLS del database
// (supabase/migrations/0001_classe.sql). La chiave segreta non entra mai nel client.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Annotation } from '../types/annotation'
import { serverIdOf, toRow, type AnnotationRow } from './classeDiff'

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

/** Vero quando la build ha URL e chiave, le due condizioni perché la classe compaia. */
export function classeConfigured(): boolean {
  return Boolean(URL && KEY)
}

let clientPromise: Promise<SupabaseClient> | null = null

export function getClient(): Promise<SupabaseClient> {
  if (!classeConfigured()) return Promise.reject(new Error('Supabase non configurato'))
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js')
      .then(({ createClient }) =>
        createClient(URL as string, KEY as string, {
          auth: { persistSession: true, autoRefreshToken: true, storageKey: 'sa-atelier-classe-auth' },
        }),
      )
      .catch((err: unknown) => {
        // Un caricamento fallito (rete assente, aggiornamento dell'app) si può ritentare.
        clientPromise = null
        throw err
      })
  }
  return clientPromise
}

/** Sessione anonima, quella salvata nel browser se il server la riconosce ancora (la
 * pulizia quotidiana toglie gli utenti anonimi dopo 30 giorni), altrimenti una nuova. Un
 * errore temporaneo del servizio si riporta all'interfaccia e la sessione salvata resta,
 * così il docente conserva l'identità che amministra la classe. */
export async function ensureUser(client: SupabaseClient): Promise<string> {
  const { data: s, error: sessionError } = await client.auth.getSession()
  if (sessionError) throw sessionError
  if (s.session) {
    const { data: u, error } = await client.auth.getUser()
    if (!error && u.user) return u.user.id
    const revocata = error && (error.status === 401 || error.status === 403 || /not.?found|expired|invalid/i.test(error.message))
    if (!revocata) throw error ?? new Error('verifica della sessione non riuscita')
    const { error: outError } = await client.auth.signOut({ scope: 'local' })
    if (outError) throw outError
  }
  const { data: signed, error } = await client.auth.signInAnonymously()
  if (error || !signed.user) throw error ?? new Error('anonymous sign-in failed')
  return signed.user.id
}

export interface ClassInfo {
  id: string
  code: string
  title: string
  audioSha256: string
  owner: string
  closedAt: string | null
}

export interface Member {
  userId: string
  nickname: string
  joinedAt: string
}

export async function createClass(
  client: SupabaseClient,
  title: string,
  audioSha256: string,
  nickname: string,
): Promise<{ id: string; code: string }> {
  const { data, error } = await client.rpc('create_class', {
    p_title: title,
    p_audio_sha256: audioSha256,
    p_nickname: nickname,
  })
  if (error) throw error
  const r = (data as Array<{ class_id: string; code: string }>)[0]
  return { id: r.class_id, code: r.code }
}

export async function joinClass(
  client: SupabaseClient,
  code: string,
  nickname: string,
  audioSha256: string,
): Promise<{ id: string; title: string; audioSha256: string }> {
  const { data, error } = await client.rpc('join_class', {
    p_code: code,
    p_nickname: nickname,
    p_audio_sha256: audioSha256,
  })
  if (error) throw error
  const r = (data as Array<{ class_id: string; title: string; audio_sha256: string }>)[0]
  return { id: r.class_id, title: r.title, audioSha256: r.audio_sha256 }
}

export async function closeClass(client: SupabaseClient, classId: string): Promise<void> {
  const { error } = await client.rpc('close_class', { p_class_id: classId })
  if (error) throw error
}

/** Uscita dalla classe; vale come riuscita solo se il server ha tolto l'iscrizione. */
export async function leaveClass(client: SupabaseClient, classId: string, userId: string): Promise<void> {
  const { error, count } = await client
    .from('members')
    .delete({ count: 'exact' })
    .eq('class_id', classId)
    .eq('user_id', userId)
  if (error) throw error
  if (count !== 1) throw new Error('membership not removed')
}

/** Righe per pagina nella lettura delle annotazioni. */
const PAGINA = 1000

/** Tutte le annotazioni della classe, a pagine ordinate per id. Il conteggio della prima
 * pagina dice quando fermarsi, così la lettura regge anche un massimo di righe dell'API più
 * basso della pagina; senza conteggio si va avanti fino alla pagina vuota. */
async function leggiAnnotazioni(client: SupabaseClient, classId: string): Promise<AnnotationRow[]> {
  const righe: AnnotationRow[] = []
  let totale: number | null = null
  let ultimo: string | null = null
  for (;;) {
    let q = client
      .from('annotations')
      .select('*', ultimo === null ? { count: 'exact' } : {})
      .eq('class_id', classId)
    if (ultimo !== null) q = q.gt('id', ultimo)
    const { data, error, count } = await q.order('id').limit(PAGINA)
    if (error) throw error
    if (ultimo === null) totale = count ?? null
    const pagina = (data ?? []) as AnnotationRow[]
    righe.push(...pagina)
    if (pagina.length === 0 || (totale !== null && righe.length >= totale)) return righe
    ultimo = pagina[pagina.length - 1].id
  }
}

/** Stato della classe, cioè dati, partecipanti e annotazioni, comprese le rimosse, che
 * diventano segnaposto con la loro versione. */
export async function fetchClassState(
  client: SupabaseClient,
  classId: string,
): Promise<{ info: ClassInfo; members: Member[]; rows: AnnotationRow[] }> {
  const [k, m, rows] = await Promise.all([
    client.from('classes').select('id, code, title, audio_sha256, owner, closed_at').eq('id', classId).single(),
    client.from('members').select('user_id, nickname, joined_at').eq('class_id', classId).order('joined_at'),
    leggiAnnotazioni(client, classId),
  ])
  if (k.error) throw k.error
  if (m.error) throw m.error
  return {
    info: {
      id: k.data.id,
      code: k.data.code,
      title: k.data.title,
      audioSha256: k.data.audio_sha256,
      owner: k.data.owner,
      closedAt: k.data.closed_at,
    },
    members: (m.data ?? []).map((x) => ({ userId: x.user_id, nickname: x.nickname, joinedAt: x.joined_at })),
    rows,
  }
}

/** Invia annotazioni nuove o cambiate, con upsert sulla coppia classe e id derivato da
 * autore e id locale (serverIdOf), così ogni autore scrive solo sulle proprie righe. */
export async function pushAnnotations(
  client: SupabaseClient,
  classId: string,
  userId: string,
  items: Annotation[],
): Promise<void> {
  if (items.length === 0) return
  const rows = items.map((a) => ({ ...toRow(a, classId, userId), updated_at: a.updatedAt, deleted_at: null }))
  const { error } = await client.from('annotations').upsert(rows, { onConflict: 'class_id,id' })
  if (error) throw error
}

/** Segna come cancellate le annotazioni tolte in locale (cancellazione logica), a partire
 * dagli id locali. La nota si svuota subito; termine e tempi restano come segnaposto per
 * Realtime fino alla pulizia. */
export async function markDeleted(
  client: SupabaseClient,
  classId: string,
  userId: string,
  localIds: string[],
): Promise<void> {
  if (localIds.length === 0) return
  const { error } = await client
    .from('annotations')
    .update({ deleted_at: new Date().toISOString(), note: '' })
    .eq('class_id', classId)
    .eq('author', userId)
    .in(
      'id',
      localIds.map((id) => serverIdOf(userId, id)),
    )
  if (error) throw error
}

export interface ClassHandlers {
  onAnnotation: (row: AnnotationRow) => void
  onMember: (m: Member, removed: boolean) => void
  onClassClosed: () => void
  onStatus?: (status: string) => void
}

/** Canale Realtime della classe, con annotazioni, partecipanti e chiusura. Supabase
 * controlla ogni INSERT e UPDATE con le politiche RLS di chi ascolta. Sulle annotazioni si
 * ascoltano solo INSERT e UPDATE, perché Realtime consegna i DELETE senza controllo RLS; le
 * cancellazioni viaggiano come UPDATE di deleted_at e la chiusura come UPDATE di closed_at.
 * L'uscita di un partecipante arriva come DELETE su members con la sola chiave primaria, che
 * contiene classe e utente. Con postgres_changes_options.wait la conferma SUBSCRIBED arriva
 * solo quando il server ha attivato gli eventi del database, così fra la conferma e la prima
 * lettura dello stato nessun evento va perso. */
export function subscribeClass(client: SupabaseClient, classId: string, h: ClassHandlers): RealtimeChannel {
  return client
    .channel(`classe-${classId}`, { config: { postgres_changes_options: { wait: true } } })
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'annotations', filter: `class_id=eq.${classId}` },
      (payload) => h.onAnnotation(payload.new as AnnotationRow),
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'annotations', filter: `class_id=eq.${classId}` },
      (payload) => h.onAnnotation(payload.new as AnnotationRow),
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'members', filter: `class_id=eq.${classId}` },
      (payload) => {
        const r = payload.new as { user_id: string; nickname: string; joined_at: string }
        h.onMember({ userId: r.user_id, nickname: r.nickname, joinedAt: r.joined_at }, false)
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'members', filter: `class_id=eq.${classId}` },
      (payload) => {
        const r = payload.new as { user_id: string; nickname: string; joined_at: string }
        h.onMember({ userId: r.user_id, nickname: r.nickname, joinedAt: r.joined_at }, false)
      },
    )
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'members', filter: `class_id=eq.${classId}` },
      (payload) => {
        const r = payload.old as { user_id?: string }
        if (r.user_id) h.onMember({ userId: r.user_id, nickname: '', joinedAt: '' }, true)
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'classes', filter: `id=eq.${classId}` },
      (payload) => {
        if ((payload.new as { closed_at: string | null }).closed_at) h.onClassClosed()
      },
    )
    .subscribe((status) => h.onStatus?.(status))
}
