// Provider della classe d'ascolto condivisa. Osserva le annotazioni del progetto
// (useProject) e le manda a Supabase; riceve via Realtime quelle degli altri
// partecipanti. Non tocca le azioni del ProjectProvider.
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
  fromRow,
  normalizeCode,
  normalizeNickname,
  planSync,
  summarizeTerms,
  type AnnotationRow,
  type RemoteAnnotation,
  type SyncedState,
} from '../lib/classeDiff'

function errorKeyOf(err: unknown): ClasseErrorKey {
  const msg = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)
  if (/not found or closed/i.test(msg)) return 'notFound'
  if (/does not match/i.test(msg)) return 'audioMismatch'
  if (/anonymous|signups? not allowed|not authenticated/i.test(msg)) return 'auth'
  return 'generic'
}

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

  const clientRef = useRef<SupabaseClient | null>(null)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const syncedRef = useRef<SyncedState>({})
  const syncingRef = useRef(false)
  const pendingRef = useRef(false)
  const annotationsRef = useRef(project?.annotations ?? [])
  useEffect(() => {
    annotationsRef.current = project?.annotations ?? []
  }, [project?.annotations])

  const audioSha = project?.audio.sha256 ?? null
  const sameAudio = Boolean(info && audioSha && info.audioSha256 === audioSha)

  const stopChannel = useCallback(() => {
    const ch = channelRef.current
    channelRef.current = null
    if (ch && clientRef.current) void clientRef.current.removeChannel(ch)
  }, [])

  const reset = useCallback(
    (next: ClasseStatus) => {
      stopChannel()
      syncedRef.current = {}
      setRemoteMap({})
      setStatus(next)
      if (next === 'idle') {
        setInfo(null)
        setRole(null)
        setMembers([])
      }
    },
    [stopChannel],
  )

  const runSync = useCallback(async () => {
    const client = clientRef.current
    if (!client || !info) return
    if (syncingRef.current) {
      pendingRef.current = true
      return
    }
    syncingRef.current = true
    try {
      // Un ciclo invece di una chiamata ricorsiva, così le modifiche arrivate durante
      // l'invio si mandano nel giro successivo.
      do {
        pendingRef.current = false
        const plan = planSync(annotationsRef.current, syncedRef.current)
        if (plan.upserts.length) await pushAnnotations(client, info.id, plan.upserts)
        if (plan.deletes.length) await markDeleted(client, info.id, plan.deletes)
        syncedRef.current = applyPlan(syncedRef.current, plan)
      } while (pendingRef.current)
    } catch (err) {
      console.error('[classe] sync failed', err)
      setError(errorKeyOf(err))
    } finally {
      syncingRef.current = false
    }
  }, [info])

  // Invio delle annotazioni proprie, con un breve ritardo per raggruppare i trascinamenti.
  useEffect(() => {
    if (status !== 'active' || !sameAudio) return
    const t = window.setTimeout(() => void runSync(), 350)
    return () => window.clearTimeout(t)
  }, [status, sameAudio, project?.annotations, runSync])

  const start = useCallback(
    async (client: SupabaseClient, classId: string, userId: string, nickname: string, asRole: 'teacher' | 'student') => {
      // Prima il canale, poi la lettura dello stato. Gli eventi che arrivano nel frattempo si
      // tengono da parte e si applicano sopra lo stato letto, così chi entra riceve anche le
      // modifiche fatte nel frattempo.
      stopChannel()
      let pronto = false
      const annotazioniInAttesa: AnnotationRow[] = []
      const membriInAttesa: Member[] = []
      const conMembro = (cur: Member[], m: Member) =>
        [...cur.filter((x) => x.userId !== m.userId), m].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
      let segnaIscritto: () => void = () => {}
      const iscritto = new Promise<void>((resolve) => {
        segnaIscritto = resolve
      })
      channelRef.current = subscribeClass(client, classId, {
        onAnnotation: (row) => {
          if (!pronto) annotazioniInAttesa.push(row)
          else setRemoteMap((cur) => applyRemoteRow(cur, row, userId))
        },
        onMember: (m) => {
          if (!pronto) membriInAttesa.push(m)
          else setMembers((cur) => conMembro(cur, m))
        },
        onClassClosed: () => reset('closed'),
        onStatus: (s) => {
          if (s === 'SUBSCRIBED') segnaIscritto()
        },
      })
      // Il canale conferma l'iscrizione in qualche centinaio di millisecondi; dopo cinque
      // secondi si va avanti comunque, e gli eventi arrivano appena il canale è pronto.
      await Promise.race([iscritto, new Promise((resolve) => window.setTimeout(resolve, 5000))])
      const state = await fetchClassState(client, classId)
      if (state.info.closedAt) {
        reset('closed')
        return
      }
      const mine: SyncedState = {}
      let others: Record<string, RemoteAnnotation> = {}
      for (const r of state.rows) {
        if (r.author === userId) mine[r.id] = new Date(r.updated_at).toISOString()
        else others[r.id] = fromRow(r)
      }
      for (const r of annotazioniInAttesa) others = applyRemoteRow(others, r, userId)
      let roster = state.members
      for (const m of membriInAttesa) roster = conMembro(roster, m)
      pronto = true
      syncedRef.current = mine
      setInfo(state.info)
      setMembers(roster)
      setRemoteMap(others)
      setMe({ userId, nickname })
      setRole(asRole)
      setStatus('active')
    },
    [reset, stopChannel],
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
        await start(client, id, userId, nick, 'teacher')
      } catch (err) {
        console.error('[classe] create failed', err)
        setError(errorKeyOf(err))
        setStatus('idle')
      }
    },
    [audioSha, start],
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
        await start(client, id, userId, nick, 'student')
      } catch (err) {
        console.error('[classe] join failed', err)
        setError(errorKeyOf(err))
        setStatus('idle')
      }
    },
    [audioSha, start],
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
    try {
      if (client && info && me && status === 'active') await leaveClass(client, info.id, me.userId)
    } catch (err) {
      console.error('[classe] leave failed', err)
    }
    reset('idle')
  }, [info, me, status, reset])

  useEffect(() => () => stopChannel(), [stopChannel])

  const memberOrder = useMemo(() => members.map((m) => m.userId), [members])
  const colorOf = useCallback((userId: string) => colorForMember(userId, memberOrder), [memberOrder])
  const nicknameOf = useCallback(
    (userId: string) => members.find((m) => m.userId === userId)?.nickname ?? '?',
    [members],
  )
  const remote = useMemo(() => (sameAudio ? Object.values(remoteMap) : []), [remoteMap, sameAudio])
  const summary = useMemo(() => {
    const own = me ? (project?.annotations ?? []).map((a) => ({ ...a, author: me.userId })) : []
    return summarizeTerms([...remote, ...own])
  }, [remote, me, project?.annotations])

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
    create,
    join,
    close,
    leave,
    clearError: () => setError(null),
  }

  return <ClasseContext.Provider value={value}>{children}</ClasseContext.Provider>
}
