// Riquadri delle annotazioni e delle sezioni sulla forma d'onda (plugin Regions di
// Wavesurfer). Il corpo di un riquadro lascia passare il puntatore, così una selezione
// nuova può partire anche sopra un riquadro. Lo si sposta dall'etichetta e lo si
// ridimensiona dai bordi. Le annotazioni hanno etichetta e bordi nella metà alta, le
// sezioni in quella bassa, quindi restano raggiungibili anche con i confini coincidenti.
// Un clic sull'etichetta rende attivo il riquadro e porta i suoi bordi sopra quelli degli
// altri; sugli schermi a tocco sono gli unici che si trascinano. Le etichette stanno sopra
// tutti i bordi, e fra le file alte e quelle basse resta una fascia sempre libera.
// Le annotazioni degli altri partecipanti della classe si leggono soltanto. Le loro etichette
// stanno nelle file sotto quelle proprie, un clic fa ascoltare il riquadro e al passaggio del
// puntatore si leggono per intero, con la nota.
import type RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.js'
import type { Region } from 'wavesurfer.js/dist/plugins/regions.js'
import type { Annotation, StructuralSection } from '../types/annotation'
import type { RemoteAnnotation } from './classeDiff'

type OwnKind = 'annotation' | 'structure'
export type DrawnKind = OwnKind | 'remote'

/** Un'annotazione o una sezione come riquadro da disegnare. */
export interface RegionItem {
  kind: DrawnKind
  id: string
  startSec: number
  endSec: number
  label: string
  color: string
  /** Nota dell'autore di un'annotazione altrui, mostrata al passaggio del puntatore. */
  note?: string
}

/** Dati che il workbench appende a ogni regione del plugin. */
export interface RegionData {
  kind: DrawnKind | 'selection'
  id?: string
  label?: string
  color?: string
  note?: string
  /** Durata del riquadro, conservata quando lo si sposta. */
  lengthSec?: number
  /** Vero per un riquadro nato senza durata, che il plugin disegna come una linea senza bordi. */
  point?: boolean
}

export type TaggedRegion = Region & { data?: RegionData }

export function regionItems(annotations: Annotation[], structure: StructuralSection[]): RegionItem[] {
  return [
    ...annotations.map((a): RegionItem => ({
      kind: 'annotation',
      id: a.id,
      startSec: a.startSec,
      endSec: a.endSec,
      label: a.termLabel,
      color: a.color,
    })),
    ...structure.map((s): RegionItem => ({
      kind: 'structure',
      id: s.id,
      startSec: s.startSec,
      endSec: s.endSec,
      label: s.label,
      color: s.color ?? '#38bdf8',
    })),
  ]
}

/** Annotazioni degli altri partecipanti, col soprannome davanti e il colore dell'autore. */
export function remoteItems(
  remote: RemoteAnnotation[],
  colorOf: (userId: string) => string,
  nicknameOf: (userId: string) => string,
): RegionItem[] {
  return remote.map((ann) => ({
    kind: 'remote',
    id: ann.id,
    startSec: ann.startSec,
    endSec: ann.endSec,
    label: `${nicknameOf(ann.author)}: ${ann.termLabel}`,
    color: colorOf(ann.author),
    note: ann.note || undefined,
  }))
}

/** Chiave stabile di un riquadro, nulla per la selezione e per una regione appena nata. */
export function regionKey(region: TaggedRegion): string | null {
  const data = region.data
  return data && data.kind !== 'selection' ? `${data.kind}:${data.id}` : null
}

export interface LabelSpan {
  /** Bordo sinistro in px sulla forma d'onda. */
  left: number
  width: number
}

export interface LabelPlace {
  row: number
  left: number
}

const LABEL_GAP = 4
/** Inizio di un'etichetta che resta sempre scoperto, largo quanto basta a un dito. */
const LABEL_PEEK = 28
const LABEL_MAX_SHIFT = 160

/** Dispone le etichette in modo che ognuna resti raggiungibile. Ognuna va sulla prima fila
 * libera. Con le file tutte occupate scorre a destra, accanto all'etichetta che finisce prima
 * se è vicina, altrimenti sopra un'altra, di cui lascia scoperto l'inizio. In fondo alla forma
 * d'onda, dove lo spazio finisce, le etichette della fila arretrano. Il risultato segue l'ordine
 * d'ingresso. */
