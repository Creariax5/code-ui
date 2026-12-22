import type { ProjectInfo } from '../lib/api';
import { relTime } from '../lib/files';
import { Icon, projectColor } from './ui';

export function Welcome({ projects, onPick, onBrowse, onMenu }: { projects: ProjectInfo[]; onPick: (cwd: string) => void; onBrowse: () => void; onMenu: () => void }) {
  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-surface">
      <header className="pt-safe flex h-14 shrink-0 items-center gap-2 border-b border-line-soft bg-white px-2 nav:hidden">
        <button onClick={onMenu} aria-label="Menu" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="menu" /></button>
        <span className="text-[17px] text-ink-2">Claude <b className="font-medium text-ink">Code</b></span>
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 py-8 sm:py-14">
          <h1 className="text-2xl font-normal sm:text-3xl">Dans quel projet ?</h1>
          <p className="mt-1 text-ink-2">Chaque projet est un dossier du serveur. Claude y lit et y modifie les fichiers.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {projects.filter((p) => p.exists).map((p) => (
              <button key={p.cwd} onClick={() => onPick(p.cwd)} className="flex items-start gap-3 rounded-2xl border border-line bg-white p-4 text-left hover:shadow-card">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white" style={{ background: projectColor(p.name) }}><Icon name="folder" size={20} /></span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate font-mono text-xs text-ink-2">{p.cwd.replace(/^\/home\/deploy/, '~')}</span>
                  <span className="mt-1 block text-xs text-ink-2">{p.sessions} conversation{p.sessions > 1 ? 's' : ''} · {relTime(p.updatedAt)}</span>
                </span>
              </button>
            ))}
          </div>
          <button onClick={onBrowse} className="mt-6 flex w-full items-center gap-3 rounded-2xl border border-dashed border-line bg-white p-4 text-left hover:border-blue hover:shadow-card">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-soft text-blue-dark"><Icon name="newFolder" size={20} /></span>
            <span>
              <span className="block font-medium">Parcourir les dossiers du serveur</span>
              <span className="block text-sm text-ink-2">Choisis n’importe quel dossier, ou crées-en un nouveau.</span>
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
