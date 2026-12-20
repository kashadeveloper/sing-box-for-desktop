import type { ApiRequestLogEntry } from "../../shared/types/api";

export const MAX_API_REQUEST_LOG_ENTRIES = 500;

const entries: ApiRequestLogEntry[] = [];
const requestStarts = new WeakMap<object, number>();
const listeners = new Set<(entry: ApiRequestLogEntry) => void>();
let nextId = 0;

export function markApiRequestStart(request: object): void {
  requestStarts.set(request, performance.now());
}

export function logApiRequest(
  request: { method: string; url: string },
  statusCode: number,
): void {
  const startedAt = requestStarts.get(request);
  requestStarts.delete(request);
  appendApiRequestLog({
    method: request.method,
    path: sanitizeRequestPath(request.url),
    status: statusCode,
    durationMs:
      startedAt === undefined ? 0 : Math.round(performance.now() - startedAt),
  });
}

export function appendApiRequestLog(
  entry: Omit<ApiRequestLogEntry, "id" | "timestamp">,
): void {
  const record: ApiRequestLogEntry = {
    id: ++nextId,
    timestamp: Date.now(),
    ...entry,
  };
  entries.push(record);
  if (entries.length > MAX_API_REQUEST_LOG_ENTRIES) {
    entries.splice(0, entries.length - MAX_API_REQUEST_LOG_ENTRIES);
  }
  for (const listener of listeners) {
    listener(record);
  }
}

export function getApiRequestLog(): ApiRequestLogEntry[] {
  return entries.slice();
}

export function clearApiRequestLog(): void {
  entries.length = 0;
}

export function onApiRequestLog(
  listener: (entry: ApiRequestLogEntry) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function sanitizeRequestPath(url: string): string {
  const queryIndex = url.indexOf("?");
  const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
  return path.length > 512 ? path.slice(0, 512) : path;
}