export function arrangeLabels(spans: LabelSpan[], maxRows: number, totalWidth: number): LabelPlace[] {
  const lasts: LabelSpan[] = []
  const rows: number[][] = []
  const places: LabelPlace[] = spans.map(({ left }) => ({ row: 0, left }))
  const order = spans.map((_, i) => i).sort((a, b) => spans[a].left - spans[b].left || a - b)
  for (const i of order) {
    const { left: anchor, width } = spans[i]
    let left = anchor
    let row = lasts.findIndex((last) => last.left + last.width + LABEL_GAP <= anchor)
    if (row === -1 && lasts.length < maxRows) row = lasts.length
    if (row === -1) {
      const beside = lasts.map((last) => last.left + last.width + LABEL_GAP)
      const nearest = Math.min(...beside)
      const fits = nearest - anchor <= LABEL_MAX_SHIFT && nearest + width <= totalWidth
      const over = lasts.map((last) => Math.max(anchor, last.left + LABEL_PEEK))
      const choices = fits ? beside : over
      left = Math.min(...choices)
      row = choices.indexOf(left)
    }
    const end = Math.max(left + width, row < lasts.length ? lasts[row].left + lasts[row].width : 0)
    lasts[row] = { left, width: end - left }
    places[i] = { row, left }
    ;(rows[row] ??= []).push(i)
  }
  for (const row of rows) {
    let limit = totalWidth - LABEL_PEEK
    for (const i of row.reverse()) {
      places[i].left = Math.max(0, Math.min(places[i].left, limit))
      limit = places[i].left - LABEL_PEEK
    }
  }
  return places
}

/** Intervallo di un riquadro spostato, con la sua durata e dentro la registrazione. Serve
 * perché il plugin accorcia un riquadro spinto contro l'inizio o la fine. */
export function moveSpan(
  startSec: number,
  lengthSec: number,
  durationSec: number,
): { startSec: number; endSec: number } {
  const length = Math.min(Math.max(lengthSec, 0), durationSec)
  const start = Math.min(Math.max(startSec, 0), durationSec - length)
  return { startSec: start, endSec: start + length }
}

/** Vero quando c'è uno schermo a tocco, anche accanto a un mouse o a un trackpad. */
export function hasTouch(): boolean {
  return window.matchMedia('(any-pointer: coarse)').matches
}

interface Metrics {
  /** Altezza di un'etichetta in px. */
  label: number
  /** Distanza fra il bordo sinistro del riquadro e la sua etichetta. */
  offset: number
  /** File di etichette per tipo. Stanno nei 120 px della forma d'onda e lasciano al centro
   * una fascia libera per cominciare una selezione. */
  rows: Record<OwnKind, number>
}

const HANDLE_WIDTH = 8
const GRIP_WIDTH = 28
const GRIP_BAR = 6
const ROW_GAP = 2
const LABEL_MAX_WIDTH = 200
const LABEL_FONT_SIZE = 11

// Dal basso, veli dei riquadri, bordi, bordi del riquadro attivo, etichette. Fra due etichette
// sovrapposte sta sopra quella più a destra.
const LAYER = { edge: 2, activeEdge: 3, label: 4 }

/** Un riquadro con una durata si accorcia fino a qui, così conserva i suoi bordi. */
const MIN_LENGTH_SEC = 0.01

function metrics(): Metrics {
  return hasTouch()
    ? { label: 26, offset: 0, rows: { annotation: 2, structure: 1 } }
    : { label: 18, offset: HANDLE_WIDTH, rows: { annotation: 3, structure: 2 } }
}

let measureContext: CanvasRenderingContext2D | null = null

/** Larghezza dell'etichetta, misurata sul testo perché il plugin attacca le regioni alla
 * pagina solo quando sono visibili. */
function labelWidth(text: string): number {
  measureContext ??= document.createElement('canvas').getContext('2d')
  if (!measureContext) return LABEL_MAX_WIDTH
  measureContext.font = `500 ${LABEL_FONT_SIZE}px Inter, system-ui, sans-serif`
  return Math.min(LABEL_MAX_WIDTH, Math.ceil(measureContext.measureText(text).width) + 18)
}

/** Etichetta di un riquadro. Sta dentro un contenitore senza dimensioni, che il plugin può
 * spostare quanto vuole per evitare sovrapposizioni, mentre misure e posizione le decide
 * layoutLabels. Lo stile è in linea perché le regioni vivono in uno shadow DOM. */
