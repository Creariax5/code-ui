export function LoginScreen({ status }: { status: string | null }) {
  const msg = status === 'forbidden' ? 'Ce compte Google n’est pas autorisé.' : status === 'denied' || status === 'error' ? 'La connexion a échoué, réessaie.' : null;
  return (
    <main className="flex min-h-full items-center justify-center bg-surface p-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-8 text-center">
        <img src="/logo.png" alt="" width="64" height="64" className="mx-auto h-16 w-16 rounded-2xl" />
        <h1 className="mt-4 text-2xl font-normal">Claude Code</h1>
        <p className="mt-1 text-ink-2">Accès privé. Connecte-toi avec ton compte Google.</p>
        {msg && <p role="alert" className="mt-4 rounded-lg bg-[#fce8e6] px-3 py-2 text-sm text-red-dark">{msg}</p>}
        <a href="/api/auth/google/start" className="mt-6 inline-flex h-11 items-center justify-center gap-3 rounded-full border border-line px-6 font-medium text-ink hover:bg-surface">
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.5 17.7 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
            <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
            <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
          </svg>
          Se connecter avec Google
        </a>
      </div>
    </main>
  );
}
