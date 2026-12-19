import { describe, expect, it } from "vitest";
import { createTtlCache, raceWithTimeoutFallback, raceWriteWithOfflineGrace } from "./write-grace";

describe("Firebase Write Grace & Caching Utilities", () => {
  it("resolves 'synced' when write finishes before timeout", async () => {
    const outcome = await raceWriteWithOfflineGrace(
      new Promise((resolve) => setTimeout(resolve, 10)),
      { timeoutMs: 200 },
    );
    expect(outcome).toBe("synced");
  });

  it("propagates fast rejection before timeout without calling onBackgroundError", async () => {
    let bgCalled = false;
    await expect(
      raceWriteWithOfflineGrace(
        new Promise((_, reject) => setTimeout(() => reject(new Error("permission-denied")), 10)),
        {
          timeoutMs: 200,
          onBackgroundError: () => {
            bgCalled = true;
          },
        },
      ),
    ).rejects.toThrow(/permission-denied/);
    expect(bgCalled).toBe(false);
  });

  it("resolves 'queued' on slow stalled write and routes late failure to onBackgroundError", async () => {
    let bgMessage = "";
    const outcome = await raceWriteWithOfflineGrace(
      new Promise((_, reject) => setTimeout(() => reject(new Error("late-network-fail")), 60)),
      {
        timeoutMs: 20,
        onBackgroundError: (err) => {
          bgMessage = err instanceof Error ? err.message : String(err);
        },
      },
    );
    expect(outcome).toBe("queued");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(bgMessage).toBe("late-network-fail");
  });

  it("awaits full promise when bypassGrace is true", async () => {
    const outcome = await raceWriteWithOfflineGrace(
      new Promise((resolve) => setTimeout(resolve, 40)),
      { timeoutMs: 5, bypassGrace: true },
    );
    expect(outcome).toBe("synced");
  });

  it("returns fallbackValue on slow promise without unhandled rejection", async () => {
    const result = await raceWithTimeoutFallback(
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("stalled")), 50)),
      10,
      "fallback",
      false,
    );
    expect(result).toBe("fallback");
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  it("deduplicates concurrent loads in createTtlCache and clears cleanly", async () => {
    const cache = createTtlCache<string>(5_000);
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return `v${loads}`;
    };

    const [a, b] = await Promise.all([cache.getOrLoad(loader), cache.getOrLoad(loader)]);
    expect(a).toBe("v1");
    expect(b).toBe("v1");
    expect(loads).toBe(1);

    expect(cache.peek()).toBe("v1");
    const c = await cache.getOrLoad(loader);
    expect(c).toBe("v1");
    expect(loads).toBe(1);

    cache.clear();
    expect(cache.peek()).toBeNull();
    const d = await cache.getOrLoad(loader);
    expect(d).toBe("v2");
    expect(loads).toBe(2);
  });
});
