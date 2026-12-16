// Provider dello stato di progetto (audio, annotazioni, struttura, strati,
// notazione, relazioni, persistenza). Il contesto e il hook `useProject` vivono in
// useProject.ts, separati da questo componente perché Fast Refresh funziona solo
// sui file che esportano soltanto componenti (react-refresh/only-export-components).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ProjectContext, type ProjectContextValue } from './useProject'
import { v4 as uuid } from 'uuid'
import type {
  Annotation,
  AnnotationProject,
  AudioMetadata,
  EntityRef,
  Layer,
  NotationMark,
  ProjectMetadata,
  Relation,
  StructuralSection,
} from '../types/annotation'
import { ANNOTATION_SCHEMA_VERSION } from '../types/annotation'
import {
  saveProject as persistProject,
  saveProjectRecord,
  loadProject,
  loadAudioBlob,
} from './useProjectStorage'

// Ultimo progetto attivo, per il ripristino automatico dopo un reload
// (es. tab scartato dalla memoria quando lo smartphone va in background).
const LAST_PROJECT_KEY = 'sa-atelier:lastProjectId'

function rememberLastProject(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_PROJECT_KEY, id)
    else localStorage.removeItem(LAST_PROJECT_KEY)
  } catch {
    /* localStorage non disponibile (private mode, restrizioni): si ignora */
  }
}
import { isValidTermId } from '../data/taxonomies'
import { AudioDecodeError } from '../lib/audioErrors'
import { sha256OfBlob } from '../lib/format'
import { useTranslation } from 'react-i18next'

function warnOrphanTermIds(project: AnnotationProject): void {
  const orphans = project.annotations.filter((a) => !isValidTermId(a.termId))
  if (orphans.length === 0) return
  const sample = orphans.slice(0, 5).map((a) => a.termId)
  console.warn(
    `[soundscape-annotation-atelier] ${orphans.length} annotation(s) reference termIds not in current taxonomies. Sample:`,
    sample,
  )
}

function nowIso(): string {
  return new Date().toISOString()
}

/** Rimuove le relazioni che referenziano un'entità cancellata, per evitare
 * riferimenti orfani (Fase 4). */
function pruneRelations(
  relations: Relation[] | undefined,
  kind: EntityRef['kind'],
  id: string,
): Relation[] | undefined {
  if (!relations) return relations
  return relations.filter(
    (r) => !((r.from.kind === kind && r.from.id === id) || (r.to.kind === kind && r.to.id === id)),
  )
}

async function readAudioMetadata(file: File): Promise<AudioMetadata> {
  const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
  try {
    const buffer = await file.arrayBuffer()
    let audio: AudioBuffer
    try {
      audio = await ctx.decodeAudioData(buffer.slice(0))
    } catch (cause) {
      throw new AudioDecodeError(file.name, cause)
    }
    return {
      filename: file.name,
      durationSeconds: audio.duration,
      sampleRate: audio.sampleRate,
      channels: audio.numberOfChannels,
      // Chiave di riconciliazione fra strumenti (INTEROP v1.1). Opzionale:
      // null in contesto non sicuro (http LAN), normalizzato a undefined.
      sha256: (await sha256OfBlob(file)) ?? undefined,
    }
  } finally {
    void ctx.close()
  }
}