function createLabel({ kind, label, color, note }: RegionItem): HTMLElement {
  const box = document.createElement('div')
  const tag = document.createElement('div')
  tag.textContent = label
  tag.title = note ? `${label}\n${note}` : label
  Object.assign(tag.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    padding: '0 6px',
    fontSize: `${LABEL_FONT_SIZE}px`,
    fontWeight: '500',
    borderLeft: `3px solid ${color}`,
    borderRadius: '0 4px 4px 0',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    cursor: kind === 'remote' ? 'pointer' : 'grab',
    pointerEvents: 'auto',
    touchAction: 'none',
    userSelect: 'none',
    webkitUserSelect: 'none',
  })
  box.append(tag)
  return box
}

function labelOf(region: Region): HTMLElement | null {
  const tag = region.content?.firstElementChild
  return tag instanceof HTMLElement ? tag : null
}

/** Trasparenza del riquadro, in coda al colore esadecimale. */
const VEIL: Record<DrawnKind, string> = { annotation: '33', structure: '40', remote: '2e' }

/** Allinea i riquadri agli elenchi del progetto e tocca solo quelli cambiati, così una nota
 * scritta o un riquadro appena spostato lasciano fermi gli altri. */
export function syncRegions(plugin: RegionsPlugin, items: RegionItem[], durationSec: number): void {
  const inside = (sec: number) => Math.min(Math.max(sec, 0), durationSec)
  const drawn = new Map<string, TaggedRegion>()
  for (const region of plugin.getRegions() as TaggedRegion[]) {
    const key = regionKey(region)
    if (!key) continue
    drawn.get(key)?.remove()
    drawn.set(key, region)
  }
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    const region = drawn.get(key)
    const data = region?.data
    const start = inside(item.startSec)
    const end = inside(item.endSec)
    // Il plugin sceglie alla nascita fra un punto senza bordi e un intervallo, e guarda i tempi
    // dentro l'audio. Un intervallo tutto oltre la fine nasce quindi come punto.
    const point = start === end
    drawn.delete(key)
    const sameLook = data?.label === item.label && data?.color === item.color && data?.note === item.note
    if (region && data && sameLook && data.point === point) {
      if (region.start !== start || region.end !== end) region.setOptions({ start, end })
      data.lengthSec = region.end - region.start
      continue
    }
    region?.remove()
    const own = item.kind !== 'remote'
    const created: TaggedRegion = plugin.addRegion({
      start,
      end,
      color: `${item.color}${VEIL[item.kind]}`,
      drag: own,
      resize: own,
      minLength: Math.min(MIN_LENGTH_SEC, end - start),
      content: createLabel(item),
    })
    created.data = {
      kind: item.kind,
      id: item.id,
      label: item.label,
      color: item.color,
      note: item.note,
      lengthSec: created.end - created.start,
      point,
    }
  }
  drawn.forEach((region) => region.remove())
}

type Side = 'left' | 'right'

const OTHER: Record<OwnKind, OwnKind> = { annotation: 'structure', structure: 'annotation' }

/** Bordo nella metà che spetta al tipo. Quello del riquadro attivo arriva fino alle etichette
 * dell'altro tipo, così ha sempre per sé la fascia libera al centro. */
function edgeStyle(side: Side, kind: OwnKind, active: boolean, color: string): Partial<CSSStyleDeclaration> {
  const touch = hasTouch()
  const { label, rows } = metrics()
  const far = active ? `${rows[OTHER[kind]] * (label + ROW_GAP)}px` : '50%'
  const common: Partial<CSSStyleDeclaration> = {
    boxSizing: 'border-box',
    touchAction: 'none',
    pointerEvents: active || !touch ? 'auto' : 'none',
    zIndex: String(active ? LAYER.activeEdge : LAYER.edge),
    height: 'auto',
    top: kind === 'annotation' ? '0' : far,
    bottom: kind === 'annotation' ? far : '0',
  }
  if (!touch || !active) {
    return {
      ...common,
      [side]: '0',
      width: `${HANDLE_WIDTH}px`,
      // In un riquadro stretto i due bordi si dividono lo spazio.
      maxWidth: '50%',
      padding: '0',
      borderStyle: 'solid',
      borderColor: color,
      borderWidth: side === 'left' ? '0 0 0 2px' : '0 2px 0 0',
      background: 'none',
    }
  }
  // Presa per il dito, con una barra sul bordo. Verso l'interno si ferma a metà del riquadro,
  // così in uno stretto le due prese restano separate.
  const inside = `min(${GRIP_WIDTH / 2}px, 50%)`
  const insidePad = `max(0px, ${inside} - ${GRIP_BAR / 2}px)`
  const outsidePad = `calc(${GRIP_WIDTH - GRIP_BAR}px - ${insidePad})`
  return {
    ...common,
    [side]: `calc(${inside} - ${GRIP_WIDTH}px)`,
    width: `${GRIP_WIDTH}px`,
    maxWidth: 'none',
    padding: side === 'left' ? `0 ${insidePad} 0 ${outsidePad}` : `0 ${outsidePad} 0 ${insidePad}`,
    borderWidth: '0',
    background: `${color} content-box`,
  }
}

