import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Radio, X } from 'lucide-react'
import { useProject } from '../hooks/useProject'
import { useClasse } from '../hooks/useClasse'
import { condivisibili } from '../lib/classeDiff'

interface Props {
  open: boolean
  onClose: () => void
}

/** Finestra della classe d'ascolto condivisa (crea o entra, poi partecipanti e
 * termini usati dalla classe). In Supabase vanno titolo, codice, impronta dell'audio,
 * soprannomi e annotazioni; l'audio resta sul dispositivo. */
export default function ClassePanel({ open, onClose }: Props) {
  if (!open) return null
  // La finestra va nel body con un portale. L'intestazione dell'app ha backdrop-blur, che fa
  // da riferimento agli elementi fixed e la terrebbe nella sua fascia, spostata verso l'alto.
  return createPortal(<ClasseDialog onClose={onClose} />, document.body)
}

function ClasseDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { project } = useProject()
  const classe = useClasse()
  const [title, setTitle] = useState(() => project?.metadata.title || project?.audio.filename || '')
  const [nickname, setNickname] = useState('')
  const [code, setCode] = useState('')

  const field =
    'w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-emerald-500'
  const busy = classe.status === 'connecting'
  // Chiusura e uscita in corso, per evitare il doppio invio.
  const [inCorso, setInCorso] = useState(false)
  const chiudiFinestra = () => {
    classe.clearError()
    onClose()
  }
  const esegui = async (azione: () => Promise<void>) => {
    setInCorso(true)
    try {
      await azione()
    } finally {
      setInCorso(false)
    }
  }
  // Solo le annotazioni che possono diventare righe della classe; le altre restano nel progetto.
  const esistenti = condivisibili(project?.annotations ?? []).length

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm grid place-items-center p-4" onClick={chiudiFinestra}>
      <div
        className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="classe-title"
      >
        <header className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <h2 id="classe-title" className="text-lg font-semibold text-slate-100 flex items-center gap-2">
            <Radio className="w-5 h-5 text-emerald-400" />
            {t('classe.title')}
          </h2>
          <button onClick={chiudiFinestra} className="text-slate-500 hover:text-white" aria-label={t('classe.closeDialog')}>
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="px-5 py-4 space-y-4">
          {classe.error && (
            <p role="alert" className="text-sm text-amber-300 bg-amber-950/40 border border-amber-800 rounded-md px-3 py-2">
              {t(`classe.errors.${classe.error}`)}
            </p>
          )}

          {(classe.status === 'idle' || classe.status === 'connecting') && (
            <>
              <p className="text-sm text-slate-400 leading-relaxed">{t('classe.intro')}</p>

              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t('classe.nickname')}</span>
                <input
                  className={field}
                  value={nickname}
                  maxLength={24}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t('classe.nicknamePlaceholder')}
                  autoComplete="off"
                />
                <span className="block text-xs text-slate-500">{t('classe.nicknameHint')}</span>
              </label>

              <section className="rounded-xl border border-slate-800 p-4 space-y-3">
                <h3 className="text-sm font-semibold text-slate-200">{t('classe.createHeading')}</h3>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t('classe.classTitle')}</span>
                  <input className={field} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <button
                  onClick={() => void classe.create(title, nickname)}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-md text-sm font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                >
                  {busy ? t('classe.connecting') : t('classe.create')}
                </button>
              </section>

              <section className="rounded-xl border border-slate-800 p-4 space-y-3">
                <h3 className="text-sm font-semibold text-slate-200">{t('classe.joinHeading')}</h3>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t('classe.code')}</span>
                  <input
                    className={`${field} font-mono uppercase tracking-[0.3em]`}
                    value={code}
                    maxLength={8}
                    onChange={(e) => setCode(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                  />
                </label>
                <button
                  onClick={() => void classe.join(code, nickname)}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-md text-sm font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 transition-colors"
                >
                  {busy ? t('classe.connecting') : t('classe.join')}
                </button>
                <p className="text-xs text-slate-500">{t('classe.joinHint')}</p>
              </section>

              {esistenti > 0 && (
                <p className="text-xs text-amber-300 leading-relaxed" data-testid="classe-share-existing">
                  {t('classe.shareExisting', { count: esistenti })}
                </p>
              )}
              <p className="text-xs text-slate-500 leading-relaxed">{t('classe.privacy')}</p>
            </>
          )}

          {classe.status === 'active' && classe.info && (
            <>
              {classe.sharePaused && (
                <p role="status" className="text-sm text-amber-300 bg-amber-950/40 border border-amber-800 rounded-md px-3 py-2">
                  {t('classe.audioPaused')}
                </p>
              )}
              {classe.projectChanged && (
                <p role="status" className="text-sm text-amber-300 bg-amber-950/40 border border-amber-800 rounded-md px-3 py-2">
                  {t('classe.projectChanged')}
                </p>
              )}
              {classe.offline && (
                <p role="status" className="text-sm text-amber-300 bg-amber-950/40 border border-amber-800 rounded-md px-3 py-2">
                  {t('classe.offline')}
                </p>
              )}
              <div className="flex items-baseline justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wide text-slate-400">{t('classe.inClass')}</p>
                  <p className="text-slate-100 font-medium truncate">{classe.info.title}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wide text-slate-400">{t('classe.code')}</p>
                  <p
                    className="font-mono text-2xl tracking-[0.3em] text-emerald-300"
                    data-testid="classe-code"
                    data-class-id={classe.info.id}
                  >
                    {classe.info.code}
                  </p>
                </div>
              </div>

              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">
                  {t('classe.members', { count: classe.members.length })}
                </h3>
                <ul className="flex flex-wrap gap-2" data-testid="classe-members">
                  {classe.members.map((m) => (
                    <li
                      key={m.userId}
                      className="inline-flex items-center gap-2 px-2 py-1 rounded-md bg-slate-800 text-sm text-slate-200"
                    >
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: classe.colorOf(m.userId) }} />
                      {m.nickname}
                      {m.userId === classe.me?.userId && <span className="text-xs text-slate-500">({t('classe.you')})</span>}
                      {m.userId === classe.info?.owner && <span className="text-xs text-slate-500">({t('classe.teacher')})</span>}
                    </li>
                  ))}
                </ul>
              </section>

              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">{t('classe.summary')}</h3>
                {classe.summary.length === 0 ? (
                  <p className="text-sm text-slate-500">{t('classe.summaryEmpty')}</p>
                ) : (
                  <table className="w-full text-sm" data-testid="classe-summary">
                    <thead>
                      <tr className="text-left text-xs text-slate-500">
                        <th className="font-normal pb-1">{t('classe.term')}</th>
                        <th className="font-normal pb-1 text-right">{t('classe.people')}</th>
                        <th className="font-normal pb-1 text-right">{t('classe.times')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {classe.summary.slice(0, 12).map((s) => (
                        <tr key={`${s.taxonomy}|${s.termId}`} className="border-t border-slate-800">
                          <td className="py-1 text-slate-200">
                            {s.termLabel} <span className="text-xs text-slate-500">{s.taxonomy}</span>
                          </td>
                          <td className="py-1 text-right text-slate-300">{s.people}</td>
                          <td className="py-1 text-right text-slate-400">{s.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              <p className="text-xs text-slate-500 leading-relaxed">
                {classe.role === 'teacher' ? t('classe.teacherHint') : t('classe.studentHint')}
              </p>
            </>
          )}

          {classe.status === 'closed' &&
            (classe.terminale === 'accessLost' ? (
              !classe.error && <p className="text-sm text-amber-300">{t('classe.errors.accessLost')}</p>
            ) : (
              <p className="text-sm text-slate-300">{t('classe.closed')}</p>
            ))}
        </div>

        <footer className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-800">
          {classe.status === 'active' && classe.role === 'teacher' && (
            <button
              onClick={() => {
                if (window.confirm(t('classe.closeConfirm'))) void esegui(classe.close)
              }}
              disabled={inCorso}
              className="px-3 py-1.5 rounded-md text-sm font-medium bg-rose-700 hover:bg-rose-600 disabled:opacity-50 transition-colors"
            >
              {t('classe.closeClass')}
            </button>
          )}
          {classe.status === 'active' && classe.role === 'student' && (
            <button
              onClick={() => void esegui(classe.leave)}
              disabled={inCorso}
              className="px-3 py-1.5 rounded-md text-sm font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 transition-colors"
            >
              {t('classe.leave')}
            </button>
          )}
          {classe.status === 'closed' && (
            <button
              onClick={() => void classe.leave()}
              className="px-3 py-1.5 rounded-md text-sm font-medium bg-slate-800 hover:bg-slate-700 transition-colors"
            >
              {t('classe.newClass')}
            </button>
          )}
          <button
            onClick={chiudiFinestra}
            className="px-3 py-1.5 rounded-md text-sm font-medium bg-slate-800 hover:bg-slate-700 transition-colors"
          >
            {t('classe.closeDialog')}
          </button>
        </footer>
      </div>
    </div>
  )
}
