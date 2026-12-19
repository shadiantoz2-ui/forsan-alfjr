export const PUBLIC_MOSQUES_CACHE_KEY = "forsan_public_mosques_v1";
export const BOOTSTRAP_INIT_CACHE_KEY = "forsan_bootstrap_init_v1";
export const PUBLIC_MOSQUES_SW_TTL_MS = 15 * 60_000;

export function safeLocalStorageGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeLocalStorageSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore quota or privacy mode errors */
  }
}

export function safeLocalStorageRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore storage errors */
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 8_000,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort(new DOMException("Request timeout", "TimeoutError"));
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

export function readCachedJson<T>(key: string, maxAgeMs: number): T | null {
  const raw = safeLocalStorageGet(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { savedAt?: unknown; data?: unknown };
    if (typeof parsed.savedAt !== "number" || !("data" in parsed)) return null;
    if (Date.now() - parsed.savedAt > maxAgeMs) return null;
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function writeCachedJson<T>(key: string, data: T): void {
  try {
    safeLocalStorageSet(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    /* ignore serialization/quota errors */
  }
}
