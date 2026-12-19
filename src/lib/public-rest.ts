import firebaseConfig from "../../firebase-applet-config.json";
import { ApiError } from "./api-client";
import {
  BOOTSTRAP_INIT_CACHE_KEY,
  fetchWithTimeout,
  PUBLIC_MOSQUES_CACHE_KEY,
  safeLocalStorageSet,
  writeCachedJson,
} from "./network-utils";
import type { PublicMosqueSummary } from "./types";

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  arrayValue?: {
    values?: Array<{
      mapValue?: {
        fields?: Record<string, FirestoreRestValue>;
      };
    }>;
  };
}

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

export interface PublicMosqueResultsPayload {
  mosque: PublicMosqueSummary;
  open: boolean;
  rows: { full_name: string; days: number }[];
}

function firestoreDbBaseUrl(): string {
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents`;
}

export function parsePublicMosqueSummaryFromRest(
  docObj: FirestoreRestDocument,
): PublicMosqueSummary {
  const parts = (docObj.name ?? "").split("/");
  const docId = parts[parts.length - 1] ?? "";
  const f = docObj.fields ?? {};
  return {
    id: f["id"]?.stringValue ?? docId,
    name: f["name"]?.stringValue ?? "",
    slug: f["slug"]?.stringValue ?? docId,
    logoUrl: f["logoUrl"]?.stringValue ?? "",
    resultsPublic: Boolean(f["resultsPublic"]?.booleanValue),
    createdAt: f["createdAt"]?.timestampValue ?? new Date().toISOString(),
  };
}

async function fetchPublicRestJson<T>(url: string, timeoutMs = 8_000): Promise<T | null> {
  const res = await fetchWithTimeout(url, {}, timeoutMs);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Public REST request failed: ${res.status}`);
  return (await res.json()) as T;
}

export async function listPublicMosquesViaRest(timeoutMs = 8_000): Promise<PublicMosqueSummary[]> {
  const url = `${firestoreDbBaseUrl()}:runQuery`;
  const res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "mosques" }],
          limit: 300,
        },
      }),
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`Public REST query failed: ${res.status}`);
  const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
  const list = rows
    .map((row) => row.document)
    .filter((d): d is FirestoreRestDocument => Boolean(d))
    .map(parsePublicMosqueSummaryFromRest)
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  writeCachedJson(PUBLIC_MOSQUES_CACHE_KEY, list);
  return list;
}

export async function getPublicMosqueViaRest(
  mosqueId: string,
  timeoutMs = 8_000,
): Promise<PublicMosqueSummary> {
  const url = `${firestoreDbBaseUrl()}/mosques/${encodeURIComponent(mosqueId)}`;
  const docObj = await fetchPublicRestJson<FirestoreRestDocument>(url, timeoutMs);
  if (!docObj) throw new ApiError("المسجد غير موجود", 404);
  return parsePublicMosqueSummaryFromRest(docObj);
}

export async function fetchPublicLeaderboardRowsViaRest(
  mosqueId: string,
  timeoutMs = 8_000,
): Promise<{ full_name: string; days: number }[]> {
  const url = `${firestoreDbBaseUrl()}/mosques/${encodeURIComponent(mosqueId)}/public_results/latest`;
  const pubDoc = await fetchPublicRestJson<FirestoreRestDocument>(url, timeoutMs);
  const rawValues = pubDoc?.fields?.["rows"]?.arrayValue?.values ?? [];
  return rawValues.map((entry) => {
    const f = entry.mapValue?.fields;
    return {
      full_name: String(f?.["full_name"]?.stringValue ?? ""),
      days: Number(f?.["days"]?.integerValue ?? f?.["days"]?.doubleValue ?? 0),
    };
  });
}

export async function fetchPublicMosqueResultsViaRest(
  mosqueId: string,
  timeoutMs = 8_000,
  options?: { knownOpen?: boolean },
): Promise<PublicMosqueResultsPayload> {
  const rowsPromise = options?.knownOpen
    ? fetchPublicLeaderboardRowsViaRest(mosqueId, timeoutMs).catch(
        (err) => ({ __err: err }) as const,
      )
    : null;
  const mosque = await getPublicMosqueViaRest(mosqueId, timeoutMs);
  if (!mosque.resultsPublic) {
    return { mosque, open: false, rows: [] };
  }
  const rowsResult = rowsPromise
    ? await rowsPromise
    : await fetchPublicLeaderboardRowsViaRest(mosqueId, timeoutMs);
  if (typeof rowsResult === "object" && rowsResult !== null && "__err" in rowsResult) {
    throw rowsResult.__err;
  }
  return { mosque, open: true, rows: rowsResult };
}

export async function fetchAllPublicMosquesResultsViaRest(
  timeoutMs = 8_000,
  preloadedMosques?: readonly PublicMosqueSummary[],
): Promise<PublicMosqueResultsPayload[]> {
  const mosques = preloadedMosques
    ? [...preloadedMosques]
    : await listPublicMosquesViaRest(timeoutMs);
  return Promise.all(
    mosques.map(async (mosque): Promise<PublicMosqueResultsPayload> => {
      if (!mosque.resultsPublic) {
        return { mosque, open: false, rows: [] };
      }
      try {
        const rows = await fetchPublicLeaderboardRowsViaRest(mosque.id, timeoutMs);
        return { mosque, open: true, rows };
      } catch {
        return { mosque, open: true, rows: [] };
      }
    }),
  );
}

export async function readBootstrapDocViaRest(timeoutMs = 8_000): Promise<{
  initialized: boolean;
  adminUid: string | null;
} | null> {
  const url = `${firestoreDbBaseUrl()}/app_settings/bootstrap`;
  const payload = await fetchPublicRestJson<{
    fields?: {
      initialized?: { booleanValue?: boolean };
      adminUid?: { stringValue?: string };
    };
  }>(url, timeoutMs);
  if (!payload) return null;
  const initialized = Boolean(payload.fields?.initialized?.booleanValue);
  if (initialized) {
    safeLocalStorageSet(BOOTSTRAP_INIT_CACHE_KEY, "1");
  }
  return {
    initialized,
    adminUid: payload.fields?.adminUid?.stringValue ?? null,
  };
}
