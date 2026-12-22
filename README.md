# Code UI

Interface web installable (PWA) pour piloter [Claude Code](https://claude.com/claude-code) sur son propre serveur, depuis un ordinateur ou un téléphone.

- Conversations et projets, recherche, favoris, variantes (modifier ou régénérer un message)
- Images, fichiers joints, téléchargement des fichiers créés sur le serveur
- Dictée vocale, notifications push, messages écrits hors connexion
- Extension Chrome/Edge pour laisser Claude agir dans son navigateur

## Attention

Cette application donne accès à Claude Code, donc à la machine qui l'héberge. Une seule adresse Google est autorisée (`ALLOWED_EMAIL`). Ne l'expose qu'en HTTPS, et ne mets `CLAUDE_PERMISSION_MODE=bypassPermissions` que si tu acceptes que Claude exécute n'importe quelle commande sans confirmation.

## Installation

Il faut Node 22 et Claude Code installé et connecté (`claude` puis `/login`).

```bash
cp .env.example .env   # puis remplir
npm install
npm run build
npm start
```

Dans la console Google Cloud, ajouter l'URI de redirection `<PUBLIC_URL>/api/auth/google/callback`.

La dictée vocale demande un service de transcription à part (`STT_URL`, par défaut `http://127.0.0.1:8188`), non inclus ici.

L'extension navigateur se télécharge depuis `<PUBLIC_URL>/api/browser/install` une fois connecté.
