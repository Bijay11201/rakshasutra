type RequestInitWithTimeout = RequestInit & { timeoutMs?: number };

export async function fetchWithAuth(input: string, init: RequestInitWithTimeout = {}): Promise<Response> {
  // Attach Authorization header from localStorage and retry once on 401 by refreshing
  const makeHeaders = (): HeadersInit => {
    const headers = new Headers(init.headers as any);
    if (!headers.has('Content-Type') && (init.method || 'GET').toUpperCase() !== 'GET') {
      // Do not force JSON for GET; caller sets when needed
      // headers.set('Content-Type', 'application/json'); // caller decides
    }
    const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  };

  const doFetch = async (): Promise<Response> => {
    const headers = makeHeaders();
    // Support optional timeout
    const controller = new AbortController();
    const userSignal = init.signal;
    const timeout = init.timeoutMs && init.timeoutMs > 0 ? init.timeoutMs : undefined;
    let timer: any;
    try {
      if (userSignal) {
        if (userSignal.aborted) controller.abort();
        else userSignal.addEventListener('abort', () => controller.abort(), { once: true });
      }
      if (timeout) {
        timer = setTimeout(() => controller.abort(), timeout);
      }
      return await fetch(input, { ...init, signal: controller.signal, headers });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  let res = await doFetch();
  if (res.status !== 401) return res;

  // Attempt refresh
  try {
    const refreshRes = await fetch('http://localhost:3001/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    });
    if (refreshRes.ok) {
      const j = await refreshRes.json();
      const newToken = j?.accessToken;
      if (newToken && typeof window !== 'undefined') {
        localStorage.setItem('accessToken', newToken);
      }
      // Retry original request with new token
      res = await doFetch();
    }
  } catch {
    // ignore refresh errors
  }

  return res;
}
