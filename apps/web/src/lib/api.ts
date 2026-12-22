import { API_URL } from './config';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  retryAfterSeconds?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && rest.body) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (token) {
    reqHeaders.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...rest,
      headers: reqHeaders,
    });
  } catch {
    throw new ApiError(
      0,
      'NetworkError',
      typeof navigator !== 'undefined' && !navigator.onLine
        ? 'You are offline. Please check your internet connection.'
        : 'Cannot reach the Krikbuzz Live API server. Please ensure the backend is running.'
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fallbackMessage =
      res.status >= 500
        ? 'Server error while processing your request. Please try again shortly.'
        : `Request failed (HTTP ${res.status})`;
    throw new ApiError(
      res.status,
      data.error || 'RequestFailed',
      data.message || fallbackMessage,
      data.details,
      data.retryAfterSeconds
    );
  }

  return data as T;
}