/** Rende trasparente al puntatore il corpo dei riquadri, evidenzia quello attivo e prepara
 * i bordi.
 *
 * Col mouse il cursore avvisa quando si è su un bordo, quindi si prendono tutti. Col dito i
 * browser agganciano un bersaglio vicino anche a una decina di px, e il bordo di un altro
 * riquadro cambierebbe i tempi sbagliati. Perciò lì si trascinano solo i bordi del riquadro
 * attivo, larghi quanto serve al dito. */
export function dressRegions(regions: TaggedRegion[], activeKey: string | null): void {
  for (const region of regions) {
    const key = regionKey(region)
    const el = region.element
    if (!key || !el) continue
    const kind: OwnKind = region.data?.kind === 'structure' ? 'structure' : 'annotation'
    const color = region.data?.color ?? '#94a3b8'
    const active = key === activeKey
    el.style.pointerEvents = 'none'
    const tag = labelOf(region)
    if (tag) {
      tag.style.background = active ? color : 'rgba(2, 6, 23, 0.78)'
      tag.style.color = active ? '#020617' : '#e2e8f0'
    }
    el.querySelectorAll<HTMLElement>('[part*="region-handle"]').forEach((handle) => {
      const side: Side = handle.getAttribute('part')?.includes('left') ? 'left' : 'right'
      Object.assign(handle.style, edgeStyle(side, kind, active, color))
    })
  }
}

/** Dà misura e posizione alle etichette, le annotazioni dall'alto e le sezioni dal basso.
 * Quelle vicine alla fine restano dentro la forma d'onda. Le annotazioni altrui prendono le file
 * alte lasciate libere dalle proprie, almeno una. Va richiamata a ogni cambio di zoom. */
export function layoutLabels(regions: TaggedRegion[], totalWidth: number, durationSec: number): void {
  if (totalWidth <= 0 || durationSec <= 0) return
  const { label, offset, rows } = metrics()
  /** Dispone le etichette di un tipo a partire da una fila e restituisce la prima dopo le sue. */
  const place = (kind: DrawnKind, edge: 'top' | 'bottom', firstRow: number, maxRows: number): number => {
    const items = regions.flatMap((region) => {
      const tag = region.data?.kind === kind ? labelOf(region) : null
      if (!tag) return []
      const anchor = (region.start / durationSec) * totalWidth
      const width = labelWidth(tag.textContent ?? '')
      return [{ tag, anchor, width, left: Math.max(0, Math.min(anchor + offset, totalWidth - width)) }]
    })
    const places = arrangeLabels(items, maxRows, totalWidth)
    items.forEach(({ tag, anchor, width }, i) => {
      const { row, left } = places[i]
      tag.style.height = `${label}px`
      tag.style.lineHeight = `${label}px`
      tag.style.width = `${Math.min(width, totalWidth - left)}px`
      tag.style.left = `${left - anchor}px`
      tag.style.zIndex = String(LAYER.label + Math.round(left))
      tag.style[edge] = `${(firstRow + row) * (label + ROW_GAP)}px`
    })
    return places.reduce((next, { row }) => Math.max(next, firstRow + row + 1), firstRow)
  }
  const shared = regions.some((region) => region.data?.kind === 'remote')
  const free = place('annotation', 'top', 0, rows.annotation - (shared ? 1 : 0))
  place('remote', 'top', free, rows.annotation - free)
  place('structure', 'bottom', 0, rows.structure)
}
