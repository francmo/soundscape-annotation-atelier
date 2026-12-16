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
  type ClassInfo,
  type Member,
} from '../lib/classe'
import {
  applyPlan,
  applyRemoteRow,
  colorForMember,
  isShareable,
  normalizeCode,
  normalizeNickname,
  planSync,
  reconcileOnJoin,
  summarizeTerms,
  type AnnotationRow,
  type RemoteAnnotation,
  type SyncedState,
} from '../lib/classeDiff'

/** Attesa massima della conferma del canale Realtime all'ingresso. */
const ATTESA_CANALE_MS = 10000
/** Pausa prima di ritentare un invio fallito, che raddoppia a ogni fallimento fino al massimo. */
const RIPROVA_INVIO_MS = 4000
const RIPROVA_INVIO_MAX_MS = 60000

function errorKeyOf(err: unknown): ClasseErrorKey {
  const msg = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)
  if (/not found or closed/i.test(msg)) return 'notFound'
  if (/does not match/i.test(msg)) return 'audioMismatch'
  if (/realtime/i.test(msg)) return 'realtime'
  if (/anonymous|signups? not allowed|not authenticated/i.test(msg)) return 'auth'
  return 'generic'
}

const conMembro = (cur: Member[], m: Member) =>
  [...cur.filter((x) => x.userId !== m.userId), m].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))

