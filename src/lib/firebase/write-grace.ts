export type WriteGraceOutcome = "synced" | "queued";

export type WriteGraceOptions = {
  timeoutMs?: number;
  offlineTimeoutMs?: number;
  bypassGrace?: boolean;
  onBackgroundError?: (err: unknown) => void | Promise<void>;
};

export async function raceWriteWithOfflineGrace(
  writePromise: Promise<unknown>,
  options: WriteGraceOptions = {},
): Promise<WriteGraceOutcome> {
  if (options.bypassGrace) {
    await writePromise;
    return "synced";
  }

  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  const delayMs = isOffline ? (options.offlineTimeoutMs ?? 250) : (options.timeoutMs ?? 1_600);

  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const monitoredWrite = writePromise.then(
    () => {
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return "synced" as const;
    },
    (err: unknown) => {
      if (settled) {
        // Timed out into background grace; handle asynchronously without unhandled rejection.
        if (options.onBackgroundError) {
          void Promise.resolve(options.onBackgroundError(err)).catch(() => {});
        }
        return "queued" as const;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      throw err;
    },
  );

  const timeoutPromise = new Promise<"queued">((resolve) => {
    timer = setTimeout(() => {
      timer = null;
      settled = true;
      resolve("queued");
    }, delayMs);
  });

  return Promise.race([monitoredWrite, timeoutPromise]);
}

export async function raceWithTimeoutFallback<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T,
  bypassTimeout = false,
): Promise<T> {
  if (bypassTimeout) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const guarded = promise.then(
    (res) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return res;
    },
    (err) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      throw err;
    },
  );

  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      timer = null;
      resolve(fallbackValue);
    }, timeoutMs);
  });

  // Prevent unhandled rejection if the underlying promise rejects after timeout wins
  void guarded.catch(() => {});
  return Promise.race([guarded, timeoutPromise]);
}

export type TtlCache<T> = {
  peek: () => T | null;
  getOrLoad: (loader: () => Promise<T>) => Promise<T>;
  clear: () => void;
};

export function createTtlCache<T>(ttlMs: number): TtlCache<T> {
  let cached: { fetchedAt: number; value: T } | null = null;
  let inFlight: Promise<T> | null = null;

  return {
    peek() {
      if (cached && Date.now() - cached.fetchedAt < ttlMs) {
        return cached.value;
      }
      return null;
    },
    async getOrLoad(loader) {
      if (cached && Date.now() - cached.fetchedAt < ttlMs) {
        return cached.value;
      }
      if (inFlight) {
        return inFlight;
      }
      inFlight = loader()
        .then((value) => {
          cached = { fetchedAt: Date.now(), value };
          return value;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
    clear() {
      cached = null;
    },
  };
}