export function ProjectProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const [project, setProject] = useState<AnnotationProject | null>(null)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [selection, setSelection] = useState<{ startSec: number; endSec: number } | null>(null)
  const [loadError, setLoadError] = useState<{ filename: string } | null>(null)
  const [activeSignId, setActiveSignId] = useState<string | null>(null)

  const clearLoadError = useCallback(() => setLoadError(null), [])

  // Progetti il cui audio è già su IndexedDB, col file scritto (l'audio si scrive una volta sola,
  // pesa; le modifiche successive salvano solo il record del progetto).
  // per file; un file diverso per lo stesso progetto si riscrive).
  const audioPersistedRef = useRef<Map<string, Blob>>(new Map())
  // Se l'utente ha già caricato o aperto qualcosa, il ripristino non deve sovrascrivere.
  const userActedRef = useRef(false)

  /** Ultima versione del progetto in attesa del salvataggio ritardato. */
  const salvataggioInAttesaRef = useRef<{ id: string; snapshot: AnnotationProject } | null>(null)

  // Autosalvataggio. A ogni modifica del progetto lo persiste in IndexedDB, così
  // un reload in background (tab scartato dalla memoria) non perde nulla. La prima
  // scrittura include l'audio ed è immediata; le successive salvano solo il record
  // (con debounce) per non riscrivere il blob audio a ogni marker.
  useEffect(() => {
    // Un salvataggio rimasto in attesa per un altro progetto, o per uno appena chiuso, parte
    // subito, così cambiare progetto entro il secondo del ritardo conserva l'ultima modifica.
    const inAttesa = salvataggioInAttesaRef.current
    if (inAttesa && inAttesa.id !== project?.id) {
      salvataggioInAttesaRef.current = null
      void saveProjectRecord(inAttesa.snapshot).catch((err: unknown) =>
        console.warn('[useProject] salvataggio del progetto precedente fallito', err),
      )
    }
    if (!project) return
    // Un progetto importato senza audio aspetta il file prima di essere salvato, così il record
    // non si separa dall'audio già salvato con lo stesso id.
    if (!audioBlob) return
    const id = project.id
    const snapshot = project
    const needAudio = audioPersistedRef.current.get(id) !== audioBlob
    const delay = needAudio ? 0 : 1000
    // Una scrittura immediata con l'audio rende superato lo snapshot in attesa dello stesso progetto.
    if (needAudio && salvataggioInAttesaRef.current?.id === id) salvataggioInAttesaRef.current = null
    if (!needAudio) salvataggioInAttesaRef.current = { id, snapshot }
    const timer = setTimeout(() => {
      if (salvataggioInAttesaRef.current?.snapshot === snapshot) salvataggioInAttesaRef.current = null
      void (async () => {
        try {
          if (needAudio && audioBlob) {
            await persistProject(
              snapshot,
              audioBlob,
              snapshot.audio.filename,
              audioBlob.type || 'application/octet-stream',
            )
            audioPersistedRef.current.set(id, audioBlob)
          } else {
            await saveProjectRecord(snapshot)
          }
          rememberLastProject(id)
        } catch (err) {
          console.warn('[useProject] autosalvataggio fallito', err)
        }
      })()
    }, delay)
    return () => clearTimeout(timer)
  }, [project, audioBlob])

  // Revoke ObjectURL su unmount o cambio audio
  useEffect(() => {
    if (!audioUrl) return
    return () => {
      URL.revokeObjectURL(audioUrl)
    }
  }, [audioUrl])

  const loadAudio = useCallback(
    async (file: File) => {
      userActedRef.current = true
      let meta: AudioMetadata
      try {
        meta = await readAudioMetadata(file)
      } catch (err) {
        // Qualsiasi errore in fase di lettura (decode fallito, oppure errore
        // inatteso come crypto.subtle assente in http LAN) deve emergere nel
        // banner, mai sparire silenziosamente.
        if (err instanceof AudioDecodeError) {
          console.warn('[useProject] decode failed:', file.name, err.cause)
        } else {
          console.error('[useProject] load failed:', file.name, err)
        }
        setLoadError({ filename: file.name })
        return
      }
      setLoadError(null)
      const url = URL.createObjectURL(file)
      const language: 'it' | 'en' = i18n.language?.startsWith('en') ? 'en' : 'it'
      const newProject: AnnotationProject = {
        schemaVersion: ANNOTATION_SCHEMA_VERSION,
        id: uuid(),
        audio: meta,
        metadata: {
          language,
          startedAt: nowIso(),
        },
        annotations: [],
        structure: [],
      }
      setAudioBlob(file)
      setAudioUrl(url)
      setProject(newProject)
      setSelection(null)
    },
    [i18n.language],
  )

  const loadExistingProject = useCallback(async (existing: AnnotationProject) => {
    const audio = await loadAudioBlob(existing.id)
    if (!audio) {
      console.warn('No audio blob for project', existing.id)
      return
    }
    // L'audio di questo progetto è già su disco, quindi l'autosalvataggio lo lascia com'è.
    audioPersistedRef.current.set(existing.id, audio.blob)
    const url = URL.createObjectURL(audio.blob)
    setAudioBlob(audio.blob)
    setAudioUrl(url)
    setProject(existing)
    setSelection(null)
    rememberLastProject(existing.id)
    warnOrphanTermIds(existing)
  }, [])

  // Ripristino automatico dell'ultimo progetto attivo dopo un reload, con il suo
  // audio, così si riprende esattamente da dove si era, senza tornare al caricamento.
  // Non sovrascrive se l'utente ha già agito. Nessuna guardia con ref: sotto
  // StrictMode (solo sviluppo) l'effetto gira due volte e la prima corsa viene
  // annullata dal cleanup, mentre una guardia "una volta sola" la lasciava a metà
  // e in sviluppo il ripristino non avveniva mai.
  useEffect(() => {
    let lastId: string | null = null
    try {
      lastId = localStorage.getItem(LAST_PROJECT_KEY)
    } catch {
      lastId = null
    }
    if (!lastId) return
    let cancelled = false
    void (async () => {
      try {
        const existing = await loadProject(lastId)
        if (cancelled || !existing || userActedRef.current) return
        await loadExistingProject(existing)
      } catch (err) {
        console.warn('[useProject] ripristino automatico fallito', err)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [loadExistingProject])

  const loadProjectFromJson = useCallback((imported: AnnotationProject) => {
    userActedRef.current = true
    setProject(imported)
    setAudioBlob(null)
    setAudioUrl(null)
    setSelection(null)
    warnOrphanTermIds(imported)
  }, [])

  const setProjectAudio = useCallback(async (file: File) => {
    userActedRef.current = true
    let meta: AudioMetadata
    try {
      meta = await readAudioMetadata(file)
    } catch (err) {
      if (err instanceof AudioDecodeError) {
        console.warn('[useProject] decode failed:', file.name, err.cause)
        setLoadError({ filename: file.name })
        return
      }
      throw err
    }
    setLoadError(null)
    const url = URL.createObjectURL(file)
    setAudioBlob(file)
    setAudioUrl(url)
    setProject((prev) => (prev ? { ...prev, audio: { ...prev.audio, ...meta, filename: file.name } } : prev))
  }, [])

  const resetProject = useCallback(() => {
    userActedRef.current = true
    rememberLastProject(null)
    setProject(null)
    setAudioBlob(null)
    setAudioUrl(null)
    setSelection(null)
    setLoadError(null)
  }, [])

  const updateMetadata = useCallback((patch: Partial<ProjectMetadata>) => {
    setProject((prev) => (prev ? { ...prev, metadata: { ...prev.metadata, ...patch } } : prev))
  }, [])

  const addAnnotation = useCallback(
    (input: Pick<Annotation, 'startSec' | 'endSec' | 'taxonomy' | 'termId' | 'termLabel' | 'color'> & { note?: string }) => {
      const created: Annotation = {
        id: uuid(),
        startSec: input.startSec,
        endSec: input.endSec,
        taxonomy: input.taxonomy,
        termId: input.termId,
        termLabel: input.termLabel,
        color: input.color,
        note: input.note ?? '',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      setProject((prev) => (prev ? { ...prev, annotations: [...prev.annotations, created] } : prev))
      return created
    },
    [],
  )

  const updateAnnotation = useCallback((id: string, patch: Partial<Annotation>) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            annotations: prev.annotations.map((a) =>
              a.id === id ? { ...a, ...patch, updatedAt: nowIso() } : a,
            ),
          }
        : prev,
    )
  }, [])

  const deleteAnnotation = useCallback((id: string) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            annotations: prev.annotations.filter((a) => a.id !== id),
            relations: pruneRelations(prev.relations, 'annotation', id),
          }
        : prev,
    )
  }, [])

  const addStructure = useCallback((input: Omit<StructuralSection, 'id'>) => {
    const created: StructuralSection = { ...input, id: uuid() }
    setProject((prev) => (prev ? { ...prev, structure: [...prev.structure, created] } : prev))
    return created
  }, [])

  const updateStructure = useCallback((id: string, patch: Partial<StructuralSection>) => {
    setProject((prev) =>
      prev ? { ...prev, structure: prev.structure.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : prev,
    )
  }, [])

  const deleteStructure = useCallback((id: string) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            structure: prev.structure.filter((s) => s.id !== id),
            relations: pruneRelations(prev.relations, 'structure', id),
          }
        : prev,
    )
  }, [])

  const addLayer = useCallback(
    (input: { name: string; color?: string; source?: 'user' | 'suggested'; krause?: string }) => {
      const created: Layer = {
        id: uuid(),
        name: input.name,
        color: input.color,
        source: input.source ?? 'user',
        krause: input.krause,
      }
      setProject((prev) => {
        if (!prev) return prev
        const layers = prev.layers ?? []
        return { ...prev, layers: [...layers, { ...created, order: layers.length }] }
      })
      return created
    },
    [],
  )

  const updateLayer = useCallback((id: string, patch: Partial<Layer>) => {
    setProject((prev) =>
      prev
        ? { ...prev, layers: (prev.layers ?? []).map((l) => (l.id === id ? { ...l, ...patch } : l)) }
        : prev,
    )
  }, [])

  const deleteLayer = useCallback((id: string) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            layers: (prev.layers ?? []).filter((l) => l.id !== id),
            // Le annotazioni assegnate restano, ma perdono il riferimento allo strato.
            annotations: prev.annotations.map((a) =>
              a.layerId === id ? { ...a, layerId: undefined, updatedAt: nowIso() } : a,
            ),
            relations: pruneRelations(prev.relations, 'layer', id),
          }
        : prev,
    )
  }, [])

  const addNotationMark = useCallback(
    (input: {
      startSec: number
      endSec?: number
      signId: string
      layerId?: string
      anchor?: 'time' | 'spectro'
      freqHz?: number
      label?: string
      note?: string
      color?: string
    }) => {
      const created: NotationMark = {
        id: uuid(),
        startSec: input.startSec,
        endSec: input.endSec,
        signId: input.signId,
        layerId: input.layerId,
        anchor: input.anchor ?? 'time',
        freqHz: input.freqHz,
        label: input.label,
        note: input.note,
        color: input.color,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      setProject((prev) => {
        if (!prev) return prev
        const notation = prev.notation ?? []
        return { ...prev, notation: [...notation, created] }
      })
      return created
    },
    [],
  )

  const updateNotationMark = useCallback((id: string, patch: Partial<NotationMark>) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            notation: (prev.notation ?? []).map((m) =>
              m.id === id ? { ...m, ...patch, updatedAt: nowIso() } : m,
            ),
          }
        : prev,
    )
  }, [])

  const deleteNotationMark = useCallback((id: string) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            notation: (prev.notation ?? []).filter((m) => m.id !== id),
            relations: pruneRelations(prev.relations, 'notation', id),
          }
        : prev,
    )
  }, [])

  const addRelation = useCallback(
    (input: { from: EntityRef; to: EntityRef; typeId: string; note?: string; color?: string }) => {
      const created: Relation = {
        id: uuid(),
        from: input.from,
        to: input.to,
        typeId: input.typeId,
        note: input.note,
        color: input.color,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }
      setProject((prev) => {
        if (!prev) return prev
        const relations = prev.relations ?? []
        return { ...prev, relations: [...relations, created] }
      })
      return created
    },
    [],
  )

  const updateRelation = useCallback((id: string, patch: Partial<Relation>) => {
    setProject((prev) =>
      prev
        ? {
            ...prev,
            relations: (prev.relations ?? []).map((r) =>
              r.id === id ? { ...r, ...patch, updatedAt: nowIso() } : r,
            ),
          }
        : prev,
    )
  }, [])

  const deleteRelation = useCallback((id: string) => {
    setProject((prev) =>
      prev ? { ...prev, relations: (prev.relations ?? []).filter((r) => r.id !== id) } : prev,
    )
  }, [])

  const saveProject = useCallback(async () => {
    if (!project) return
    await persistProject(project, audioBlob ?? undefined, project.audio.filename, audioBlob?.type ?? 'application/octet-stream')
    if (audioBlob) audioPersistedRef.current.set(project.id, audioBlob)
    rememberLastProject(project.id)
  }, [project, audioBlob])

  const value = useMemo<ProjectContextValue>(
    () => ({
      project,
      audioUrl,
      audioBlob,
      selection,
      setSelection,
      loadAudio,
      loadExistingProject,
      loadProjectFromJson,
      setProjectAudio,
      resetProject,
      updateMetadata,
      addAnnotation,
      updateAnnotation,
      deleteAnnotation,
      addStructure,
      updateStructure,
      deleteStructure,
      addLayer,
      updateLayer,
      deleteLayer,
      addNotationMark,
      updateNotationMark,
      deleteNotationMark,
      activeSignId,
      setActiveSignId,
      addRelation,
      updateRelation,
      deleteRelation,
      saveProject,
      loadError,
      clearLoadError,
    }),
    [
      project,
      audioUrl,
      audioBlob,
      selection,
      loadAudio,
      loadExistingProject,
      loadProjectFromJson,
      setProjectAudio,
      resetProject,
      updateMetadata,
      addAnnotation,
      updateAnnotation,
      deleteAnnotation,
      addStructure,
      updateStructure,
      deleteStructure,
      addLayer,
      updateLayer,
      deleteLayer,
      addNotationMark,
      updateNotationMark,
      deleteNotationMark,
      activeSignId,
      setActiveSignId,
      addRelation,
      updateRelation,
      deleteRelation,
      saveProject,
      loadError,
      clearLoadError,
    ],
  )

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
}

