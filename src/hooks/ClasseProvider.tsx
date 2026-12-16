// Provider della classe d'ascolto condivisa. Osserva le annotazioni del progetto
// (useProject) e le manda a Supabase; riceve via Realtime quelle degli altri
// partecipanti. Le azioni del progetto restano nel ProjectProvider.
//
// Ogni sessione di classe ha un numero di generazione. Reset, uscita, chiusura e nuovo
// ingresso lo fanno avanzare, e risposte, eventi e invii di una generazione superata si
// scartano, così una sessione vecchia lascia intatta quella nuova.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { useProject } from './useProject'
import { ClasseContext, type ClasseContextValue, type ClasseErrorKey, type ClasseStatus } from './useClasse'
import {
  classeConfigured,
  closeClass,
  createClass,
  ensureUser,
  fetchClassState,
  getClient,
  joinClass,
  leaveClass,
  markDeleted,
  pushAnnotations,
  subscribeClass,
  type ClassHandlers,
  type ClassInfo,
  type Member,
} from '../lib/classe'
import {
  applyPlan,
  applicaRegistro,
  applyRemoteRow,
  colorForMember,
  condivisibili,
  leggiRegistro,
  registraInvii,
  registraRimozioni,
  registroVuoto,
  segnaRimozioniLocali,
  normalizeCode,
  normalizeNickname,
  planSync,
  reconcileOnJoin,
  segnaInCorso,
  summarizeTerms,
  termineCondiviso,
  type AnnotationRow,
  type RegistroInviati,
  type RemoteAnnotation,
  type SyncedState,
} from '../lib/classeDiff'

/** Attesa massima della conferma del canale Realtime all'ingresso. Il canale aspetta che il
 * server attivi gli eventi del database (fino a 15 secondi, più il margine della libreria),
 * quindi l'attesa qui resta più lunga di quella della libreria. */
const ATTESA_CANALE_MS = 30000
/** Pausa prima di ritentare un invio fallito, che raddoppia a ogni fallimento fino al massimo. */
const RIPROVA_INVIO_MS = 4000
const RIPROVA_INVIO_MAX_MS = 60000
/** Attesa prima di ripetere un riallineamento fallito, che raddoppia fino al massimo. */
const RIPROVA_RIALLINEA_MS = 2000
const RIPROVA_RIALLINEA_MAX_MS = 30000

function errorKeyOf(err: unknown): ClasseErrorKey {
  const msg = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)
  if (/not found or closed/i.test(msg)) return 'notFound'
  if (/does not match/i.test(msg)) return 'audioMismatch'
  if (/realtime/i.test(msg)) return 'realtime'
  if (/anonymous|signups? not allowed|not authenticated/i.test(msg)) return 'auth'
  return 'generic'
}

/** Codice d'errore di PostgREST o di Postgres, vuoto se manca. */
function codiceDi(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code ?? '') : ''
}

/** Errori che un nuovo tentativo lascia uguali, cioè classe chiusa o tolta (P0002, PGRST116 di
 * una lettura che non trova la classe) e permesso negato dalle regole (42501, iscrizione tolta). */
function erroreDefinitivo(err: unknown): ClasseErrorKey | null {
  const codice = codiceDi(err)
  if (codice === 'P0002' || errorKeyOf(err) === 'notFound') return 'notFound'
  if (codice === '42501' || codice === 'PGRST116') return 'accessLost'
  return null
}

/** Registro di questo dispositivo per classe, utente e progetto (vedi RegistroInviati), nel
 * localStorage. Un archivio che non risponde vale registro vuoto e il rientro decide col contenuto. */
const PREFISSO_REGISTRO = 'sa-atelier-classe-inviati:'
const chiaveRegistro = (classId: string, userId: string, progetto: string | null) =>
  `${PREFISSO_REGISTRO}${classId}:${userId}:${progetto ?? ''}`
function caricaRegistro(classId: string, userId: string, progetto: string | null): RegistroInviati {
  try {
    const r = leggiRegistro(JSON.parse(localStorage.getItem(chiaveRegistro(classId, userId, progetto)) ?? 'null'))
    return r.progetto === progetto ? r : registroVuoto(progetto)
  } catch {
    return registroVuoto(progetto)
  }
}
function scriviRegistro(classId: string, userId: string, r: RegistroInviati) {
  try {
    localStorage.setItem(chiaveRegistro(classId, userId, r.progetto), JSON.stringify(r))
  } catch {
    // archivio pieno o negato, il rientro deciderà col contenuto
  }
}
/** Toglie i registri di una classe per l'utente, di tutti i progetti. */
function dimenticaRegistro(classId: string, userId: string) {
  try {
    const prefisso = `${PREFISSO_REGISTRO}${classId}:${userId}:`
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefisso)) localStorage.removeItem(k)
    }
  } catch {
    // archivio negato
  }
}
/** Registri fermi da più di 31 giorni, quando la pulizia del server ha già tolto la classe. Una
 * voce illeggibile si toglie e le altre si controllano comunque. */
