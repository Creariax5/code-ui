import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import 'highlight.js/styles/github.css';
import './index.css';
import App from './App';

/** Une erreur de rendu affiche son message au lieu de laisser un écran blanc. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="flex min-h-full items-center justify-center bg-surface p-4">
        <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6">
          <h1 className="text-xl font-medium">Une erreur est survenue</h1>
          <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-[#f1f3f4] p-2 text-xs">{this.state.error.message}</pre>
          <button onClick={() => location.reload()} className="btn btn-primary mt-4">Recharger</button>
        </div>
      </main>
    );
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Boundary><App /></Boundary></StrictMode>);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
