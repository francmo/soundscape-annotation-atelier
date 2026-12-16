// Contesto e hook della classe d'ascolto condivisa. Il componente `ClasseProvider` sta
// in ClasseProvider.tsx, separato per Fast Refresh come ProjectProvider.
import { createContext, useContext } from 'react'
import type { ClassInfo, Member } from '../lib/classe'
import type { RemoteAnnotation, TermCount } from '../lib/classeDiff'

export type ClasseStatus = 'idle' | 'connecting' | 'active' | 'closed'

export type ClasseErrorKey =
  | 'notFound'
  | 'audioMismatch'
  | 'noAudioHash'
  | 'auth'
  | 'invalidCode'
  | 'invalidNickname'
  | 'realtime'
  | 'sync'
  | 'leave'
  | 'accessLost'
  | 'generic'

export interface ClasseContextValue {
  /** La build ha URL e chiave di Supabase. */
  available: boolean
  status: ClasseStatus
  role: 'teacher' | 'student' | null
  info: ClassInfo | null
  me: { userId: string; nickname: string } | null
  members: Member[]
  /** Annotazioni degli altri partecipanti, in sola lettura. */
  remote: RemoteAnnotation[]
  colorOf: (userId: string) => string
  nicknameOf: (userId: string) => string
  /** Termini usati nella classe, compresi quelli propri. */
  summary: TermCount[]
  error: ClasseErrorKey | null
  /** Durante la classe è aperto un altro progetto, e la condivisione è ferma. */
  projectChanged: boolean
  /** Con lo stesso progetto aperto, la condivisione aspetta l'audio della classe. */
  sharePaused: boolean
  /** Motivo di una chiusura per errore definitivo (accesso perso, classe tolta). */
  terminale: ClasseErrorKey | null
  /** Il canale Realtime è caduto e aspetta di ricollegarsi. */
  offline: boolean
  create: (title: string, nickname: string) => Promise<void>
  join: (code: string, nickname: string) => Promise<void>
  close: () => Promise<void>
  leave: () => Promise<void>
  clearError: () => void
}

export const ClasseContext = createContext<ClasseContextValue | null>(null)

export function useClasse(): ClasseContextValue {
  const ctx = useContext(ClasseContext)
  if (!ctx) throw new Error('useClasse must be used within ClasseProvider')
  return ctx
}
