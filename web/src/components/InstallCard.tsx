import { useState } from 'react';
import type { usePwa } from '../hooks/usePwa';
import { Icon } from './ui';

type Pwa = ReturnType<typeof usePwa>;

/** Installation sur l'écran d'accueil + notifications, en bas de la barre latérale. */
export function InstallCard({ pwa }: { pwa: Pwa }) {
  const [help, setHelp] = useState(false);
  const showInstall = !pwa.standalone;
  // Sur iOS, le push n'existe qu'une fois l'app installée : on l'explique au lieu de masquer l'option.
  const showPush = pwa.pushSupported || (pwa.ios && !pwa.standalone);
  if (!showInstall && !showPush) return null;

  return (
    <div className="mx-3 mb-2 space-y-1 rounded-2xl border border-line-soft bg-surface p-2">
      {showInstall && (
        <>
          <button onClick={() => (pwa.canInstall ? void pwa.install() : setHelp(!help))} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-[13px] hover:bg-white">
            <Icon name="phone" size={20} className="text-blue-dark" />
            <span className="flex-1"><b className="font-medium">Installer l’application</b><span className="block text-xs text-ink-2">Icône sur l’écran d’accueil, plein écran</span></span>
          </button>
          {help && !pwa.canInstall && (
            <ol className="mx-2 mb-1 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-ink-2">
              {pwa.ios ? (
                <>
                  <li>Ouvre cette page dans <b>Safari</b>.</li>
                  <li>Touche le bouton <b>Partager</b> (carré avec une flèche vers le haut).</li>
                  <li>Choisis <b>Sur l’écran d’accueil</b>, puis <b>Ajouter</b>.</li>
                </>
              ) : (
                <>
                  <li>Ouvre le menu du navigateur (trois points).</li>
                  <li>Touche <b>Installer l’application</b> ou <b>Ajouter à l’écran d’accueil</b>.</li>
                </>
              )}
            </ol>
          )}
        </>
      )}
      {showPush && (
        <button
          onClick={() => { if (!pwa.pushSupported) setHelp(true); else if (pwa.pushOn) void pwa.disablePush(); else void pwa.enablePush(); }}
          className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-[13px] hover:bg-white"
          aria-pressed={pwa.pushOn}
        >
          <Icon name="bell" size={20} className={pwa.pushOn ? 'text-blue-dark' : 'text-ink-2'} />
          <span className="flex-1">
            <b className="font-medium">Notifications</b>
            <span className="block text-xs text-ink-2">{pwa.pushOn ? 'Activées : tu es prévenu à la fin d’une réponse' : pwa.pushSupported ? 'Être prévenu à la fin d’une réponse' : 'Installe d’abord l’application (iPhone)'}</span>
          </span>
          <span className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${pwa.pushOn ? 'bg-blue' : 'bg-line'}`} aria-hidden="true"><span className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${pwa.pushOn ? 'translate-x-4' : ''}`} /></span>
        </button>
      )}
      {pwa.pushError && <p role="alert" className="px-2 text-xs text-red-dark">{pwa.pushError}</p>}
    </div>
  );
}
