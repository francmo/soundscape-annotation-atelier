/** Segue un puntatore alla volta, dal momento in cui preme l'elemento a quando si alza, e
 * restituisce una funzione che ne dà l'ultima posizione orizzontale, in px della finestra.
 *
 * Intanto gli eventi degli altri puntatori si fermano qui. Il plugin Regions li mescolerebbe al
 * gesto in corso, e dopo due dita insieme sulla forma d'onda smetterebbe di accettare selezioni. */
export function followSinglePointer(target: HTMLElement, signal: AbortSignal): () => number {
  let pressed: { id: number; type: string } | null = null
  let x = 0
  const options = { capture: true, signal }

  target.addEventListener(
    'pointerdown',
    (e) => {
      // Un nuovo puntatore primario dello stesso tipo vuol dire che il precedente non c'è più.
      if (pressed && !(e.isPrimary && e.pointerType === pressed.type)) {
        e.stopImmediatePropagation()
        return
      }
      pressed = { id: e.pointerId, type: e.pointerType }
      x = e.clientX
    },
    options,
  )

  const onDocument = (e: PointerEvent) => {
    if (!pressed) return
    if (e.pointerId !== pressed.id) e.stopImmediatePropagation()
    else if (e.type === 'pointermove') x = e.clientX
    else if (e.type !== 'pointerout') pressed = null
  }
  for (const type of ['pointermove', 'pointerup', 'pointercancel', 'pointerout'] as const) {
    document.addEventListener(type, onDocument, options)
  }

  return () => x
}
