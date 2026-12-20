import type {
  ApiErrorBody,
  AuthResponse,
  CollectionResponse,
  CreateMessageResponse,
  CreateTreeRequest,
  DeleteMessageResponse,
  DeleteTreeRequest,
  ErrorCode,
  MeResponse,
  OpenMessageResponse,
  ReportMessageRequest,
  ReportMessageResponse,
  TreeDetailResponse,
  TreeSummary,
  UpdateTreeRequest,
} from '@gift-tree/core';

export interface ApiErrorPayload {
  code: ErrorCode | 'NETWORK_ERROR';
  message: string;
  field?: string;
  status: number;
}

/** Error thrown by every API helper. `message` is safe to show to the user. */
export class ApiError extends Error {
  readonly code: ApiErrorPayload['code'];
  readonly status: number;
  readonly field: string | undefined;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiError';
    this.code = payload.code;
    this.status = payload.status;
    this.field = payload.field;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  body?: unknown;
  signal?: AbortSignal;
}

const NETWORK_MESSAGE = '网络开小差了，请稍后重试';

function isErrorBody(value: unknown): value is ApiErrorBody {
  if (!value || typeof value !== 'object') return false;
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return false;
  return typeof (error as { code?: unknown }).code === 'string' && typeof (error as { message?: unknown }).message === 'string';
}

/**
 * Thin fetch wrapper for all `/api` calls. Cookies are sent same-origin.
 * Non-2xx responses become ApiError with a user-safe message.
 */
export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  let payload: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: payload,
      credentials: 'same-origin',
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError({ code: 'NETWORK_ERROR', message: NETWORK_MESSAGE, status: 0 });
  }

  let parsed: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (isErrorBody(parsed)) {
      throw new ApiError({
        code: parsed.error.code,
        message: parsed.error.message,
        status: response.status,
        ...(parsed.error.field ? { field: parsed.error.field } : {}),
      });
    }
    const fallback =
      response.status === 413
        ? '内容有点长，请精简后再试'
        : response.status >= 500
          ? '服务暂时开小差了，请稍后再试'
          : '操作没有成功，请稍后再试';
    throw new ApiError({ code: 'INTERNAL_ERROR', message: fallback, status: response.status });
  }

  return parsed as T;
}

export function getErrorMessage(error: unknown, fallback = '操作没有成功，请稍后再试'): string {
  if (error instanceof ApiError) return error.message;
  return fallback;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/* ------------------------------------------------------------------ */
/* Auth helpers shared by the public app and the admin console.        */
/* ------------------------------------------------------------------ */

export function getMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiFetch<MeResponse>('/api/auth/me', { signal });
}

export function login(username: string, password: string): Promise<AuthResponse> {
  return apiFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: { username, password },
  });
}

export function register(username: string, password: string): Promise<AuthResponse> {
  return apiFetch<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: { username, password },
  });
}

export async function logout(): Promise<void> {
  await apiFetch<{ ok: true }>('/api/auth/logout', { method: 'POST' });
}

export function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/auth/change-password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
}

/* ------------------------------------------------------------------ */
/* Trees                                                               */
/* ------------------------------------------------------------------ */

function treePath(shareCode: string): string {
  return `/api/trees/${encodeURIComponent(shareCode)}`;
}

export function getTree(shareCode: string, signal?: AbortSignal): Promise<TreeDetailResponse> {
  return apiFetch<TreeDetailResponse>(treePath(shareCode), { signal });
}

export function createTree(title: string, unlockAt: string): Promise<{ tree: TreeSummary }> {
  const body: CreateTreeRequest = { title, unlockAt };
  return apiFetch<{ tree: TreeSummary }>('/api/trees', { method: 'POST', body });
}

export function updateTree(shareCode: string, title: string): Promise<{ tree: TreeSummary }> {
  const body: UpdateTreeRequest = { title };
  return apiFetch<{ tree: TreeSummary }>(treePath(shareCode), { method: 'PATCH', body });
}

export function deleteTree(shareCode: string, confirmTitle: string): Promise<{ ok: true }> {
  const body: DeleteTreeRequest = { confirmTitle };
  return apiFetch<{ ok: true }>(treePath(shareCode), { method: 'DELETE', body });
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

export interface CreateMessagePayload {
  content: string;
  anonymous: boolean;
  nickname?: string;
  clientRequestId: string;
}

export function createMessage(shareCode: string, payload: CreateMessagePayload): Promise<CreateMessageResponse> {
  return apiFetch<CreateMessageResponse>(`${treePath(shareCode)}/messages`, {
    method: 'POST',
    body: payload,
  });
}

export function openMessage(shareCode: string, messageId: string): Promise<OpenMessageResponse> {
  return apiFetch<OpenMessageResponse>(
    `${treePath(shareCode)}/messages/${encodeURIComponent(messageId)}/open`,
    { method: 'POST' },
  );
}

export function getCollection(shareCode: string): Promise<CollectionResponse> {
  return apiFetch<CollectionResponse>(`${treePath(shareCode)}/collection`);
}

export function deleteMessage(shareCode: string, messageId: string): Promise<DeleteMessageResponse> {
  return apiFetch<DeleteMessageResponse>(
    `${treePath(shareCode)}/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  );
}

export function reportMessage(
  shareCode: string,
  messageId: string,
  payload: ReportMessageRequest,
): Promise<ReportMessageResponse> {
  return apiFetch<ReportMessageResponse>(
    `${treePath(shareCode)}/messages/${encodeURIComponent(messageId)}/report`,
    { method: 'POST', body: payload },
  );
}
