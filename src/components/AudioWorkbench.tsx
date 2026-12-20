import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.js'
import SpectrogramPlugin from 'wavesurfer.js/dist/plugins/spectrogram.js'
import { Activity, Pause, Play, Square, ZoomIn, ZoomOut } from 'lucide-react'
import { useProject } from '../hooks/useProject'
import { useClasse } from '../hooks/useClasse'
import { formatTime } from '../lib/format'
import { followSinglePointer } from '../lib/singlePointer'
import { dressRegions, hasTouch, layoutLabels, moveSpan, regionItems, regionKey, remoteItems, syncRegions, type TaggedRegion } from '../lib/waveformRegions'
import NotationOverlay from './NotationOverlay'
import RelationOverlay from './RelationOverlay'
import PhaseOverlay from './PhaseOverlay'

/** Bordi ed etichette dei riquadri, da rifare a ogni cambio di elenco o di zoom. */
function arrangeRegions(ws: WaveSurfer, plugin: RegionsPlugin, activeKey: string | null) {
  const regions = plugin.getRegions()
  dressRegions(regions, activeKey)
  layoutLabels(regions, ws.getWrapper().clientWidth, ws.getDuration())
}

export default function AudioWorkbench() {
  const { t } = useTranslation()
  const { audioUrl, project, setSelection, selection, updateAnnotation, updateStructure } = useProject()
  const workbenchRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const spectrogramRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const selectionRegionRef = useRef<Region | null>(null)
  // Vero mentre l'effetto di sincronizzazione aggiunge regioni dal codice. addRegion emette
  // 'region-created' in modo sincrono, prima che la regione riceva il suo data, e il gestore
  // della selezione la scambierebbe per un trascinamento dell'utente.
  const programmaticRef = useRef(false)
  // Riquadro scelto con un clic sull'etichetta o modificato per ultimo. I suoi bordi stanno
  // sopra gli altri, e sugli schermi a tocco sono gli unici che si trascinano.
  const activeKeyRef = useRef<string | null>(null)
  // Vero mentre l'utente trascina o ridimensiona una regione. Un ridisegno chiesto in quel
  // momento (per esempio da una modifica remota) aspetta la fine del gesto, così la regione
  // in mano all'utente resta al suo posto. Al rilascio parte l'ultima versione del disegno,
  // salvata a ogni esecuzione dell'effetto, quindi coi dati correnti.
  const interactingRef = useRef(false)
  const redrawPendingRef = useRef(false)
  const latestDrawRef = useRef<(() => void) | null>(null)
  const redrawTimerRef = useRef<number | null>(null)
  const { remote, colorOf, nicknameOf } = useClasse()
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [zoomLevel, setZoomLevel] = useState(50)
  const [showSpectrogram, setShowSpectrogram] = useState(false)
  const [wsInstance, setWsInstance] = useState<WaveSurfer | null>(null)

  useEffect(() => {
    if (!containerRef.current || !audioUrl) return

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#94a3b8',
      progressColor: '#a5b4fc',
      cursorColor: '#fafafa',
      cursorWidth: 2,
      height: 120,
      barWidth: 2,
      barRadius: 1,
      barGap: 1,
      normalize: true,
      minPxPerSec: 50,
      url: audioUrl,
    })
    const regions = ws.registerPlugin(RegionsPlugin.create())
    // Etichette e bordi vicini alla fine restano dentro la forma d'onda, altrimenti la
    // allargherebbero e le corsie sotto perderebbero l'allineamento.
    const regionsLayer = ws.getWrapper().querySelector<HTMLElement>('[part="regions-container"]')
    if (regionsLayer) regionsLayer.style.overflow = 'hidden'
    const activate = (key: string | null) => {
      if (activeKeyRef.current === key) return
      activeKeyRef.current = key
      dressRegions(regions.getRegions(), key)
    }
    if (spectrogramRef.current) {
      ws.registerPlugin(
        SpectrogramPlugin.create({
          container: spectrogramRef.current,
          height: 160,
          fftSamples: 1024,
          scale: 'mel',
          frequencyMax: 16000,
          labels: true,
          labelsBackground: 'rgba(15, 13, 46, 0.7)',
          labelsColor: '#94a3b8',
        }),
      )
    }
    // Selezione in verde smeraldo: contrasta con il blu delle sezioni di
    // struttura e con i colori delle annotazioni, così durante il trascinamento
    // resta sempre distinguibile.
    const stopDragSelection = regions.enableDragSelection({
      color: 'rgba(16, 185, 129, 0.38)',
    })
    const wrapper = ws.getWrapper()
    const listeners = new AbortController()
    const pointerX = followSinglePointer(wrapper, listeners.signal)
    const timeAt = (clientX: number) => {
      const box = wrapper.getBoundingClientRect()
      const ratio = box.width > 0 ? (clientX - box.left) / box.width : 0
      return Math.min(Math.max(ratio, 0), 1) * ws.getDuration()
    }
    // Mentre si preme sulla forma d'onda o sulle corsie, la forma d'onda resta ferma. Durante
    // l'ascolto scorrerebbe sotto il dito, e un trascinamento finirebbe lontano dal punto indicato.
    const holdScroll = (e: PointerEvent) => {
      if (e.button === 0) ws.options.autoScroll = false
    }
    const resumeScroll = () => {
      ws.options.autoScroll = true
    }
    const capture = { capture: true, signal: listeners.signal }
    workbenchRef.current?.addEventListener('pointerdown', holdScroll, capture)
    document.addEventListener('pointerup', resumeScroll, capture)
    document.addEventListener('pointercancel', resumeScroll, capture)

    // La selezione in corso segue il puntatore. Il plugin la fa nascere già larga 5 px e poi
    // somma gli spostamenti, quindi finirebbe dopo il punto di rilascio.
    let unfollow = () => {}
    regions.on('region-initialized', (region) => {
      if (programmaticRef.current) return
      const fromSec = region.start
      unfollow = region.on('update', () => {
        const toSec = timeAt(pointerX())
        region.setOptions({ start: Math.min(fromSec, toSec), end: Math.max(fromSec, toSec) })
      })
    })

    regions.on('region-created', (region) => {
      if (programmaticRef.current || regionKey(region)) return
      // Qui e non al primo 'region-created' che arriva, perché durante la selezione può
      // comparire l'annotazione di un altro partecipante.
      unfollow()
      // Il puntatore è tornato dov'era partito, quindi la selezione è vuota.
      if (region.start === region.end) {
        region.remove()
        return
      }
      activate(null)
      // Una nuova regione nata da un trascinamento è una "selection".
      if (selectionRegionRef.current && selectionRegionRef.current !== region) {
        selectionRegionRef.current.remove()
      }
      selectionRegionRef.current = region
      ;(region as TaggedRegion).data = { kind: 'selection' }
      setSelection({ startSec: region.start, endSec: region.end })
    })

    // La durata di un riquadro cambia solo dai bordi. Uno spostamento contro l'inizio o la
    // fine della registrazione lo ferma lì, mentre il plugin da solo lo accorcerebbe.
    regions.on('region-update', (region, side) => {
      interactingRef.current = true
      const lengthSec = (region as TaggedRegion).data?.lengthSec
      if (side || lengthSec === undefined) return
      const span = moveSpan(region.start, lengthSec, ws.getDuration())
      if (span.startSec !== region.start || Math.abs(span.endSec - region.end) > 1e-6) {
        region.setOptions({ start: span.startSec, end: span.endSec })
      }
    })

    regions.on('region-updated', (region, side) => {
      interactingRef.current = false
      if (redrawPendingRef.current) {
        redrawPendingRef.current = false
        // Dopo il rilascio React ha già scritto la posizione nuova e rieseguito l'effetto, che
        // ha aggiornato latestDrawRef, quindi questo disegno parte dai dati correnti.
        redrawTimerRef.current = window.setTimeout(() => {
          redrawTimerRef.current = null
          // Un nuovo gesto cominciato nel frattempo rimanda di nuovo il disegno al suo rilascio.
          if (interactingRef.current) redrawPendingRef.current = true
          else latestDrawRef.current?.()
        }, 0)
      }
      const data = (region as TaggedRegion).data
      activate(regionKey(region))
      // Da un bordo cambia solo il suo estremo. L'altro resta com'è nel progetto, anche quando
      // supera la fine dell'audio e il riquadro lo mostra ritagliato.
      const times = {
        ...(side !== 'end' && { startSec: region.start }),
        ...(side !== 'start' && { endSec: region.end }),
      }
      if (data?.kind === 'selection') {
        setSelection({ startSec: region.start, endSec: region.end })
      } else if (data?.kind === 'annotation' && data.id) {
        updateAnnotation(data.id, times)
      } else if (data?.kind === 'structure' && data.id) {
        updateStructure(data.id, times)
      }
    })

    regions.on('region-clicked', (region, e) => {
      e.stopPropagation()
      activate(regionKey(region))
      region.play(true)
    })
    ws.on('interaction', () => activate(null))

    ws.on('play', () => setIsPlaying(true))
    ws.on('pause', () => setIsPlaying(false))
    ws.on('finish', () => setIsPlaying(false))
    ws.on('audioprocess', (time) => setCurrentTime(time))
    ws.on('seeking', (time) => setCurrentTime(time))

    const relayout = () => arrangeRegions(ws, regions, activeKeyRef.current)
    ws.on('zoom', relayout)
    ws.on('redrawcomplete', relayout)

    wsRef.current = ws
    regionsRef.current = regions
    setWsInstance(ws)

    return () => {
      // Un disegno rimandato appartiene a questa istanza e si annulla con lei.
      if (redrawTimerRef.current !== null) window.clearTimeout(redrawTimerRef.current)
      redrawTimerRef.current = null
      interactingRef.current = false
      redrawPendingRef.current = false
      latestDrawRef.current = null
      // Prima di togliere l'istanza si chiude un'eventuale selezione a metà, altrimenti il
      // rilascio del puntatore la porterebbe nel progetto che arriva.
      stopDragSelection()
      listeners.abort()
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
      selectionRegionRef.current = null
      activeKeyRef.current = null
      setWsInstance(null)
    }
  }, [audioUrl, setSelection, updateAnnotation, updateStructure])

  // Sincronizza come regioni Wavesurfer annotazioni e sezioni proprie, più le annotazioni degli
  // altri partecipanti della classe, in sola lettura. Dipende dai soli elenchi, così la scrittura
  // dei metadati lascia fermi i riquadri.
  const annotations = project?.annotations
  const structure = project?.structure
  useEffect(() => {
    const regions = regionsRef.current
    // Al cambio di audio questo effetto gira una volta con l'istanza di prima, mentre
    // regionsRef è già quello nuovo. Il disegno aspetta la coppia giusta.
    if (!wsInstance || wsInstance !== wsRef.current || !regions || !annotations || !structure) return
    const items = [...regionItems(annotations, structure), ...remoteItems(remote, colorOf, nicknameOf)]

    const draw = () => {
      // Il disegno vale solo per l'istanza che l'ha chiesto.
      if (regionsRef.current !== regions) return
      programmaticRef.current = true
      try {
        syncRegions(regions, items, wsInstance.getDuration())
      } finally {
        programmaticRef.current = false
      }
      arrangeRegions(wsInstance, regions, activeKeyRef.current)
    }

    latestDrawRef.current = draw
    if (wsInstance.getDuration() > 0) {
      if (interactingRef.current) redrawPendingRef.current = true
      else {
        // Il disegno coi dati nuovi rende superfluo quello rimandato al rilascio.
        if (redrawTimerRef.current !== null) window.clearTimeout(redrawTimerRef.current)
        redrawTimerRef.current = null
        draw()
      }
      return
    }
    // Prima di ready il disegno aspetta l'audio. La funzione restituita da once toglie
    // l'attesa se l'effetto riparte prima, così ne resta una per volta.
    return wsInstance.once('ready', draw)
  }, [wsInstance, annotations, structure, remote, colorOf, nicknameOf])

  // Rimuove la regione di selezione quando lo stato selection è azzerato.
  useEffect(() => {
    if (selection === null && selectionRegionRef.current) {
      selectionRegionRef.current.remove()
      selectionRegionRef.current = null
    }
  }, [selection])

  const togglePlay = () => wsRef.current?.playPause()
  const stop = () => {
    const ws = wsRef.current
    if (!ws) return
    ws.stop()
    setIsPlaying(false)
  }
  const zoom = (delta: number) => {
    const ws = wsRef.current
    if (!ws) return
    const next = Math.max(10, Math.min(500, zoomLevel + delta))
    ws.zoom(next)
    setZoomLevel(next)
  }

  if (!audioUrl) return null

  return (
    <div ref={workbenchRef} className="bg-slate-900/40 border border-slate-800 rounded-xl p-4">
      <div ref={containerRef} className="rounded-lg overflow-hidden bg-slate-950/50 touch-none select-none" />
      <div
        ref={spectrogramRef}
        className="rounded-lg overflow-hidden bg-slate-950/50 mt-2"
        style={{ display: showSpectrogram ? 'block' : 'none' }}
      />
      <NotationOverlay
        ws={wsInstance}
        marks={project?.notation ?? []}
        durationSec={project?.audio.durationSeconds ?? 0}
      />
      <RelationOverlay ws={wsInstance} durationSec={project?.audio.durationSeconds ?? 0} />
      <PhaseOverlay ws={wsInstance} durationSec={project?.audio.durationSeconds ?? 0} />

      <div className="flex flex-wrap items-center gap-3 mt-4 text-sm">
        <button
          onClick={togglePlay}
          className="inline-flex items-center gap-2 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg font-medium transition-colors"
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          {isPlaying ? t('workbench.pause') : t('workbench.play')}
        </button>
        <button
          onClick={stop}
          className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg font-medium transition-colors"
        >
          <Square className="w-4 h-4" />
          {t('workbench.stop')}
        </button>
        <button
          onClick={() => zoom(-20)}
          className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg font-medium transition-colors"
          title={t('workbench.zoomOut')}
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          onClick={() => zoom(20)}
          className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg font-medium transition-colors"
          title={t('workbench.zoomIn')}
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={() => setShowSpectrogram((s) => !s)}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg font-medium transition-colors ${
            showSpectrogram
              ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
              : 'bg-slate-800 hover:bg-slate-700'
          }`}
          title={t('workbench.spectrogram')}
        >
          <Activity className="w-4 h-4" />
          <span className="hidden md:inline">{t('workbench.spectrogram')}</span>
        </button>

        <div className="ml-auto font-mono text-xs text-slate-400 tabular-nums flex items-center gap-4">
          <span>
            {t('workbench.currentTime')}{' '}
            <span className="text-slate-200">{formatTime(currentTime)}</span>
          </span>
          {project && (
            <span className="text-slate-500">
              / {formatTime(project.audio.durationSeconds, false)}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 text-xs text-slate-500 font-mono">
        {selection ? (
          <span>
            {t('workbench.selection')}:{' '}
            <span className="text-emerald-300">
              {formatTime(selection.startSec)} - {formatTime(selection.endSec)}
            </span>
          </span>
        ) : (
          <span>{t('workbench.noSelection')}</span>
        )}
        {(annotations?.length || structure?.length) ? <p className="mt-1">{t(hasTouch() ? 'workbench.regionsHintTouch' : 'workbench.regionsHint')}</p> : null}
      </div>
    </div>
  )
}
