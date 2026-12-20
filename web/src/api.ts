export class APIError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let activeUIBuildHash: string | null = null;

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  const serverBuild = resp.headers.get('X-Proxpanel-UI-Build');
  if (serverBuild) {
    if (activeUIBuildHash === null) {
      activeUIBuildHash = serverBuild;
    } else if (activeUIBuildHash !== serverBuild) {
      activeUIBuildHash = serverBuild;
      window.location.reload();
    }
  }

  if (resp.status === 204) {
    return undefined as T;
  }

  const text = await resp.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON response
    }
  }

  if (!resp.ok) {
    const code = json?.error?.code || `HTTP_${resp.status}`;
    const msg = json?.error?.message || text || `Request failed (${resp.status})`;
    throw new APIError(resp.status, code, msg);
  }
  return json as T;
}
