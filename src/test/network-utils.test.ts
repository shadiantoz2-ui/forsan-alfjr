import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout, readCachedJson, writeCachedJson } from "@/lib/network-utils";

describe("Network timeout & SWR cache utilities", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("aborts slow fetch requests when timeout elapses", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
            });
          }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const pending = fetchWithTimeout("https://example.test/slow", {}, 250);
      const caught = pending.catch((err) => err);
      await vi.advanceTimersByTimeAsync(260);
      const err = await caught;
      expect(err).toBeInstanceOf(DOMException);
      expect((err as DOMException).name).toBe("TimeoutError");
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves normal fast responses and cleans up timeout", async () => {
    const mockRes = new Response(JSON.stringify({ ok: true }), { status: 200 });
    const fetchMock = vi.fn(async () => mockRes);
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchWithTimeout("https://example.test/fast", {}, 5_000);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("propagates caller abort signal immediately", async () => {
    const callerController = new AbortController();
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted by caller", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const promise = fetchWithTimeout(
      "https://example.test/abort",
      { signal: callerController.signal },
      10_000,
    );
    callerController.abort();
    await expect(promise).rejects.toThrow("Aborted by caller");
  });

  it("reads fresh cached JSON and rejects expired or malformed entries safely", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });

    writeCachedJson("test_key", [{ id: "m1", name: "مسجد النور" }]);
    expect(readCachedJson<Array<{ id: string }>>("test_key", 60_000)).toEqual([
      { id: "m1", name: "مسجد النور" },
    ]);

    // Malformed payload returns null instead of throwing
    store.set("bad_key", "{not-json");
    expect(readCachedJson("bad_key", 60_000)).toBeNull();

    // Expired payload returns null
    store.set("old_key", JSON.stringify({ savedAt: Date.now() - 120_000, data: [1, 2] }));
    expect(readCachedJson("old_key", 60_000)).toBeNull();
  });
});