function pulisciRegistri(adesso: number) {
  let chiavi: string[]
  try {
    chiavi = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((k) => k.startsWith(PREFISSO_REGISTRO))
  } catch {
    return
  }
  for (const k of chiavi) {
    try {
      const r = leggiRegistro(JSON.parse(localStorage.getItem(k) ?? 'null'))
      if (adesso - Date.parse(r.salvatoIl) > 31 * 86_400_000) localStorage.removeItem(k)
    } catch {
      try {
        localStorage.removeItem(k)
      } catch {
        // archivio negato
      }
    }
  }
}

/** Attesa che finisce prima se il segnale annulla il lavoro. */
const pausa = (ms: number, segnale: AbortSignal) =>
  new Promise<void>((resolve) => {
    const fine = () => {
      window.clearTimeout(t)
      segnale.removeEventListener('abort', fine)
      resolve()
    }
    const t = window.setTimeout(fine, ms)
    segnale.addEventListener('abort', fine, { once: true })
  })

type EventoMembro = { m: Member; removed: boolean }

const conMembro = (cur: Member[], m: Member) =>
  [...cur.filter((x) => x.userId !== m.userId), m].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
const senzaMembro = (cur: Member[], userId: string) => cur.filter((x) => x.userId !== userId)

export function ClasseProvider({ children }: { children: ReactNode }) {
  const { project, audioUrl } = useProject()
  const available = classeConfigured()
  const [status, setStatus] = useState<ClasseStatus>('idle')
  const [role, setRole] = useState<'teacher' | 'student' | null>(null)
  const [info, setInfo] = useState<ClassInfo | null>(null)
  const [me, setMe] = useState<{ userId: string; nickname: string } | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [remoteMap, setRemoteMap] = useState<Record<string, RemoteAnnotation>>({})
  const [error, setError] = useState<ClasseErrorKey | null>(null)
  /** Progetto locale con cui si è entrati nella classe. */
  const [classProjectId, setClassProjectId] = useState<string | null>(null)
  /** Il canale Realtime è caduto dopo l'ingresso e aspetta di ricollegarsi. */
  const [offline, setOffline] = useState(false)
  /** Motivo di una chiusura per errore definitivo, che resta finché non si torna allo stato iniziale. */
  const [terminale, setTerminale] = useState<ClasseErrorKey | null>(null)
  /** Partecipanti visti in questa sessione di classe, compresi quelli usciti, così colori e
   * soprannomi delle loro annotazioni restano quelli di prima. */
  const [visti, setVisti] = useState<Record<string, Member>>({})

  const clientRef = useRef<SupabaseClient | null>(null)
  /** Falso dopo lo smontaggio; create e join si fermano alla prima attesa che finisce dopo. */
  const montatoRef = useRef(true)
  const channelRef = useRef<RealtimeChannel | null>(null)
  /** Il canale della sessione in corso è confermato (SUBSCRIBED) in questo momento. */
  const canaleSuRef = useRef(false)
  /** Numero dell'ultimo riallineamento avviato; uno più vecchio si ferma al controllo seguente. */
  const riallineaSeqRef = useRef(0)
  const genRef = useRef(0)
  const syncedRef = useRef<SyncedState>({})
  /** Generazione dell'invio in corso, 0 se nessuno. */
  const syncingRef = useRef(0)
  /** Generazione che ha chiesto un altro giro d'invio, 0 se nessuna. */
  const pendingRef = useRef(0)
  /** Unico ritentativo d'invio in programma, con l'attesa del prossimo. */
  const retryTimerRef = useRef<number | null>(null)
  const retryDelayRef = useRef(RIPROVA_INVIO_MS)
  const annotationsRef = useRef(project?.annotations ?? [])
  const shareableRef = useRef(false)
  /** Progetto aperto adesso e audio caricato, letti da create e join dopo ogni attesa. */
  const progettoApertoRef = useRef<string | null>(null)
  const audioProntoRef = useRef(false)
  const audioShaRef = useRef<string | null>(null)
  /** Timer del breve ritardo che raggruppa gli invii. */
  const invioTimerRef = useRef<number | null>(null)
  /** Rimozione del canale precedente, che un nuovo ingresso aspetta prima di riaprire lo stesso argomento. */
  const rimozioneRef = useRef<Promise<unknown> | null>(null)
  /** Registro di questo dispositivo per la classe in corso, aggiornato dagli esiti del server. */
  const registroRef = useRef<RegistroInviati>(registroVuoto())
  /** Annullamento della prima lettura dell'ingresso in corso. */
  const ingressoAbortRef = useRef<AbortController | null>(null)
  /** Annullamento del riallineamento in corso. */
  const riallineaAbortRef = useRef<AbortController | null>(null)
  /** Eventi arrivati durante la lettura del riallineamento in corso, riapplicati sopra la lettura. */
  const codaRiallineaRef = useRef<{ seq: number; annotazioni: AnnotationRow[]; membri: EventoMembro[] } | null>(null)

  const audioSha = project?.audio.sha256 ?? null
  const projectId = project?.id ?? null
  const sameAudio = Boolean(info && audioSha && info.audioSha256 === audioSha)
  // Un altro progetto aperto durante la classe ferma la condivisione (invii, regioni degli
  // altri e riepilogo), che riprende col ritorno al progetto della classe.
  const projectChanged = status === 'active' && classProjectId !== null && projectId !== classProjectId
  // L'audio deve essere caricato, perché un progetto appena importato porta un'impronta
  // dichiarata e non ancora ricalcolata sul file.
  const shareable = status === 'active' && sameAudio && !projectChanged && Boolean(audioUrl)

  // Invii e ritentativi leggono questi due riferimenti quando partono. Dopo l'ingresso le
  // annotazioni da inviare vengono solo dal progetto della classe; prima seguono il progetto
  // aperto, che è quello con cui si entra.
  useEffect(() => {
    shareableRef.current = shareable
    progettoApertoRef.current = projectId
    audioProntoRef.current = Boolean(audioUrl)
    audioShaRef.current = audioSha
    if (classProjectId === null || projectId === classProjectId) annotationsRef.current = project?.annotations ?? []
  }, [shareable, project?.annotations, projectId, classProjectId, audioUrl, audioSha])

  const cancellaRitentativo = useCallback(() => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
  }, [])

  const stopChannel = useCallback(() => {
    const ch = channelRef.current
    channelRef.current = null
    if (ch && clientRef.current) rimozioneRef.current = clientRef.current.removeChannel(ch).catch(() => undefined)
  }, [])

  const fermaRiallineamento = useCallback(() => {
    ingressoAbortRef.current?.abort()
    ingressoAbortRef.current = null
    riallineaAbortRef.current?.abort()
    riallineaAbortRef.current = null
    codaRiallineaRef.current = null
  }, [])

  const ricordaMembri = useCallback((lista: Member[]) => {
    setVisti((cur) => {
      let next = cur
      for (const m of lista) {
        const c = next[m.userId]
        if (c && c.nickname === m.nickname) continue
        if (next === cur) next = { ...cur }
        // Il primo ingresso visto fissa l'ordine e quindi il colore, anche dopo un'uscita e un
        // rientro; vale l'ultimo soprannome della lista.
        next[m.userId] = c ? { ...c, nickname: m.nickname } : m
      }
      return next
    })
  }, [])

  const reset = useCallback(
    (next: ClasseStatus) => {
      genRef.current += 1
      stopChannel()
      fermaRiallineamento()
      canaleSuRef.current = false
      shareableRef.current = false
      if (invioTimerRef.current !== null) window.clearTimeout(invioTimerRef.current)
      invioTimerRef.current = null
      cancellaRitentativo()
      retryDelayRef.current = RIPROVA_INVIO_MS
      syncedRef.current = {}
      pendingRef.current = 0
      setRemoteMap({})
      setOffline(false)
      setError(null)
      setTerminale(null)
      setStatus(next)
      if (next === 'idle') {
        setInfo(null)
        setRole(null)
        setMembers([])
        setVisti({})
        setClassProjectId(null)
      }
    },
    [stopChannel, cancellaRitentativo, fermaRiallineamento],
  )

  /** Stato terminale col suo motivo, visibile anche dopo la chiusura della finestra. */
  const chiudiConMotivo = useCallback(
    (motivo: ClasseErrorKey) => {
      reset('closed')
      setTerminale(motivo)
      setError(motivo)
    },
    [reset],
  )

  const runSyncRef = useRef<() => Promise<void>>(async () => {})

  /** Un solo ritentativo alla volta. Un fallimento con un ritentativo già in programma lascia
   * quello in programma, e l'attesa raddoppia fino a RIPROVA_INVIO_MAX_MS. */
  const pianificaRitentativo = useCallback((gen: number) => {
    if (retryTimerRef.current !== null) return
    const attesa = retryDelayRef.current
    retryDelayRef.current = Math.min(RIPROVA_INVIO_MAX_MS, attesa * 2)
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null
      if (genRef.current === gen) void runSyncRef.current()
    }, attesa)
  }, [])

  const runSync = useCallback(async () => {
    const client = clientRef.current
    const classe = info
    const userId = me?.userId
    const gen = genRef.current
    if (!client || !classe || !userId) return
    // Con un altro progetto aperto, o un audio diverso, l'invio aspetta il ritorno al progetto
    // della classe, che fa ripartire l'effetto d'invio qui sotto.
    if (!shareableRef.current) return
    if (syncingRef.current === gen) {
      pendingRef.current = gen
      return
    }
    syncingRef.current = gen
    try {
      // Un ciclo invece di una chiamata ricorsiva, così le modifiche arrivate durante
      // l'invio si mandano nel giro successivo. Lo stato inviato avanza dopo ogni passo
      // confermato, così un errore sul secondo passo lascia valido il primo.
      do {
        pendingRef.current = 0
        if (!shareableRef.current) break
        const plan = planSync(annotationsRef.current, syncedRef.current)
        if (plan.upserts.length) {
          // Prima dell'invio le righe nuove valgono forse presenti, così una risposta persa
          // dopo un inserimento riuscito lascia comunque partire la rimozione successiva.
          syncedRef.current = segnaInCorso(syncedRef.current, plan.upserts)
          await pushAnnotations(client, classe.id, userId, plan.upserts)
          if (genRef.current !== gen) return
          syncedRef.current = applyPlan(syncedRef.current, { upserts: plan.upserts, deletes: [] })
          registroRef.current = registraInvii(registroRef.current, plan.upserts, new Date().toISOString())
          scriviRegistro(classe.id, userId, registroRef.current)
        }
        // Dopo l'attesa la condivisione può essersi fermata (altro progetto, audio da caricare), e
        // il progetto può essere cambiato, quindi si cancellano solo gli id ancora assenti adesso.
        if (!shareableRef.current) break
        const presentiOra = new Set(condivisibili(annotationsRef.current).map((a) => a.id))
        const deletes = plan.deletes.filter((id) => !presentiOra.has(id))
        if (deletes.length) {
          await markDeleted(client, classe.id, userId, deletes)
          if (genRef.current !== gen) return
          syncedRef.current = applyPlan(syncedRef.current, { upserts: [], deletes })
          registroRef.current = registraRimozioni(registroRef.current, deletes, new Date().toISOString())
          scriviRegistro(classe.id, userId, registroRef.current)
        }
      } while (pendingRef.current === gen)
      if (genRef.current !== gen) return
      retryDelayRef.current = RIPROVA_INVIO_MS
      cancellaRitentativo()
      setError((cur) => (cur === 'sync' ? null : cur))
    } catch (err) {
      if (genRef.current !== gen) return
      console.error('[classe] sync failed', err)
      // Con la classe chiusa o l'iscrizione tolta un nuovo tentativo darebbe lo stesso esito,
      // quindi il ritentativo si ferma e resta l'avviso.
      const definitivo = erroreDefinitivo(err)
      if (definitivo) {
        // Stato terminale, con canale e attività fermi e le regioni degli altri tolte dalla vista;
        // «Nuova classe» riporta allo stato iniziale anche con l'iscrizione già tolta.
        chiudiConMotivo(definitivo)
        return
      }
      setError('sync')
      pianificaRitentativo(gen)
    } finally {
      if (syncingRef.current === gen) syncingRef.current = 0
    }
  }, [info, me, chiudiConMotivo, cancellaRitentativo, pianificaRitentativo])

  useEffect(() => {
    runSyncRef.current = runSync
  }, [runSync])

  // Le annotazioni già condivise e sparite dal progetto si scrivono subito nel registro, prima
  // dell'invio, così una ricarica prima della conferma non perde la cancellazione.
  useEffect(() => {
    if (!shareable || !info || !me) return
    const presenti = new Set(condivisibili(project?.annotations ?? []).map((a) => a.id))
    const assenti = Object.keys(syncedRef.current).filter((id) => !presenti.has(id))
    const prima = registroRef.current
    registroRef.current = segnaRimozioniLocali(prima, assenti, new Date().toISOString())
    if (registroRef.current !== prima) scriviRegistro(info.id, me.userId, registroRef.current)
  }, [shareable, project?.annotations, info, me])

  // Alla ripresa della condivisione (ritorno al progetto, audio ricaricato dopo un'importazione)
  // valgono le regole del registro, così una copia più vecchia resta ferma.
  const eraCondivisibileRef = useRef(false)
  useEffect(() => {
    if (shareable && !eraCondivisibileRef.current) {
      syncedRef.current = applicaRegistro(annotationsRef.current, syncedRef.current, registroRef.current)
    }
    eraCondivisibileRef.current = shareable
  }, [shareable])

  // Invio delle annotazioni proprie, con un breve ritardo per raggruppare i trascinamenti.
  useEffect(() => {
    if (!shareable) return
    const gen = genRef.current
    const t = window.setTimeout(() => {
      invioTimerRef.current = null
      if (genRef.current === gen) void runSync()
    }, 350)
    invioTimerRef.current = t
    return () => {
      window.clearTimeout(t)
      if (invioTimerRef.current === t) invioTimerRef.current = null
    }
  }, [shareable, project?.annotations, runSync])

  /** Rilettura dello stato dopo una nuova conferma del canale. Partecipanti e annotazioni
   * degli altri si ricostruiscono dalla lettura, così spariscono anche le righe tolte dalla
   * pulizia durante la caduta, e gli eventi arrivati durante la lettura si riapplicano sopra,
   * nell'ordine d'arrivo. Una lettura fallita si ripete con attesa crescente finché riesce,
   * finché un errore definitivo la ferma, finché cambia la generazione o finché una conferma
   * più recente del canale avvia un altro riallineamento, che annulla questo. */
  const riallinea = useCallback(
    async (client: SupabaseClient, classId: string, userId: string, gen: number) => {
      riallineaAbortRef.current?.abort()
      const controllo = new AbortController()
      riallineaAbortRef.current = controllo
      const seq = ++riallineaSeqRef.current
      const attuale = () => genRef.current === gen && riallineaSeqRef.current === seq && !controllo.signal.aborted
      let attesa = RIPROVA_RIALLINEA_MS
      for (;;) {
        const coda = { seq, annotazioni: [] as AnnotationRow[], membri: [] as EventoMembro[] }
        codaRiallineaRef.current = coda
        // Ogni tentativo ha il suo annullamento, così le letture sorelle di un tentativo fallito
        // si fermano prima del successivo.
        const tentativo = new AbortController()
        const inoltra = () => tentativo.abort()
        controllo.signal.addEventListener('abort', inoltra, { once: true })
        try {
          const state = await fetchClassState(client, classId, tentativo.signal)
          if (!attuale()) return
          codaRiallineaRef.current = null
          if (state.info.closedAt) {
            dimenticaRegistro(classId, userId)
            reset('closed')
            return
          }
          let roster = state.members
          for (const { m, removed } of coda.membri) roster = removed ? senzaMembro(roster, m.userId) : conMembro(roster, m)
          setMembers(roster)
          ricordaMembri([...state.members, ...coda.membri.filter((e) => !e.removed).map((e) => e.m)])
          let mappa: Record<string, RemoteAnnotation> = {}
          for (const r of state.rows) mappa = applyRemoteRow(mappa, r, userId)
          for (const r of coda.annotazioni) mappa = applyRemoteRow(mappa, r, userId)
          setRemoteMap(mappa)
          // L'avviso si spegne solo col canale confermato, che può essere ricaduto nel frattempo.
          if (canaleSuRef.current) setOffline(false)
          return
        } catch (err) {
          tentativo.abort()
          if (!attuale()) return
          codaRiallineaRef.current = null
          console.error('[classe] resync failed', err)
          const definitivo = erroreDefinitivo(err)
          if (definitivo) {
            chiudiConMotivo(definitivo)
            return
          }
        }
        controllo.signal.removeEventListener('abort', inoltra)
        await pausa(attesa, controllo.signal)
        if (!attuale()) return
        attesa = Math.min(RIPROVA_RIALLINEA_MAX_MS, attesa * 2)
      }
    },
    [reset, chiudiConMotivo, ricordaMembri],
  )

  /** Avvio della sessione di classe. Restituisce vero quando la classe è attiva, falso quando
   * la sessione è stata superata (reset, smontaggio) o la classe risulta chiusa. */
  const start = useCallback(
    async (
      client: SupabaseClient,
      classId: string,
      userId: string,
      nickname: string,
      projectId: string | null,
      audioShaIngresso: string,
    ): Promise<boolean> => {
      // Prima il canale, poi la lettura dello stato. Gli eventi che arrivano nel frattempo si
      // tengono da parte e si applicano sopra lo stato letto, con le versioni a decidere.
      genRef.current += 1
      const gen = genRef.current
      stopChannel()
      fermaRiallineamento()
      canaleSuRef.current = false
      // Un rientro nella stessa classe aspetta la chiusura del canale precedente, che con lo
      // stesso argomento realtime-js restituirebbe ancora aperto.
      await rimozioneRef.current
      if (genRef.current !== gen) return false
      const argomento = `realtime:classe-${classId}`
      for (const vecchio of client.getChannels().filter((c) => c.topic === argomento)) await client.removeChannel(vecchio)
      if (genRef.current !== gen) return false
      if (client.getChannels().some((c) => c.topic === argomento)) throw new Error('realtime channel still open')
      let pronto = false
      let proprietario = false
      let chiusaDurantePartenza = false
      // Conferma ricevuta, e caduta o nuova conferma durante la prima lettura dello stato.
      let confermatoUnaVolta = false
      let cadutoInAvvio = false
      let attesaRiapertura = RIPROVA_RIALLINEA_MS
      const annotazioniInAttesa: AnnotationRow[] = []
      const membriInAttesa: EventoMembro[] = []
      // Progetto e audio devono restare quelli con cui si entra, perché lettura e
      // riconciliazione lavorano sulle sue annotazioni.
      const controllaProgetto = () => {
        if (progettoApertoRef.current !== projectId || !audioProntoRef.current || audioShaRef.current !== audioShaIngresso)
          throw new Error('project changed during join')
      }
      let segnaIscritto: () => void = () => {}
      const iscritto = new Promise<boolean>((resolve) => {
        const scadenza = window.setTimeout(() => resolve(false), ATTESA_CANALE_MS)
        segnaIscritto = () => {
          window.clearTimeout(scadenza)
          resolve(true)
        }
      })
      const gestori: ClassHandlers = {
        onAnnotation: (row) => {
          if (genRef.current !== gen) return
          if (!pronto) {
            annotazioniInAttesa.push(row)
            return
          }
          codaRiallineaRef.current?.annotazioni.push(row)
          setRemoteMap((cur) => applyRemoteRow(cur, row, userId))
        },
        onMember: (m, removed) => {
          if (genRef.current !== gen) return
          if (!pronto) {
            membriInAttesa.push({ m, removed })
            return
          }
          // L'uscita della propria identità, per esempio da un'altra scheda, chiude la sessione;
          // il proprietario della classe conserva l'accesso.
          if (removed && m.userId === userId && !proprietario) {
            chiudiConMotivo('accessLost')
            return
          }
          codaRiallineaRef.current?.membri.push({ m, removed })
          if (removed) setMembers((cur) => senzaMembro(cur, m.userId))
          else {
            setMembers((cur) => conMembro(cur, m))
            ricordaMembri([m])
          }
        },
        onClassClosed: () => {
          if (genRef.current !== gen) return
          dimenticaRegistro(classId, userId)
          if (!pronto) chiusaDurantePartenza = true
          else reset('closed')
        },
        onStatus: (s) => {
          if (genRef.current !== gen) return
          if (s === 'SUBSCRIBED') {
            canaleSuRef.current = true
            attesaRiapertura = RIPROVA_RIALLINEA_MS
            if (pronto) void riallinea(client, classId, userId, gen)
            else if (confermatoUnaVolta) cadutoInAvvio = true
            else {
              confermatoUnaVolta = true
              segnaIscritto()
            }
            return
          }
          if (s !== 'CHANNEL_ERROR' && s !== 'TIMED_OUT' && s !== 'CLOSED') return
          canaleSuRef.current = false
          if (pronto) setOffline(true)
          else if (confermatoUnaVolta) cadutoInAvvio = true
          // Un canale chiuso esce dall'elenco del client e non si riapre da solo, quindi se ne
          // apre uno nuovo con attesa crescente; la sua conferma avvia il riallineamento.
          if (s === 'CLOSED' && confermatoUnaVolta) {
            const attesa = attesaRiapertura
            attesaRiapertura = Math.min(RIPROVA_RIALLINEA_MAX_MS, attesa * 2)
            window.setTimeout(() => {
              if (genRef.current !== gen) return
              channelRef.current = subscribeClass(client, classId, gestori)
            }, attesa)
          }
        },
      }
      channelRef.current = subscribeClass(client, classId, gestori)
      const confermato = await iscritto
      if (genRef.current !== gen) return false
      if (!confermato) {
        stopChannel()
        throw new Error('realtime channel not subscribed')
      }
      controllaProgetto()
      ingressoAbortRef.current?.abort()
      const lettura = new AbortController()
      ingressoAbortRef.current = lettura
      const state = await fetchClassState(client, classId, lettura.signal)
      if (genRef.current !== gen) return false
      controllaProgetto()
      if (state.info.closedAt || chiusaDurantePartenza) {
        dimenticaRegistro(classId, userId)
        reset('closed')
        return false
      }
      proprietario = state.info.owner === userId
      // Il registro è quello del progetto con cui si entra; un altro progetto ha il suo.
      const registro = caricaRegistro(classId, userId, projectId)
      const { synced, others } = reconcileOnJoin(annotationsRef.current, state.rows, userId, registro, projectId)
      registroRef.current = registro
      let altri = others
      for (const r of annotazioniInAttesa) altri = applyRemoteRow(altri, r, userId)
      let roster = state.members
      for (const { m, removed } of membriInAttesa) roster = removed ? senzaMembro(roster, m.userId) : conMembro(roster, m)
      if (!proprietario && !roster.some((m) => m.userId === userId)) {
        chiudiConMotivo('accessLost')
        return false
      }
      pronto = true
      syncedRef.current = synced
      setInfo(state.info)
      setMembers(roster)
      // Anche chi è entrato e uscito durante la lettura tiene il soprannome sulle sue annotazioni.
      ricordaMembri([...state.members, ...membriInAttesa.filter((e) => !e.removed).map((e) => e.m)])
      setRemoteMap(altri)
      setMe({ userId, nickname })
      // Il ruolo viene dalla proprietà della classe, così il docente che rientra col codice
      // ritrova il pulsante di chiusura.
      setRole(proprietario ? 'teacher' : 'student')
      setClassProjectId(projectId)
      // Con una caduta durante la prima lettura l'avviso resta acceso finché un riallineamento riesce.
      setOffline(!canaleSuRef.current || cadutoInAvvio)
      setStatus('active')
      // Un canale caduto durante la prima lettura può aver perso eventi. Se è di nuovo su si
      // rilegge subito, altrimenti rilegge la prossima conferma.
      if (cadutoInAvvio && canaleSuRef.current) void riallinea(client, classId, userId, gen)
      return true
    },
    [reset, chiudiConMotivo, riallinea, stopChannel, ricordaMembri, fermaRiallineamento],
  )

  const create = useCallback(
    async (title: string, nickname: string) => {
      setError(null)
      const nick = normalizeNickname(nickname)
      if (!nick) return setError('invalidNickname')
      // Serve l'audio caricato, con l'impronta calcolata sul file e non solo dichiarata da un progetto importato.
      if (!audioSha || !audioUrl) return setError('noAudioHash')
      setStatus('connecting')
      let creata: { client: SupabaseClient; id: string } | null = null
      try {
        const client = await getClient()
        if (!montatoRef.current) return
        clientRef.current = client
        const userId = await ensureUser(client)
        if (!montatoRef.current) return
        const { id } = await createClass(client, title.trim().slice(0, 120) || 'Classe', audioSha, nick)
        creata = { client, id }
        if (!montatoRef.current) throw new Error('provider unmounted')
        // La classe appena creata, se la sessione non si attiva, resta senza docente e col codice
        // mai mostrato, quindi si chiude.
        const attivata = await start(client, id, userId, nick, projectId, audioSha)
        if (!attivata) void closeClass(client, id).catch((e: unknown) => console.error('[classe] close after failed start', e))
      } catch (err) {
        if (!montatoRef.current) {
          if (creata) void closeClass(creata.client, creata.id).catch(() => undefined)
          return
        }
        console.error('[classe] create failed', err)
        reset('idle')
        setError(errorKeyOf(err))
        // La classe appena creata, rimasta senza docente collegato e col codice mai mostrato, si chiude.
        if (creata) void closeClass(creata.client, creata.id).catch((e: unknown) => console.error('[classe] close after failed start', e))
      }
    },
    [audioSha, audioUrl, projectId, reset, start],
  )

  const join = useCallback(
    async (code: string, nickname: string) => {
      setError(null)
      const c = normalizeCode(code)
      if (!c) return setError('invalidCode')
      const nick = normalizeNickname(nickname)
      if (!nick) return setError('invalidNickname')
      // Serve l'audio caricato, con l'impronta calcolata sul file e non solo dichiarata da un progetto importato.
      if (!audioSha || !audioUrl) return setError('noAudioHash')
      setStatus('connecting')
      try {
        const client = await getClient()
        if (!montatoRef.current) return
        clientRef.current = client
        const userId = await ensureUser(client)
        if (!montatoRef.current) return
        const { id } = await joinClass(client, c, nick, audioSha)
        if (!montatoRef.current) return
        await start(client, id, userId, nick, projectId, audioSha)
      } catch (err) {
        if (!montatoRef.current) return
        console.error('[classe] join failed', err)
        reset('idle')
        setError(errorKeyOf(err))
      }
    },
    [audioSha, audioUrl, projectId, reset, start],
  )

  const close = useCallback(async () => {
    const client = clientRef.current
    if (!client || !info) return
    const gen = genRef.current
    try {
      await closeClass(client, info.id)
      if (me) dimenticaRegistro(info.id, me.userId)
      // Una chiusura già vista come evento ha già fatto avanzare la sessione.
      if (genRef.current === gen) reset('closed')
    } catch (err) {
      if (genRef.current !== gen || !montatoRef.current) return
      console.error('[classe] close failed', err)
      // Classe già chiusa o tolta, per esempio dopo una risposta persa alla prima richiesta.
      if (codiceDi(err) === 'P0002') {
        if (me) dimenticaRegistro(info.id, me.userId)
        reset('closed')
        return
      }
      setError(errorKeyOf(err))
    }
  }, [info, me, reset])

  const leave = useCallback(async () => {
    const client = clientRef.current
    const gen = genRef.current
    if (client && info && me && status === 'active') {
      try {
        await leaveClass(client, info.id, me.userId)
        if (genRef.current !== gen) return
      } catch (err) {
        if (genRef.current !== gen || !montatoRef.current) return
        // L'iscrizione può essere ancora valida sul server, quindi la classe resta aperta qui e
        // l'uscita si può ritentare.
        console.error('[classe] leave failed', err)
        setError('leave')
        return
      }
    }
    reset('idle')
  }, [info, me, status, reset])

  // Allo smontaggio la generazione avanza, così invii e letture ancora in corso si fermano al
  // primo controllo invece di programmare altri tentativi.
  useEffect(() => {
    montatoRef.current = true
    pulisciRegistri(Date.now())
    return () => {
      montatoRef.current = false
      genRef.current += 1
      stopChannel()
      fermaRiallineamento()
      cancellaRitentativo()
      if (invioTimerRef.current !== null) window.clearTimeout(invioTimerRef.current)
    }
  }, [stopChannel, cancellaRitentativo, fermaRiallineamento])

  // Colori e soprannomi vengono dai partecipanti visti nella sessione, nell'ordine d'ingresso,
  // così l'uscita di qualcuno lascia invariati i colori degli altri.
  const memberOrder = useMemo(
    () =>
      Object.values(visti)
        .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
        .map((m) => m.userId),
    [visti],
  )
  const colorOf = useCallback((userId: string) => colorForMember(userId, memberOrder), [memberOrder])
  const nicknameOf = useCallback((userId: string) => visti[userId]?.nickname ?? '?', [visti])
  const remote = useMemo(
    () => (shareable ? Object.values(remoteMap).filter((r) => !r.deleted) : []),
    [remoteMap, shareable],
  )
  const summary = useMemo(() => {
    if (!shareable || !me) return []
    // Le proprie con termine ed etichetta come arrivano agli altri, così il riepilogo le conta insieme.
    const own = condivisibili(project?.annotations ?? []).map((a) => ({ ...a, ...termineCondiviso(a), author: me.userId }))
    return summarizeTerms([...remote, ...own])
  }, [shareable, remote, me, project?.annotations])

  const value: ClasseContextValue = {
    available,
    status,
    role,
    info,
    me,
    members,
    remote,
    colorOf,
    nicknameOf,
    summary,
    error,
    projectChanged,
    // La condivisione è ferma per l'audio mancante o diverso, con lo stesso progetto aperto.
    sharePaused: status === 'active' && !projectChanged && !shareable,
    terminale,
    offline,
    create,
    join,
    close,
    leave,
    clearError: () => setError(null),
  }

  return <ClasseContext.Provider value={value}>{children}</ClasseContext.Provider>
}
