// Contesto e hook della classe d'ascolto condivisa. Il componente `ClasseProvider` sta
// in ClasseProvider.tsx, separato per Fast Refresh come ProjectProvider.
import { createContext, useContext } from 'react'
import type { ClassInfo, Member } from '../lib/classe'
import type { RemoteAnnotation, TermCount } from '../lib/classeDiff'

export type ClasseStatus = 'idle' | 'connecting' | 'active' | 'closed'

export type ClasseErrorKey = 'notFound' | 'audioMismatch' | 'noAudioHash' | 'auth' | 'invalidCode' | 'invalidNickname' | 'generic'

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