export function ClasseProvider({ children }: { children: ReactNode }) {
  const { project } = useProject()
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

  const clientRef = useRef<SupabaseClient | null>(null)
  const channelRef = useRef<RealtimeChannel | null>(null)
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

  const audioSha = project?.audio.sha256 ?? null
  const projectId = project?.id ?? null
  const sameAudio = Boolean(info && audioSha && info.audioSha256 === audioSha)
  // Un altro progetto aperto durante la classe ferma la condivisione (invii, regioni degli
  // altri e riepilogo), che riprende col ritorno al progetto della classe.
  const projectChanged = status === 'active' && classProjectId !== null && projectId !== classProjectId
  const shareable = status === 'active' && sameAudio && !projectChanged

  // Invii e ritentativi leggono questi due riferimenti quando partono. Dopo l'ingresso le
  // annotazioni da inviare vengono solo dal progetto della classe; prima seguono il progetto
  // aperto, che è quello con cui si entra.
  useEffect(() => {
    shareableRef.current = shareable
    if (classProjectId === null || projectId === classProjectId) annotationsRef.current = project?.annotations ?? []
  }, [shareable, project?.annotations, projectId, classProjectId])

  const cancellaRitentativo = useCallback(() => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
  }, [])

  const stopChannel = useCallback(() => {
    const ch = channelRef.current
    channelRef.current = null
    if (ch && clientRef.current) void clientRef.current.removeChannel(ch)
  }, [])

  const reset = useCallback(
    (next: ClasseStatus) => {
      genRef.current += 1
      stopChannel()
      cancellaRitentativo()
      retryDelayRef.current = RIPROVA_INVIO_MS
      syncedRef.current = {}
      pendingRef.current = 0
      setRemoteMap({})
      setOffline(false)
      setError(null)
      setStatus(next)
      if (next === 'idle') {
        setInfo(null)
        setRole(null)
        setMembers([])
        setClassProjectId(null)
      }
    },
    [stopChannel, cancellaRitentativo],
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
          await pushAnnotations(client, classe.id, userId, plan.upserts)
          if (genRef.current !== gen) return
          syncedRef.current = applyPlan(syncedRef.current, { upserts: plan.upserts, deletes: [] })
        }
        if (plan.deletes.length) {
          await markDeleted(client, classe.id, userId, plan.deletes)
          if (genRef.current !== gen) return
          syncedRef.current = applyPlan(syncedRef.current, { upserts: [], deletes: plan.deletes })
        }
      } while (pendingRef.current === gen)
      if (genRef.current !== gen) return
      retryDelayRef.current = RIPROVA_INVIO_MS
      cancellaRitentativo()
      setError((cur) => (cur === 'sync' ? null : cur))
    } catch (err) {
      if (genRef.current !== gen) return
      console.error('[classe] sync failed', err)
      // Classe chiusa o tolta, quindi il ritentativo si ferma e resta l'avviso.
      if (errorKeyOf(err) === 'notFound') {
        cancellaRitentativo()
        setError('notFound')
        return
      }
      setError('sync')
      pianificaRitentativo(gen)
    } finally {
      if (syncingRef.current === gen) syncingRef.current = 0
    }
  }, [info, me, cancellaRitentativo, pianificaRitentativo])

  useEffect(() => {
    runSyncRef.current = runSync
  }, [runSync])

  // Invio delle annotazioni proprie, con un breve ritardo per raggruppare i trascinamenti.
  useEffect(() => {
    if (!shareable) return
    const t = window.setTimeout(() => void runSync(), 350)
    return () => window.clearTimeout(t)
  }, [shareable, project?.annotations, runSync])

  /** Rilettura dello stato dopo una nuova conferma del canale. Gli eventi persi durante la
   * caduta tornano dalla lettura, e le versioni decidono fra lettura ed eventi. */
  const riallinea = useCallback(
    async (client: SupabaseClient, classId: string, userId: string, gen: number) => {
      try {
        const state = await fetchClassState(client, classId)
        if (genRef.current !== gen) return
        if (state.info.closedAt) {
          reset('closed')
          return
        }
        setMembers(state.members)
        setRemoteMap((cur) => state.rows.reduce((acc, r) => applyRemoteRow(acc, r, userId), cur))
        setOffline(false)
      } catch (err) {
        if (genRef.current === gen) console.error('[classe] resync failed', err)
      }
    },
    [reset],
  )

  const start = useCallback(
    async (client: SupabaseClient, classId: string, userId: string, nickname: string, projectId: string | null) => {
      // Prima il canale, poi la lettura dello stato. Gli eventi che arrivano nel frattempo si
      // tengono da parte e si applicano sopra lo stato letto, con le versioni a decidere.
      genRef.current += 1
      const gen = genRef.current
      stopChannel()
      let pronto = false
      let chiusaDurantePartenza = false
      const annotazioniInAttesa: AnnotationRow[] = []
      const membriInAttesa: Member[] = []
      let segnaIscritto: () => void = () => {}
      const iscritto = new Promise<boolean>((resolve) => {
        segnaIscritto = () => resolve(true)
        window.setTimeout(() => resolve(false), ATTESA_CANALE_MS)
      })
      channelRef.current = subscribeClass(client, classId, {
        onAnnotation: (row) => {
          if (genRef.current !== gen) return
          if (!pronto) annotazioniInAttesa.push(row)
          else setRemoteMap((cur) => applyRemoteRow(cur, row, userId))
        },
        onMember: (m) => {
          if (genRef.current !== gen) return
          if (!pronto) membriInAttesa.push(m)
          else setMembers((cur) => conMembro(cur, m))
        },
        onClassClosed: () => {
          if (genRef.current !== gen) return
          if (!pronto) chiusaDurantePartenza = true
          else reset('closed')
        },
        onStatus: (s) => {
          if (genRef.current !== gen) return
          if (s === 'SUBSCRIBED') {
            if (!pronto) segnaIscritto()
            else void riallinea(client, classId, userId, gen)
          } else if (pronto && (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED')) {
            setOffline(true)
          }
        },
      })
      const confermato = await iscritto
      if (genRef.current !== gen) return
      if (!confermato) {
        stopChannel()
        throw new Error('realtime channel not subscribed')
      }
      const state = await fetchClassState(client, classId)
      if (genRef.current !== gen) return
      if (state.info.closedAt || chiusaDurantePartenza) {
        reset('closed')
        return
      }
      const { synced, others } = reconcileOnJoin(annotationsRef.current, state.rows, userId)
      let altri = others
      for (const r of annotazioniInAttesa) altri = applyRemoteRow(altri, r, userId)
      let roster = state.members
      for (const m of membriInAttesa) roster = conMembro(roster, m)
      pronto = true
      syncedRef.current = synced
      setInfo(state.info)
      setMembers(roster)
      setRemoteMap(altri)
      setMe({ userId, nickname })
      // Il ruolo viene dalla proprietà della classe, così il docente che rientra col codice
      // ritrova il pulsante di chiusura.
      setRole(state.info.owner === userId ? 'teacher' : 'student')
      setClassProjectId(projectId)
      setOffline(false)
      setStatus('active')
    },
    [reset, riallinea, stopChannel],
  )

  const create = useCallback(
    async (title: string, nickname: string) => {
      setError(null)
      const nick = normalizeNickname(nickname)
      if (!nick) return setError('invalidNickname')
      if (!audioSha) return setError('noAudioHash')
      setStatus('connecting')
      try {
        const client = await getClient()
        clientRef.current = client
        const userId = await ensureUser(client)
        const { id } = await createClass(client, title.trim().slice(0, 120) || 'Classe', audioSha, nick)
        await start(client, id, userId, nick, projectId)
      } catch (err) {
        console.error('[classe] create failed', err)
        reset('idle')
        setError(errorKeyOf(err))
      }
    },
    [audioSha, projectId, reset, start],
  )

  const join = useCallback(
    async (code: string, nickname: string) => {
      setError(null)
      const c = normalizeCode(code)
      if (!c) return setError('invalidCode')
      const nick = normalizeNickname(nickname)
      if (!nick) return setError('invalidNickname')
      if (!audioSha) return setError('noAudioHash')
      setStatus('connecting')
      try {
        const client = await getClient()
        clientRef.current = client
        const userId = await ensureUser(client)
        const { id } = await joinClass(client, c, nick, audioSha)
        await start(client, id, userId, nick, projectId)
      } catch (err) {
        console.error('[classe] join failed', err)
        reset('idle')
        setError(errorKeyOf(err))
      }
    },
    [audioSha, projectId, reset, start],
  )

  const close = useCallback(async () => {
    const client = clientRef.current
    if (!client || !info) return
    try {
      await closeClass(client, info.id)
      reset('closed')
    } catch (err) {
      console.error('[classe] close failed', err)
      setError(errorKeyOf(err))
    }
  }, [info, reset])

  const leave = useCallback(async () => {
    const client = clientRef.current
    if (client && info && me && status === 'active') {
      try {
        await leaveClass(client, info.id, me.userId)
      } catch (err) {
        // L'iscrizione può essere ancora valida sul server, quindi la classe resta aperta qui e
        // l'uscita si può ritentare.
        console.error('[classe] leave failed', err)
        setError('leave')
        return
      }
    }
    reset('idle')
  }, [info, me, status, reset])

  useEffect(
    () => () => {
      stopChannel()
      cancellaRitentativo()
    },
    [stopChannel, cancellaRitentativo],
  )

  const memberOrder = useMemo(() => members.map((m) => m.userId), [members])
  const colorOf = useCallback((userId: string) => colorForMember(userId, memberOrder), [memberOrder])
  const nicknameOf = useCallback(
    (userId: string) => members.find((m) => m.userId === userId)?.nickname ?? '?',
    [members],
  )
  const remote = useMemo(
    () => (shareable ? Object.values(remoteMap).filter((r) => !r.deleted) : []),
    [remoteMap, shareable],
  )
  const summary = useMemo(() => {
    if (!shareable || !me) return []
    const own = (project?.annotations ?? []).filter(isShareable).map((a) => ({ ...a, author: me.userId }))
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
    offline,
    create,
    join,
    close,
    leave,
    clearError: () => setError(null),
  }

  return <ClasseContext.Provider value={value}>{children}</ClasseContext.Provider>
}
