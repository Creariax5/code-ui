export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'image'; mediaType: string; data: string }
  | { type: 'note'; text: string }
  | { type: 'compact'; text: string }
  | { type: 'tool'; id: string; name: string; input: unknown; result?: { text: string; isError: boolean } };
export interface Msg { id: string; role: 'user' | 'assistant'; ts: string | null; blocks: Block[] }

export interface SessionInfo {
  id: string; dir: string; cwd: string; project: string; title: string; firstPrompt: string; lastPrompt: string;
  updatedAt: number; messageCount: number; favorite: boolean; archived: boolean; forkOf?: string; snippet?: string;
}
export interface ProjectInfo { cwd: string; name: string; dir: string; sessions: number; favorites: number; updatedAt: number; exists: boolean }
export interface Me { email: string | null; name?: string | null; picture?: string | null }
export interface Attachment { name: string; mime: string; data: string }

export interface FsEntry { name: string; path: string; sessions: number; git: boolean }
export interface FsListing { path: string; parent: string | null; home: string; entries: FsEntry[]; denied: boolean; truncated: boolean }

export interface TemplateInfo { slug: string; title: string; description: string; updatedAt: number; size: number }

export interface SlashCommand { name: string; description: string }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

let onUnauthenticated: () => void = () => {};
export const setUnauthenticatedHandler = (fn: () => void) => { onUnauthenticated = fn; };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers: init?.body ? { 'content-type': 'application/json' } : undefined });
  } catch {
    throw new ApiError(0, 'Serveur injoignable');
  }
  if (res.status === 401 && path !== '/auth/me') onUnauthenticated();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? `Erreur ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export interface FileInfo { path: string; name: string; size: number; mime: string; kind: 'video' | 'audio' | 'image' | 'page' | 'other' }
export const fileUrl = (path: string, download = false) => `/api/file?path=${encodeURIComponent(path)}${download ? '&dl=1' : ''}`;

export const api = {
  fileInfo: (path: string) => request<FileInfo>(`/file/info?path=${encodeURIComponent(path)}`),
  me: () => request<Me>('/auth/me'),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  projects: () => request<{ projects: ProjectInfo[]; running: string[] }>('/projects'),
  createProject: (name: string) => request<{ cwd: string }>('/projects', { method: 'POST', body: JSON.stringify({ name }) }),
  sessions: (q?: string) => request<{ sessions: SessionInfo[]; running: string[] }>(`/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  session: (id: string) => request<{ info: SessionInfo | null; messages: Msg[]; run: { id: string; startedAt: number } | null }>(`/sessions/${id}`),
  promote: (id: string) => request<void>(`/sessions/${id}/promote`, { method: 'POST' }),
  fork: (id: string, messageId: string) => request<{ sessionId: string }>(`/sessions/${id}/fork`, { method: 'POST', body: JSON.stringify({ messageId }) }),
  patch: (id: string, p: { favorite?: boolean; archived?: boolean; title?: string }) => request(`/sessions/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),
  startRun: (b: { cwd: string; sessionId?: string; text: string; files: Attachment[]; model?: string; effort?: string; templates?: string[] }) =>
    request<{ runId: string; sessionId: string }>('/runs', { method: 'POST', body: JSON.stringify(b) }),
  fs: (path?: string, hidden = false) => request<FsListing>(`/fs?${new URLSearchParams({ ...(path ? { path } : {}), hidden: hidden ? '1' : '0' })}`),
  mkdir: (parent: string, name: string) => request<{ path: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ parent, name }) }),
  commands: () => request<{ commands: SlashCommand[] }>('/commands'),
  templates: () => request<{ templates: TemplateInfo[] }>('/templates'),
  template: (slug: string) => request<{ slug: string; content: string }>(`/templates/${slug}`),
  createTemplate: (title: string, content?: string) => request<{ slug: string }>('/templates', { method: 'POST', body: JSON.stringify({ title, content }) }),
  saveTemplate: (slug: string, content: string) => request<void>(`/templates/${slug}`, { method: 'PUT', body: JSON.stringify({ content }) }),
  deleteTemplate: (slug: string) => request<void>(`/templates/${slug}`, { method: 'DELETE' }),
  stop: (runId: string) => request<void>(`/runs/${runId}/stop`, { method: 'POST' }),
};
