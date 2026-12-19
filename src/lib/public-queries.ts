import { queryOptions } from "@tanstack/react-query";
import { ApiError } from "./api-client";
import {
  fetchAllPublicMosquesResultsViaRest,
  fetchPublicMosqueResultsViaRest,
  listPublicMosquesViaRest,
  type PublicMosqueResultsPayload,
} from "./public-rest";
import type { PublicMosqueSummary, StaffSessionUser } from "./types";

export async function listPublicMosquesPublic(): Promise<PublicMosqueSummary[]> {
  try {
    return await listPublicMosquesViaRest();
  } catch {
    const { listPublicMosquesFirestore } = await import("./firebase/firestore-api");
    return listPublicMosquesFirestore();
  }
}

export async function fetchPublicMosqueResultsPublic(
  mosqueId: string,
): Promise<PublicMosqueResultsPayload> {
  try {
    return await fetchPublicMosqueResultsViaRest(mosqueId);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      throw err;
    }
    const { fetchPublicMosqueResultsFirestore } = await import("./firebase/firestore-api");
    return fetchPublicMosqueResultsFirestore(mosqueId);
  }
}

export async function fetchAllPublicMosquesResultsPublic(): Promise<PublicMosqueResultsPayload[]> {
  try {
    return await fetchAllPublicMosquesResultsViaRest();
  } catch {
    const { fetchAllPublicMosquesResultsFirestore } = await import("./firebase/firestore-api");
    return fetchAllPublicMosquesResultsFirestore();
  }
}

export async function fetchSignedInSessionUserLazy(): Promise<StaffSessionUser | null> {
  const { fetchSignedInSessionUser } = await import("./data");
  return fetchSignedInSessionUser();
}

export const publicMosquesPublicQuery = () =>
  queryOptions({
    queryKey: ["mosques"],
    queryFn: (): Promise<PublicMosqueSummary[]> => listPublicMosquesPublic(),
    staleTime: 60_000,
  });

export const publicMosqueResultsPublicQuery = (mosqueId: string) =>
  queryOptions({
    queryKey: ["public-results", mosqueId],
    queryFn: (): Promise<PublicMosqueResultsPayload> => fetchPublicMosqueResultsPublic(mosqueId),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });

export const publicAllMosquesResultsPublicQuery = () =>
  queryOptions({
    queryKey: ["public-results", "__all__"],
    queryFn: (): Promise<PublicMosqueResultsPayload[]> => fetchAllPublicMosquesResultsPublic(),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });
