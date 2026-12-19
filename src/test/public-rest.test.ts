import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { BOOTSTRAP_INIT_CACHE_KEY } from "@/lib/network-utils";
import {
  fetchAllPublicMosquesResultsViaRest,
  fetchPublicMosqueResultsViaRest,
  getPublicMosqueViaRest,
  parsePublicMosqueSummaryFromRest,
  readBootstrapDocViaRest,
} from "@/lib/public-rest";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("public-rest helpers", () => {
  it("parses Firestore REST document into PublicMosqueSummary", () => {
    const parsed = parsePublicMosqueSummaryFromRest({
      name: "projects/p/databases/d/documents/mosques/m1",
      fields: {
        name: { stringValue: "مسجد الفرقان" },
        slug: { stringValue: "alfurqan" },
        logoUrl: { stringValue: "https://example.com/logo.png" },
        resultsPublic: { booleanValue: true },
        createdAt: { timestampValue: "2026-01-01T00:00:00Z" },
      },
    });
    expect(parsed).toEqual({
      id: "m1",
      name: "مسجد الفرقان",
      slug: "alfurqan",
      logoUrl: "https://example.com/logo.png",
      resultsPublic: true,
      createdAt: "2026-01-01T00:00:00Z",
    });
  });

  it("throws ApiError(404) when mosque REST doc is missing", async () => {
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 404 })) as typeof fetch;
    await expect(getPublicMosqueViaRest("missing-id")).rejects.toMatchObject({
      status: 404,
    } satisfies Partial<ApiError>);
  });

  it("skips public_results read when closed and fetches leaderboard rows when open", async () => {
    const closedFetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          name: "projects/p/databases/d/documents/mosques/m-closed",
          fields: {
            name: { stringValue: "مسجد مغلق" },
            resultsPublic: { booleanValue: false },
          },
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = closedFetchMock as typeof fetch;

    const closedResult = await fetchPublicMosqueResultsViaRest("m-closed");
    expect(closedFetchMock).toHaveBeenCalledTimes(1);
    expect(closedResult.open).toBe(false);
    expect(closedResult.rows).toEqual([]);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/public_results/latest")) {
        return new Response(
          JSON.stringify({
            fields: {
              rows: {
                arrayValue: {
                  values: [
                    {
                      mapValue: {
                        fields: {
                          full_name: { stringValue: "أنس خالد" },
                          days: { integerValue: "14" },
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          name: "projects/p/databases/d/documents/mosques/m1",
          fields: {
            name: { stringValue: "جامع الغفران" },
            resultsPublic: { booleanValue: true },
          },
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await fetchPublicMosqueResultsViaRest("m1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.open).toBe(true);
    expect(result.mosque.name).toBe("جامع الغفران");
    expect(result.rows).toEqual([{ full_name: "أنس خالد", days: 14 }]);
  });

  it("caches bootstrap initialization state in localStorage when initialized", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            fields: {
              initialized: { booleanValue: true },
              adminUid: { stringValue: "uid-1" },
            },
          }),
          { status: 200 },
        ),
    ) as typeof fetch;

    const doc = await readBootstrapDocViaRest();
    expect(doc).toEqual({ initialized: true, adminUid: "uid-1" });
    expect(localStorage.getItem(BOOTSTRAP_INIT_CACHE_KEY)).toBe("1");
  });

  it("loads open mosque leaderboards and skips closed mosques in fetchAllPublicMosquesResultsViaRest", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/mosques/m-open/public_results/latest")) {
        return new Response(
          JSON.stringify({
            fields: {
              rows: {
                arrayValue: {
                  values: [
                    {
                      mapValue: {
                        fields: {
                          full_name: { stringValue: "أحمد علي" },
                          days: { integerValue: "10" },
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const results = await fetchAllPublicMosquesResultsViaRest(5_000, [
      {
        id: "m-open",
        name: "مسجد النور",
        slug: "alnoor",
        logoUrl: "",
        resultsPublic: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "m-closed",
        name: "مسجد مغلق",
        slug: "closed",
        logoUrl: "",
        resultsPublic: false,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      open: true,
      rows: [{ full_name: "أحمد علي", days: 10 }],
    });
    expect(results[1]).toMatchObject({
      open: false,
      rows: [],
    });
  });
});
