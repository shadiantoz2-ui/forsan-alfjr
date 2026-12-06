import type { QueryClient } from "@tanstack/react-query";
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import firebaseConfig from "../../../firebase-applet-config.json";
import { ApiError, apiJson } from "@/lib/api-client";
import { auth, db, handleFirestoreError, OperationType } from "./client";
import {
  clearAuthSessionMetaCache,
  createManagedStaffAuthUser,
  deriveUsernameFromEmail,
  fetchBootstrapAdminUid,
  getFirebaseIdToken,
  getQuickFirebaseIdToken,
  primeMosqueMetaCache,
} from "./auth";
import {
  assistantChatDocId,
  attendanceDocId,
  canDeleteStaffAccount,
  canEditStaffAccount,
  canRoleEnterData,
  computePublicLeaderboard,
  emailDocKey,
  MOSQUE_LIMITS,
  normalizeEmail,
  normalizePastAttendanceDates,
  STAFF_LIMITS,
  TEACHER_ENTRY_BLOCKED_MESSAGE,
  usernameDocKey,
  validateMosqueInput,
  validateStaffAccountInput,
  validateStudentDisplayName,
  type StaffAccount,
  type StaffRole,
} from "./domain";
import { emailToLogin, loginToEmail } from "@/lib/login";
import type {
  AttendanceRow,
  Mosque,
  MosqueDayAttendanceItem,
  MosqueOverviewItem,
  PlatformOverviewResponse,
  PublicMosqueSummary,
  StaffAccountView,
  StaffRecordingItem,
  Student,
} from "@/lib/types";

export const CONCURRENT_WRITE_CHUNK_SIZE = 12;
export const DELETE_BATCH_LIMIT = 5;

const RETRYABLE_CODES = new Set([
  "aborted",
  "unavailable",
  "resource-exhausted",
  "deadline-exceeded",
  "network-request-failed",
]);

function extractErrorCode(err: unknown): string {
  if (typeof err === "object" && err !== null && "code" in err) {
    return String((err as { code?: unknown }).code ?? "").toLowerCase();
  }
  return "";
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = extractErrorCode(err).replace(/^firestore\//, "");
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return code === "permission-denied" || msg.includes("missing or insufficient permissions");
}

async function syncDeleteToDatabase(url: string, body: Record<string, unknown>): Promise<void> {
  const token = (await getQuickFirebaseIdToken()) ?? (await getFirebaseIdToken());
  const headers: Record<string, string> = {
    "X-Skip-Firestore-Sync": "1",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  try {
    await apiJson(url, {
      method: "DELETE",
      headers,
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return;
    }
    throw err;
  }
}

async function syncRenameStudentToDatabase(
  mosqueId: string,
  id: string,
  fullName: string,
): Promise<void> {
  const token = (await getQuickFirebaseIdToken()) ?? (await getFirebaseIdToken());
  const headers: Record<string, string> = {
    "X-Skip-Firestore-Sync": "1",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  try {
    await apiJson("/api/students", {
      method: "PATCH",
      headers,
      body: JSON.stringify({ id, mosqueId, fullName }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return;
    }
    throw err;
  }
}

export async function runWithRetry<T>(fn: () => Promise<T>, maxAttempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const code = extractErrorCode(err).replace(/^firestore\//, "");
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const isRetryable =
        RETRYABLE_CODES.has(code) ||
        msg.includes("unavailable") ||
        msg.includes("aborted") ||
        msg.includes("resource-exhausted") ||
        msg.includes("network");
      if (!isRetryable || attempt + 1 >= maxAttempts) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 120);
      await new Promise((resolve) => setTimeout(resolve, 140 * Math.pow(2, attempt) + jitter));
    }
  }
  throw lastError;
}

export async function runInParallelChunks<T>(
  items: readonly T[],
  chunkSize: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += chunkSize) {
    await Promise.all(items.slice(i, i + chunkSize).map((item) => worker(item)));
    if (i + chunkSize < items.length) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === "string" && val) return val;
  return new Date().toISOString();
}

function getCurrentStaffMeta() {
  const user = auth.currentUser;
  if (!user) throw new ApiError("انتهت الجلسة، سجّل الدخول أولاً", 401);
  const email = normalizeEmail(user.email ?? "");
  const name = (user.displayName?.trim() || emailToLogin(email) || "موظف").slice(
    0,
    STAFF_LIMITS.NAME_MAX,
  );
  return { uid: user.uid, email, name };
}

type CallerProfile = {
  uid: string;
  email: string;
  name: string;
  username: string;
  role: StaffRole;
  isPrimaryAdmin: boolean;
  mosqueId: string | null;
};

const PROFILE_CACHE_TTL_MS = 120_000;
const TEACHER_ENTRY_CACHE_TTL_MS = 10_000;

let cachedCallerProfile: { fetchedAt: number; profile: CallerProfile } | null = null;
const teacherEntryCache = new Map<string, { fetchedAt: number; enabled: boolean }>();
const mosqueNameCache = new Map<string, string>();

export function clearFirestoreSessionCache(): void {
  cachedCallerProfile = null;
  teacherEntryCache.clear();
  mosqueNameCache.clear();
}

async function resolveMosqueNameById(mosqueId: string): Promise<string> {
  const cached = mosqueNameCache.get(mosqueId);
  if (cached) return cached;
  try {
    const snap = await getDoc(doc(db, "mosques", mosqueId));
    if (snap.exists()) {
      const name = String(snap.data()["name"] ?? "")
        .trim()
        .slice(0, MOSQUE_LIMITS.NAME_MAX);
      if (name) {
        mosqueNameCache.set(mosqueId, name);
        return name;
      }
    }
  } catch {
    /* optional cached label */
  }
  return "";
}

async function resolveCallerProfile(): Promise<CallerProfile> {
  const meta = getCurrentStaffMeta();
  if (
    cachedCallerProfile &&
    cachedCallerProfile.profile.uid === meta.uid &&
    Date.now() - cachedCallerProfile.fetchedAt < PROFILE_CACHE_TTL_MS
  ) {
    return cachedCallerProfile.profile;
  }
  const snap = await getDoc(doc(db, "staff_profiles", meta.uid));
  if (!snap.exists()) {
    throw new ApiError("انتهت الجلسة، سجّل الدخول أولاً", 401);
  }
  const d = snap.data();
  const role: StaffRole = d["role"] === "admin" ? "admin" : "teacher";
  const isPrimaryAdmin = role === "admin" && d["isPrimaryAdmin"] === true;
  const mosqueId = typeof d["mosqueId"] === "string" && d["mosqueId"] ? d["mosqueId"] : null;
  const email =
    typeof d["email"] === "string" && d["email"] ? normalizeEmail(d["email"]) : meta.email;
  const name =
    typeof d["name"] === "string" && d["name"].trim()
      ? d["name"].trim().slice(0, STAFF_LIMITS.NAME_MAX)
      : meta.name;
  const username =
    typeof d["username"] === "string" && d["username"].trim()
      ? d["username"].trim()
      : deriveUsernameFromEmail(email);
  const profile: CallerProfile = {
    uid: meta.uid,
    email: email.slice(0, STAFF_LIMITS.EMAIL_MAX),
    name,
    username,
    role,
    isPrimaryAdmin,
    mosqueId: isPrimaryAdmin ? null : mosqueId,
  };
  cachedCallerProfile = { fetchedAt: Date.now(), profile };
  return profile;
}

function buildMosqueSlug(name: string, id: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\u0600-\u06ff-]/g, "")
    .slice(0, 50);
  const base = ascii ? `${ascii}-${id.slice(0, 6)}` : `mosque-${id.slice(0, 8)}`;
  return base.slice(0, 120);
}

// --- Public REST fallback helpers ---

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

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

async function fetchPublicRestJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Public REST request failed: ${res.status}`);
  return (await res.json()) as T;
}

function parsePublicMosqueSummaryFromRest(docObj: FirestoreRestDocument): PublicMosqueSummary {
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

// --- Mosques (Directory, CRUD, Overview, Export) ---

export async function listPublicMosquesFirestore(): Promise<PublicMosqueSummary[]> {
  const path = "mosques";
  try {
    const snap = await getDocs(collection(db, "mosques"));
    return snap.docs
      .map((d) => {
        const data = d.data();
        const name = String(data["name"] ?? "");
        const logoUrl = String(data["logoUrl"] ?? "");
        if (name) {
          mosqueNameCache.set(d.id, name);
        }
        primeMosqueMetaCache(d.id, {
          mosqueName: name || null,
          mosqueLogoUrl: logoUrl || null,
        });
        return {
          id: d.id,
          name,
          slug: String(data["slug"] ?? d.id),
          logoUrl,
          resultsPublic: Boolean(data["resultsPublic"]),
          createdAt: toIsoString(data["createdAt"]),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (msg.includes("offline") || msg.includes("unavailable")) {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:runQuery`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: "mosques" }],
            limit: 300,
          },
        }),
      });
      if (!res.ok) throw new Error(`Public REST query failed: ${res.status}`);
      const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
      return rows
        .map((row) => row.document)
        .filter((d): d is FirestoreRestDocument => Boolean(d))
        .map(parsePublicMosqueSummaryFromRest)
        .sort((a, b) => a.name.localeCompare(b.name, "ar"));
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function getPublicMosqueFirestore(mosqueId: string): Promise<PublicMosqueSummary> {
  const path = `mosques/${mosqueId}`;
  try {
    const snap = await getDoc(doc(db, "mosques", mosqueId));
    if (!snap.exists()) {
      throw new ApiError("المسجد غير موجود", 404);
    }
    const data = snap.data();
    return {
      id: snap.id,
      name: String(data["name"] ?? ""),
      slug: String(data["slug"] ?? snap.id),
      logoUrl: String(data["logoUrl"] ?? ""),
      resultsPublic: Boolean(data["resultsPublic"]),
      createdAt: toIsoString(data["createdAt"]),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (msg.includes("offline") || msg.includes("unavailable")) {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents/mosques/${encodeURIComponent(mosqueId)}`;
      const docObj = await fetchPublicRestJson<FirestoreRestDocument>(url);
      if (!docObj) throw new ApiError("المسجد غير موجود", 404);
      return parsePublicMosqueSummaryFromRest(docObj);
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createMosqueFirestore(input: {
  name: string;
  logoUrl?: string;
}): Promise<Mosque> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("إضافة المساجد متاحة للمدير الأساسي فقط", 403);
  }

  const check = validateMosqueInput(input);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const path = "mosques";
  try {
    const existing = await getDocs(
      query(collection(db, "mosques"), where("normalizedName", "==", check.normalizedName)),
    );
    if (!existing.empty) {
      throw new Error(`يوجد مسجد مسجل مسبقاً باسم «${String(existing.docs[0]!.data()["name"])}»`);
    }

    const ref = doc(collection(db, "mosques"));
    const slug = buildMosqueSlug(check.name, ref.id);
    const batch = writeBatch(db);
    batch.set(ref, {
      id: ref.id,
      name: check.name,
      normalizedName: check.normalizedName,
      slug,
      logoUrl: check.logoUrl,
      resultsPublic: false,
      teacherEntryEnabled: true,
      createdByUid: caller.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, "mosques", ref.id, "public_results", "latest"), {
      mosqueId: ref.id,
      results_public: false,
      rows: [],
      updatedAt: serverTimestamp(),
      updatedByUid: caller.uid,
    });
    await runWithRetry(() => batch.commit());

    const nowIso = new Date().toISOString();
    return {
      id: ref.id,
      name: check.name,
      slug,
      logoUrl: check.logoUrl,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    if (err instanceof ApiError || (err instanceof Error && err.message.includes("مسجل مسبقاً"))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMosqueFirestore(
  mosqueId: string,
  patch: { name?: string; logoUrl?: string },
): Promise<Mosque> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("تعديل بيانات المسجد متاح للمدير الأساسي فقط", 403);
  }

  const path = `mosques/${mosqueId}`;
  try {
    const snap = await getDoc(doc(db, "mosques", mosqueId));
    if (!snap.exists()) {
      throw new ApiError("المسجد غير موجود", 404);
    }
    const existingData = snap.data();
    const check = validateMosqueInput({
      name: patch.name !== undefined ? patch.name : String(existingData["name"] ?? ""),
      logoUrl: patch.logoUrl !== undefined ? patch.logoUrl : String(existingData["logoUrl"] ?? ""),
    });
    if (!check.ok) {
      throw new Error(check.error);
    }

    const dupSnap = await getDocs(
      query(collection(db, "mosques"), where("normalizedName", "==", check.normalizedName)),
    );
    if (dupSnap.docs.some((d) => d.id !== mosqueId)) {
      throw new Error("يوجد مسجد آخر بهذا الاسم مسبقاً");
    }

    await runWithRetry(() =>
      updateDoc(doc(db, "mosques", mosqueId), {
        name: check.name,
        normalizedName: check.normalizedName,
        logoUrl: check.logoUrl,
        updatedAt: serverTimestamp(),
      }),
    );
    primeMosqueMetaCache(mosqueId, {
      mosqueName: check.name,
      mosqueLogoUrl: check.logoUrl || null,
    });

    const nowIso = new Date().toISOString();
    return {
      id: mosqueId,
      name: check.name,
      slug: String(existingData["slug"] ?? mosqueId),
      logoUrl: check.logoUrl,
      createdAt: toIsoString(existingData["createdAt"]),
      updatedAt: nowIso,
    };
  } catch (err) {
    if (err instanceof ApiError || (err instanceof Error && err.message.includes("مسجد آخر"))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteMosqueFirestore(mosqueId: string): Promise<void> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("حذف المسجد متاح للمدير الأساسي فقط", 403);
  }

  const path = `mosques/${mosqueId}`;
  try {
    const [
      mosqueSnap,
      globalHomeAttSnap,
      globalRecAttSnap,
      attSnap,
      studentsSnap,
      staffSnap,
      primarySnap,
    ] = await Promise.all([
      getDoc(doc(db, "mosques", mosqueId)).catch(() => null),
      getDocs(
        query(collection(db, "global_attendance"), where("home_mosque_id", "==", mosqueId)),
      ).catch((err) => {
        if (isPermissionDeniedError(err)) return null;
        throw err;
      }),
      getDocs(
        query(collection(db, "global_attendance"), where("recorded_mosque_id", "==", mosqueId)),
      ).catch((err) => {
        if (isPermissionDeniedError(err)) return null;
        throw err;
      }),
      getDocs(collection(db, "mosques", mosqueId, "attendance")),
      getDocs(collection(db, "mosques", mosqueId, "students")),
      getDocs(query(collection(db, "staff_accounts"), where("mosqueId", "==", mosqueId))),
      getDocs(query(collection(db, "staff_accounts"), where("isPrimaryAdmin", "==", true))),
    ]);
    const mosqueMeta = mosqueSnap?.exists() ? mosqueSnap.data() : undefined;
    const mosqueName = typeof mosqueMeta?.["name"] === "string" ? mosqueMeta["name"] : "";
    const mosqueSlug = typeof mosqueMeta?.["slug"] === "string" ? mosqueMeta["slug"] : "";

    const globalAttByPath = new Map<
      string,
      typeof globalHomeAttSnap extends null
        ? never
        : NonNullable<typeof globalHomeAttSnap>["docs"][number]
    >();
    for (const snap of [globalHomeAttSnap, globalRecAttSnap]) {
      if (!snap) continue;
      for (const d of snap.docs) {
        globalAttByPath.set(d.ref.path, d);
      }
    }
    const globalAttDocs = Array.from(globalAttByPath.values());

    for (let i = 0; i < globalAttDocs.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const d of globalAttDocs.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(d.ref);
      }
      await runWithRetry(() => batch.commit());
    }

    for (let i = 0; i < attSnap.docs.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const d of attSnap.docs.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(d.ref);
      }
      await runWithRetry(() => batch.commit());
    }

    for (let i = 0; i < studentsSnap.docs.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const d of studentsSnap.docs.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(d.ref);
      }
      await runWithRetry(() => batch.commit());
    }

    for (const staffDoc of staffSnap.docs) {
      const d = staffDoc.data();
      if (d["isPrimaryAdmin"] === true) continue;
      const uid = typeof d["uid"] === "string" ? d["uid"] : "";
      const email = String(d["email"] ?? "");
      const username = String(d["username"] ?? "") || deriveUsernameFromEmail(email);
      const aliasKeys = Array.from(
        new Set(
          [usernameDocKey(username), usernameDocKey(deriveUsernameFromEmail(email))].filter(
            Boolean,
          ),
        ),
      );
      const chatRef = uid ? doc(db, "assistant_chats", assistantChatDocId(uid, mosqueId)) : null;

      const [profileSnap, aliasSnaps, chatSnap] = await Promise.all([
        uid && uid !== caller.uid ? getDoc(doc(db, "staff_profiles", uid)).catch(() => null) : null,
        Promise.all(aliasKeys.map((k) => getDoc(doc(db, "login_aliases", k)).catch(() => null))),
        chatRef ? getDoc(chatRef).catch(() => null) : null,
      ]);

      const batch = writeBatch(db);
      batch.delete(staffDoc.ref);
      if (profileSnap?.exists()) {
        batch.delete(profileSnap.ref);
      }
      for (const aliasSnap of aliasSnaps) {
        if (aliasSnap?.exists()) {
          batch.delete(aliasSnap.ref);
        }
      }
      if (chatSnap?.exists() && chatRef) {
        batch.delete(chatRef);
      }
      await runWithRetry(() => batch.commit());
    }

    // Delete any primary admin assistant_chats documents scoped to this mosque
    const primaryUids = Array.from(
      new Set([
        caller.uid,
        ...primarySnap.docs.map((p) => String(p.data()["uid"] ?? "")).filter(Boolean),
      ]),
    );
    const primaryChatSnaps = await Promise.all(
      primaryUids.map((uid) =>
        getDoc(doc(db, "assistant_chats", assistantChatDocId(uid, mosqueId))).catch(() => null),
      ),
    );
    const existingPrimaryChats = primaryChatSnaps.filter((s): s is NonNullable<typeof s> =>
      Boolean(s?.exists()),
    );
    for (let i = 0; i < existingPrimaryChats.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const chatSnap of existingPrimaryChats.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(chatSnap.ref);
      }
      await runWithRetry(() => batch.commit());
    }

    const pubSnap = await getDoc(doc(db, "mosques", mosqueId, "public_results", "latest")).catch(
      () => null,
    );
    if (pubSnap?.exists()) {
      await runWithRetry(() => deleteDoc(pubSnap.ref));
    }
    await runWithRetry(() => deleteDoc(doc(db, "mosques", mosqueId)));
    clearAuthSessionMetaCache();
    await syncDeleteToDatabase("/api/mosques", {
      id: mosqueId,
      ...(mosqueName ? { name: mosqueName } : {}),
      ...(mosqueSlug ? { slug: mosqueSlug } : {}),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function getPlatformOverviewForDateFirestore(
  date: string,
): Promise<PlatformOverviewResponse> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("لوحة جميع المساجد متاحة للمدير الأساسي فقط", 403);
  }

  let currentPath = "mosques";
  try {
    const mosquesSnap = await getDocs(collection(db, "mosques"));
    currentPath = "staff_accounts";
    const staffSnap = await getDocs(collection(db, "staff_accounts"));
    currentPath = "global_attendance";
    const dayAttSnap = await getDocs(
      query(collection(db, "global_attendance"), where("attended_on", "==", date)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    const useLegacyAttendance = dayAttSnap === null;
    const dayAttByMosque = new Map<string, MosqueDayAttendanceItem[]>();
    if (dayAttSnap) {
      for (const d of dayAttSnap.docs) {
        const ad = d.data();
        const recMosqueId = String(ad["recorded_mosque_id"] ?? "");
        if (!recMosqueId) continue;
        const homeMosqueId = String(ad["home_mosque_id"] ?? "");
        const homeMosqueName = String(ad["home_mosque_name"] ?? "");
        const list = dayAttByMosque.get(recMosqueId) ?? [];
        list.push({
          id: d.id,
          studentId: String(ad["student_id"] ?? ""),
          studentName: String(ad["student_name"] ?? ""),
          recordedByName: String(ad["recorded_by_name"] ?? "غير معروف"),
          createdAt: toIsoString(ad["createdAt"]),
          ...(homeMosqueId ? { homeMosqueId } : {}),
          ...(homeMosqueName ? { homeMosqueName } : {}),
        });
        dayAttByMosque.set(recMosqueId, list);
      }
    }

    const staffByMosque = new Map<string, { teachers: number; subAdmins: number }>();
    for (const sDoc of staffSnap.docs) {
      const d = sDoc.data();
      const mId = typeof d["mosqueId"] === "string" ? d["mosqueId"] : null;
      if (!mId || d["isPrimaryAdmin"] === true) continue;
      const bucket = staffByMosque.get(mId) ?? { teachers: 0, subAdmins: 0 };
      if (d["role"] === "admin") bucket.subAdmins += 1;
      else bucket.teachers += 1;
      staffByMosque.set(mId, bucket);
    }

    const sortedMosques = mosquesSnap.docs
      .map((d) => ({ id: d.id, data: d.data() }))
      .sort((a, b) =>
        String(a.data["name"] ?? "").localeCompare(String(b.data["name"] ?? ""), "ar"),
      );

    const mosqueItems: MosqueOverviewItem[] = new Array(sortedMosques.length);
    await runInParallelChunks(
      sortedMosques.map((entry, idx) => ({ entry, idx })),
      8,
      async ({ entry, idx }) => {
        currentPath = `mosques/${entry.id}/students`;
        const [countSnap, legacyAttSnap] = await Promise.all([
          getCountFromServer(collection(db, "mosques", entry.id, "students")),
          useLegacyAttendance
            ? getDocs(
                query(
                  collection(db, "mosques", entry.id, "attendance"),
                  where("attended_on", "==", date),
                ),
              )
            : Promise.resolve(null),
        ]);

        const attendanceOnDate = (
          legacyAttSnap
            ? legacyAttSnap.docs.map((d) => {
                const ad = d.data();
                return {
                  id: d.id,
                  studentId: String(ad["student_id"] ?? ""),
                  studentName: String(ad["student_name"] ?? ""),
                  recordedByName: String(ad["recorded_by_name"] ?? "غير معروف"),
                  createdAt: toIsoString(ad["createdAt"]),
                };
              })
            : (dayAttByMosque.get(entry.id) ?? [])
        )
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        const staffCounts = staffByMosque.get(entry.id) ?? { teachers: 0, subAdmins: 0 };
        mosqueItems[idx] = {
          mosque: {
            id: entry.id,
            name: String(entry.data["name"] ?? ""),
            slug: String(entry.data["slug"] ?? entry.id),
            logoUrl: String(entry.data["logoUrl"] ?? ""),
            resultsPublic: Boolean(entry.data["resultsPublic"]),
            teacherEntryEnabled: entry.data["teacherEntryEnabled"] !== false,
            createdAt: toIsoString(entry.data["createdAt"]),
            updatedAt: toIsoString(entry.data["updatedAt"]),
          },
          studentsCount: countSnap.data().count,
          teachersCount: staffCounts.teachers,
          subAdminsCount: staffCounts.subAdmins,
          attendanceCountOnDate: attendanceOnDate.length,
          attendanceOnDate,
        };
      },
    );

    const totals = mosqueItems.reduce(
      (acc, item) => ({
        mosquesCount: acc.mosquesCount + 1,
        studentsCount: acc.studentsCount + item.studentsCount,
        teachersCount: acc.teachersCount + item.teachersCount,
        subAdminsCount: acc.subAdminsCount + item.subAdminsCount,
        attendanceOnDateCount: acc.attendanceOnDateCount + item.attendanceCountOnDate,
      }),
      {
        mosquesCount: 0,
        studentsCount: 0,
        teachersCount: 0,
        subAdminsCount: 0,
        attendanceOnDateCount: 0,
      },
    );

    return { date, totals, mosques: mosqueItems };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, currentPath);
  }
}

export async function exportUnifiedMosquesDatabaseFirestore(): Promise<unknown> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("تصدير قاعدة البيانات الموحدة متاح للمدير الأساسي فقط", 403);
  }

  let currentPath = "mosques";
  try {
    const mosquesSnap = await getDocs(collection(db, "mosques"));
    currentPath = "staff_accounts";
    const staffSnap = await getDocs(collection(db, "staff_accounts"));
    currentPath = "global_attendance";
    const globalAttSnap = await getDocs(collection(db, "global_attendance")).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    const attByHomeMosque = new Map<string, Array<Record<string, unknown>>>();
    if (globalAttSnap) {
      for (const a of globalAttSnap.docs) {
        const ad = a.data();
        const homeId = String(ad["home_mosque_id"] ?? "");
        if (!homeId) continue;
        const bucket = attByHomeMosque.get(homeId) ?? [];
        bucket.push({
          id: a.id,
          student_id: String(ad["student_id"] ?? ""),
          student_name: String(ad["student_name"] ?? ""),
          attended_on: String(ad["attended_on"] ?? ""),
          home_mosque_id: homeId,
          recorded_mosque_id: String(ad["recorded_mosque_id"] ?? homeId),
          recorded_mosque_name: String(ad["recorded_mosque_name"] ?? ""),
          recorded_by_name: String(ad["recorded_by_name"] ?? ""),
          created_at: toIsoString(ad["createdAt"]),
        });
        attByHomeMosque.set(homeId, bucket);
      }
    }

    const staffList = staffSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data["name"] ?? ""),
        username: String(data["username"] ?? ""),
        email: String(data["email"] ?? ""),
        role: data["role"] === "admin" ? "admin" : "teacher",
        isPrimaryAdmin: data["isPrimaryAdmin"] === true,
        mosqueId: typeof data["mosqueId"] === "string" ? data["mosqueId"] : null,
        status: data["status"] === "active" ? "active" : "pending",
        createdAt: toIsoString(data["createdAt"]),
        updatedAt: toIsoString(data["updatedAt"]),
      };
    });

    const mosquesData: Array<Record<string, unknown>> = new Array(mosquesSnap.docs.length);
    await runInParallelChunks(
      mosquesSnap.docs.map((mDoc, idx) => ({ mDoc, idx })),
      3,
      async ({ mDoc, idx }) => {
        const mData = mDoc.data();
        currentPath = `mosques/${mDoc.id}/students`;
        const [studentsSnap, legacyAttSnap] = await Promise.all([
          getDocs(query(collection(db, "mosques", mDoc.id, "students"), orderBy("full_name"))),
          globalAttSnap === null
            ? getDocs(collection(db, "mosques", mDoc.id, "attendance"))
            : Promise.resolve(null),
        ]);

        const attendanceRows = legacyAttSnap
          ? legacyAttSnap.docs.map((a) => {
              const ad = a.data();
              return {
                id: a.id,
                student_id: String(ad["student_id"] ?? ""),
                student_name: String(ad["student_name"] ?? ""),
                attended_on: String(ad["attended_on"] ?? ""),
                home_mosque_id: mDoc.id,
                recorded_mosque_id: mDoc.id,
                recorded_by_name: String(ad["recorded_by_name"] ?? ""),
                created_at: toIsoString(ad["createdAt"]),
              };
            })
          : (attByHomeMosque.get(mDoc.id) ?? []);

        mosquesData[idx] = {
          mosque: {
            id: mDoc.id,
            name: String(mData["name"] ?? ""),
            slug: String(mData["slug"] ?? mDoc.id),
            logoUrl: String(mData["logoUrl"] ?? ""),
            resultsPublic: Boolean(mData["resultsPublic"]),
            teacherEntryEnabled: mData["teacherEntryEnabled"] !== false,
            createdAt: toIsoString(mData["createdAt"]),
            updatedAt: toIsoString(mData["updatedAt"]),
          },
          staff: staffList.filter((s) => s.mosqueId === mDoc.id),
          students: studentsSnap.docs.map((s) => ({
            id: s.id,
            full_name: String(s.data()["full_name"] ?? ""),
            created_at: toIsoString(s.data()["createdAt"]),
          })),
          attendance: attendanceRows,
        };
      },
    );

    return {
      exportedAt: new Date().toISOString(),
      platform: "فرسان الفجر — قاعدة بيانات المساجد الموحدة (Firebase Firestore)",
      primaryAdmins: staffList.filter((s) => s.isPrimaryAdmin),
      mosquesCount: mosquesData.length,
      mosques: mosquesData,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, currentPath);
  }
}

export async function exportMultiMosqueAttendanceFirestore(
  mosqueIds: readonly string[],
  startDate: string,
  endDate: string,
): Promise<Array<{ mosqueName: string; students: Student[]; attendance: AttendanceRow[] }>> {
  const caller = await resolveCallerProfile();
  if (!caller.isPrimaryAdmin) {
    throw new ApiError("تصدير تقارير المساجد متاح للمدير الأساسي فقط", 403);
  }

  const results: Array<{ mosqueName: string; students: Student[]; attendance: AttendanceRow[] }> =
    [];
  await runInParallelChunks(mosqueIds, 4, async (mosqueId) => {
    try {
      const [mosqueSnap, students, attendance] = await Promise.all([
        getDoc(doc(db, "mosques", mosqueId)),
        fetchStudentsFirestore(mosqueId),
        fetchAllAttendanceFirestore(mosqueId, startDate, endDate),
      ]);
      const mosqueName = mosqueSnap.exists()
        ? String(mosqueSnap.data()["name"] ?? mosqueId)
        : mosqueId;
      results.push({ mosqueName, students, attendance });
    } catch {
      // ignore individual mosque failures
    }
  });

  return results.sort((a, b) => a.mosqueName.localeCompare(b.mosqueName, "ar"));
}

// --- Staff Accounts (Scoped Per Mosque) ---

function mapStaffDocToView(
  d: { id: string; data: () => Record<string, unknown> },
  mosqueName: string | null,
  bootstrapAdminUid?: string | null,
): StaffAccountView {
  const data = d.data();
  const email = String(data["email"] ?? "");
  const uid = String(data["uid"] ?? "");
  const isPrimaryAdmin = data["isPrimaryAdmin"] === true;
  const isBootstrapAdmin = Boolean(uid && bootstrapAdminUid && uid === bootstrapAdminUid);
  return {
    id: d.id,
    uid: uid || null,
    name: String(data["name"] ?? ""),
    username: String(data["username"] ?? "") || deriveUsernameFromEmail(email),
    email,
    firebaseLinked: Boolean(uid),
    role: data["role"] === "admin" ? "admin" : "teacher",
    isPrimaryAdmin,
    ...(isPrimaryAdmin ? { isBootstrapAdmin } : {}),
    mosqueId: typeof data["mosqueId"] === "string" ? data["mosqueId"] : null,
    mosqueName,
    createdAt: toIsoString(data["createdAt"]),
    updatedAt: toIsoString(data["updatedAt"]),
  };
}

export async function listPrimaryAdminsFirestore(): Promise<StaffAccountView[]> {
  const path = "staff_accounts";
  try {
    const caller = await resolveCallerProfile();
    if (!caller.isPrimaryAdmin) {
      throw new ApiError("عرض المدراء الأساسيين متاح للمدير الأساسي فقط", 403);
    }
    const [primarySnap, bootstrapAdminUid] = await Promise.all([
      getDocs(query(collection(db, "staff_accounts"), where("isPrimaryAdmin", "==", true))),
      fetchBootstrapAdminUid(),
    ]);
    return primarySnap.docs
      .map((d) => mapStaffDocToView(d, null, bootstrapAdminUid))
      .sort((a, b) => {
        if (Boolean(a.isBootstrapAdmin) !== Boolean(b.isBootstrapAdmin)) {
          return a.isBootstrapAdmin ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "ar");
      });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listStaffAccountsFirestore(mosqueId: string): Promise<StaffAccountView[]> {
  const path = "staff_accounts";
  try {
    const caller = await resolveCallerProfile();
    const [mosqueSnap, mosqueStaffSnap, bootstrapAdminUid] = await Promise.all([
      getDoc(doc(db, "mosques", mosqueId)),
      getDocs(query(collection(db, "staff_accounts"), where("mosqueId", "==", mosqueId))),
      caller.isPrimaryAdmin ? fetchBootstrapAdminUid() : Promise.resolve(null),
    ]);
    const mosqueName = mosqueSnap.exists() ? String(mosqueSnap.data()["name"] ?? "") : null;

    const views = mosqueStaffSnap.docs.map((d) =>
      mapStaffDocToView(d, mosqueName, bootstrapAdminUid),
    );

    if (caller.isPrimaryAdmin) {
      const primarySnap = await getDocs(
        query(collection(db, "staff_accounts"), where("isPrimaryAdmin", "==", true)),
      );
      for (const pDoc of primarySnap.docs) {
        if (!views.some((v) => v.id === pDoc.id)) {
          views.push(mapStaffDocToView(pDoc, null, bootstrapAdminUid));
        }
      }
    }

    return views.sort((a, b) => {
      if (a.isPrimaryAdmin !== b.isPrimaryAdmin) return a.isPrimaryAdmin ? -1 : 1;
      if (Boolean(a.isBootstrapAdmin) !== Boolean(b.isBootstrapAdmin)) {
        return a.isBootstrapAdmin ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "ar");
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

function buildRotatedAuthEmail(username: string): string {
  const slug =
    username
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, 32) || "staff";
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `${slug}.${nonce}@rijal-alfajr.app`.slice(0, STAFF_LIMITS.EMAIL_MAX);
}

async function assertUsernameAvailable(
  username: string,
  mosqueId: string | null,
  options?: {
    excludeAccountId?: string;
    excludeUid?: string;
    isPrimaryCaller?: boolean;
  },
): Promise<void> {
  const aliasKey = usernameDocKey(username);
  if (aliasKey) {
    const aliasSnap = await getDoc(doc(db, "login_aliases", aliasKey)).catch(() => null);
    if (aliasSnap?.exists()) {
      const aliasUid = String(aliasSnap.data()["uid"] ?? "");
      if (!options?.excludeUid || aliasUid !== options.excludeUid) {
        throw new Error("اسم المستخدم مسجّل مسبقاً، اختر اسماً آخر");
      }
    }
  }

  const candidateKey = emailDocKey(loginToEmail(username));
  if (candidateKey && candidateKey !== options?.excludeAccountId) {
    try {
      const existing = await getDoc(doc(db, "staff_accounts", candidateKey));
      if (existing.exists()) {
        throw new Error("اسم المستخدم مسجّل مسبقاً، اختر اسماً آخر");
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("مسجّل مسبقاً")) throw err;
      const code = extractErrorCode(err);
      if (code.includes("permission-denied")) {
        throw new Error("اسم المستخدم هذا مسجّل مسبقاً في النظام");
      }
      handleFirestoreError(err, OperationType.GET, `staff_accounts/${candidateKey}`);
    }
  }

  if (options?.isPrimaryCaller) {
    const sameUsernameSnap = await getDocs(
      query(collection(db, "staff_accounts"), where("username", "==", username)),
    );
    if (sameUsernameSnap.docs.some((d) => d.id !== options?.excludeAccountId)) {
      throw new Error("اسم المستخدم مسجّل مسبقاً، اختر اسماً آخر");
    }
  } else if (mosqueId) {
    const mosqueStaffSnap = await getDocs(
      query(collection(db, "staff_accounts"), where("mosqueId", "==", mosqueId)),
    );
    if (
      mosqueStaffSnap.docs.some(
        (d) =>
          d.id !== options?.excludeAccountId &&
          normalizeEmail(String(d.data()["username"] ?? "")) === username,
      )
    ) {
      throw new Error("اسم المستخدم مسجّل مسبقاً، اختر اسماً آخر");
    }
  }
}

export async function createStaffAccountFirestore(input: {
  mosqueId?: string | null;
  name: string;
  username?: string;
  password?: string;
  role: StaffRole;
  isPrimaryAdmin?: boolean;
  email?: string | null;
}): Promise<StaffAccountView> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("إنشاء الحسابات متاح للمدير فقط", 403);
  }

  const targetIsPrimary = Boolean(input.isPrimaryAdmin);
  const targetMosqueId = targetIsPrimary ? null : input.mosqueId?.trim() || null;

  if (targetIsPrimary) {
    const bootstrapAdminUid = await fetchBootstrapAdminUid();
    if (!caller.isPrimaryAdmin || !bootstrapAdminUid || caller.uid !== bootstrapAdminUid) {
      throw new ApiError("إضافة مدراء أساسيين متاح للحساب الرئيسي فقط", 403);
    }
  } else {
    if (!targetMosqueId) {
      throw new ApiError("اختر المسجد أولاً", 400);
    }
    if (!caller.isPrimaryAdmin && caller.mosqueId !== targetMosqueId) {
      throw new ApiError("لا تملك صلاحية إضافة موظف لمسجد آخر", 403);
    }
  }

  const loginSeed = (input.username ?? input.email ?? "").trim();
  const password = input.password ?? "";
  if (!password.trim()) {
    throw new Error("أدخل كلمة المرور (6 أحرف على الأقل)");
  }

  const validated = validateStaffAccountInput({
    name: input.name,
    username: loginSeed,
    password,
    role: targetIsPrimary ? "admin" : input.role,
    requirePassword: true,
  });
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const finalUsername = validated.username;
  await assertUsernameAvailable(finalUsername, targetMosqueId, {
    isPrimaryCaller: caller.isPrimaryAdmin,
  });

  let actualAuthEmail = validated.email;
  let createdUid = "";
  const status: "pending" | "active" = "active";

  try {
    createdUid = await createManagedStaffAuthUser({
      email: actualAuthEmail,
      password,
      name: validated.name,
    });
  } catch (err) {
    const code = extractErrorCode(err);
    if (code === "auth/email-already-in-use") {
      try {
        actualAuthEmail = buildRotatedAuthEmail(finalUsername);
        createdUid = await createManagedStaffAuthUser({
          email: actualAuthEmail,
          password,
          name: validated.name,
        });
      } catch (retryErr) {
        const retryCode = extractErrorCode(retryErr);
        if (retryCode === "auth/operation-not-allowed") {
          throw new Error(
            "تسجيل الدخول بكلمة المرور غير مفعّل في Firebase؛ فعّل مزود Email/Password من إعدادات Firebase Console",
          );
        }
        if (retryCode === "auth/weak-password") {
          throw new Error("كلمة المرور ضعيفة، استخدم 6 أحرف على الأقل");
        }
        throw new Error("تعذّر إنشاء بيانات الدخول لهذا الحساب");
      }
    } else if (code === "auth/operation-not-allowed") {
      throw new Error(
        "تسجيل الدخول بكلمة المرور غير مفعّل في Firebase؛ فعّل مزود Email/Password من إعدادات Firebase Console",
      );
    } else if (code === "auth/weak-password") {
      throw new Error("كلمة المرور ضعيفة، استخدم 6 أحرف على الأقل");
    } else {
      throw new Error("تعذّر إنشاء بيانات الدخول لهذا الحساب");
    }
  }

  const key = emailDocKey(actualAuthEmail);
  const path = `staff_accounts/${key}`;

  try {
    const mosqueSnap = targetMosqueId ? await getDoc(doc(db, "mosques", targetMosqueId)) : null;
    const mosqueName = mosqueSnap?.exists() ? String(mosqueSnap.data()["name"] ?? "") : null;

    const batch = writeBatch(db);
    batch.set(doc(db, "staff_accounts", key), {
      name: validated.name,
      email: actualAuthEmail,
      username: finalUsername,
      role: validated.role,
      isPrimaryAdmin: targetIsPrimary,
      mosqueId: targetMosqueId,
      uid: createdUid,
      status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: caller.uid,
    });
    if (createdUid) {
      batch.set(doc(db, "staff_profiles", createdUid), {
        uid: createdUid,
        email: actualAuthEmail,
        username: finalUsername,
        name: validated.name,
        role: validated.role,
        isPrimaryAdmin: targetIsPrimary,
        mosqueId: targetMosqueId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, "login_aliases", usernameDocKey(finalUsername)), {
        username: finalUsername,
        authEmail: actualAuthEmail,
        uid: createdUid,
        mosqueId: targetMosqueId,
        isPrimaryAdmin: targetIsPrimary,
        updatedAt: serverTimestamp(),
        updatedByUid: caller.uid,
      });
    }
    await runWithRetry(() => batch.commit());

    const nowIso = new Date().toISOString();
    return {
      id: key,
      uid: createdUid || null,
      name: validated.name,
      username: finalUsername,
      email: actualAuthEmail,
      firebaseLinked: Boolean(createdUid),
      role: validated.role,
      isPrimaryAdmin: targetIsPrimary,
      isBootstrapAdmin: false,
      mosqueId: targetMosqueId,
      mosqueName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStaffAccountFirestore(
  accountId: string,
  patch: { name?: string; username?: string; password?: string; role?: StaffRole },
): Promise<StaffAccountView> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("تعديل الحسابات متاح للمدير فقط", 403);
  }

  const path = `staff_accounts/${accountId}`;
  try {
    const accountSnap = await getDoc(doc(db, "staff_accounts", accountId));
    if (!accountSnap.exists()) {
      throw new ApiError("الحساب غير موجود", 404);
    }
    const data = accountSnap.data();
    const uid = String(data["uid"] ?? "");
    const email = String(data["email"] ?? "");
    const existingUsername = normalizeEmail(
      String(data["username"] ?? "") || deriveUsernameFromEmail(email),
    );
    const isPrimary = data["isPrimaryAdmin"] === true;
    const mosqueId = typeof data["mosqueId"] === "string" ? data["mosqueId"] : null;
    const existingRole: StaffRole = data["role"] === "admin" ? "admin" : "teacher";

    if (!canEditStaffAccount(caller, { role: existingRole, isPrimaryAdmin: isPrimary, mosqueId })) {
      throw new ApiError(
        !caller.isPrimaryAdmin && existingRole !== "teacher"
          ? "المدير الفرعي يمكنه تعديل حسابات المعلمين فقط"
          : "لا تملك صلاحية تعديل هذا الحساب",
        403,
      );
    }

    const nextName = patch.name !== undefined ? patch.name : String(data["name"] ?? "");
    const nextUsername =
      patch.username !== undefined ? normalizeEmail(patch.username) : existingUsername;
    const nextRole: StaffRole = patch.role !== undefined ? patch.role : existingRole;
    const newPassword = patch.password ?? "";
    const hasNewPassword = newPassword.length > 0;

    if (!caller.isPrimaryAdmin && nextRole !== existingRole) {
      throw new ApiError("تغيير الدور متاح للمدير الأساسي فقط", 403);
    }
    if (hasNewPassword && !newPassword.trim()) {
      throw new Error("كلمة المرور يجب أن تكون 6 أحرف على الأقل");
    }

    const validated = validateStaffAccountInput({
      name: nextName,
      username: nextUsername,
      ...(hasNewPassword ? { password: newPassword } : {}),
      role: nextRole,
      requirePassword: hasNewPassword,
    });
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const bootstrapAdminUid = await fetchBootstrapAdminUid();
    const isBootstrapTarget = Boolean(uid && bootstrapAdminUid && uid === bootstrapAdminUid);
    const isSelfTarget = Boolean(uid && uid === caller.uid);
    if (isPrimary) {
      if (validated.role !== "admin") {
        throw new Error("لا يمكن تغيير دور المدير الأساسي");
      }
      if (
        (isBootstrapTarget || isSelfTarget) &&
        (validated.username !== existingUsername || hasNewPassword)
      ) {
        throw new Error("لا يمكن تعديل اسم المستخدم أو كلمة المرور لهذا الحساب من هنا");
      }
    }
    if (isSelfTarget && validated.role !== "admin") {
      throw new Error("لا يمكنك إلغاء صلاحية الإدارة عن حسابك الحالي");
    }

    const usernameChanged = validated.username !== existingUsername;
    if (usernameChanged) {
      await assertUsernameAvailable(validated.username, isPrimary ? null : mosqueId, {
        excludeAccountId: accountId,
        excludeUid: uid,
        isPrimaryCaller: caller.isPrimaryAdmin,
      });
    }

    const oldAliasKey = usernameDocKey(existingUsername);
    const newAliasKey = usernameDocKey(validated.username);
    const targetMosqueId = isPrimary ? null : mosqueId;
    const effectiveRole: StaffRole = isPrimary ? "admin" : validated.role;

    if (hasNewPassword) {
      if (!isPrimary && !targetMosqueId) {
        throw new ApiError("تعذّر تحديث كلمة المرور لحساب غير مرتبط بمسجد", 400);
      }

      const newAuthEmail = buildRotatedAuthEmail(validated.username);
      let newUid = "";
      try {
        newUid = await createManagedStaffAuthUser({
          email: newAuthEmail,
          password: newPassword,
          name: validated.name,
        });
      } catch (authErr) {
        const code = extractErrorCode(authErr);
        if (code === "auth/operation-not-allowed") {
          throw new Error(
            "تسجيل الدخول بكلمة المرور غير مفعّل في Firebase؛ فعّل مزود Email/Password من إعدادات Firebase Console",
          );
        }
        if (code === "auth/weak-password") {
          throw new Error("كلمة المرور ضعيفة، استخدم 6 أحرف على الأقل");
        }
        throw new Error("تعذّر تحديث كلمة المرور لهذا الحساب");
      }

      const newAccountId = emailDocKey(newAuthEmail);
      const [oldProfileSnap, oldAliasSnap] = await Promise.all([
        uid && uid !== newUid ? getDoc(doc(db, "staff_profiles", uid)).catch(() => null) : null,
        usernameChanged && oldAliasKey && oldAliasKey !== newAliasKey
          ? getDoc(doc(db, "login_aliases", oldAliasKey)).catch(() => null)
          : null,
      ]);

      const batch = writeBatch(db);
      batch.set(doc(db, "staff_accounts", newAccountId), {
        name: validated.name,
        email: newAuthEmail,
        username: validated.username,
        role: effectiveRole,
        isPrimaryAdmin: isPrimary,
        mosqueId: targetMosqueId,
        uid: newUid,
        status: "active",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdByUid: caller.uid,
      });
      batch.set(doc(db, "staff_profiles", newUid), {
        uid: newUid,
        email: newAuthEmail,
        username: validated.username,
        name: validated.name,
        role: effectiveRole,
        isPrimaryAdmin: isPrimary,
        mosqueId: targetMosqueId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, "login_aliases", newAliasKey), {
        username: validated.username,
        authEmail: newAuthEmail,
        uid: newUid,
        mosqueId: targetMosqueId,
        isPrimaryAdmin: isPrimary,
        updatedAt: serverTimestamp(),
        updatedByUid: caller.uid,
      });
      batch.delete(doc(db, "staff_accounts", accountId));
      if (oldProfileSnap?.exists()) {
        batch.delete(oldProfileSnap.ref);
      }
      if (oldAliasSnap?.exists()) {
        batch.delete(oldAliasSnap.ref);
      }
      await runWithRetry(() => batch.commit());

      const nowIso = new Date().toISOString();
      return {
        id: newAccountId,
        uid: newUid,
        name: validated.name,
        username: validated.username,
        email: newAuthEmail,
        firebaseLinked: true,
        role: effectiveRole,
        isPrimaryAdmin: isPrimary,
        isBootstrapAdmin: isBootstrapTarget,
        mosqueId: targetMosqueId,
        createdAt: toIsoString(data["createdAt"]),
        updatedAt: nowIso,
      };
    }

    const [profileSnap, oldAliasSnap] = await Promise.all([
      uid ? getDoc(doc(db, "staff_profiles", uid)).catch(() => null) : null,
      usernameChanged && oldAliasKey && oldAliasKey !== newAliasKey
        ? getDoc(doc(db, "login_aliases", oldAliasKey)).catch(() => null)
        : null,
    ]);

    const batch = writeBatch(db);
    batch.update(doc(db, "staff_accounts", accountId), {
      name: validated.name,
      username: validated.username,
      role: effectiveRole,
      updatedAt: serverTimestamp(),
    });
    if (profileSnap?.exists()) {
      batch.update(profileSnap.ref, {
        name: validated.name,
        username: validated.username,
        role: effectiveRole,
        updatedAt: serverTimestamp(),
      });
    }
    if (
      uid &&
      (isPrimary || targetMosqueId) &&
      !isBootstrapTarget &&
      !(isPrimary && isSelfTarget)
    ) {
      batch.set(doc(db, "login_aliases", newAliasKey), {
        username: validated.username,
        authEmail: email,
        uid,
        mosqueId: targetMosqueId,
        isPrimaryAdmin: isPrimary,
        updatedAt: serverTimestamp(),
        updatedByUid: caller.uid,
      });
      if (oldAliasSnap?.exists()) {
        batch.delete(oldAliasSnap.ref);
      }
    }
    await runWithRetry(() => batch.commit());

    const nowIso = new Date().toISOString();
    return {
      id: accountId,
      uid: uid || null,
      name: validated.name,
      username: validated.username,
      email,
      firebaseLinked: Boolean(uid),
      role: effectiveRole,
      isPrimaryAdmin: isPrimary,
      isBootstrapAdmin: isBootstrapTarget,
      mosqueId: targetMosqueId,
      createdAt: toIsoString(data["createdAt"]),
      updatedAt: nowIso,
    };
  } catch (err) {
    if (
      err instanceof ApiError ||
      (err instanceof Error &&
        (err.message.includes("المدير") ||
          err.message.includes("مسجّل") ||
          err.message.includes("كلمة المرور") ||
          err.message.includes("اسم المستخدم") ||
          err.message.includes("الاسم") ||
          err.message.includes("صلاحية") ||
          err.message.includes("الحساب")))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStaffAccountFirestore(accountId: string): Promise<void> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("حذف الحسابات متاح للمدير فقط", 403);
  }

  const path = `staff_accounts/${accountId}`;
  try {
    const [snap, bootstrapAdminUid] = await Promise.all([
      getDoc(doc(db, "staff_accounts", accountId)),
      fetchBootstrapAdminUid(),
    ]);
    if (!snap.exists()) {
      throw new ApiError("الحساب غير موجود", 404);
    }
    const data = snap.data();
    const uid = String(data["uid"] ?? "");
    const email = String(data["email"] ?? "");
    const existingUsername = normalizeEmail(
      String(data["username"] ?? "") || deriveUsernameFromEmail(email),
    );
    const isPrimary = data["isPrimaryAdmin"] === true;
    const mosqueId = typeof data["mosqueId"] === "string" ? data["mosqueId"] : null;
    const existingRole: StaffRole = data["role"] === "admin" ? "admin" : "teacher";
    const isBootstrapTarget = Boolean(uid && bootstrapAdminUid && uid === bootstrapAdminUid);

    if (uid && uid === caller.uid) {
      throw new Error("لا يمكنك حذف حسابك الحالي");
    }
    if (isBootstrapTarget) {
      throw new Error("لا يمكن حذف حساب المدير الأساسي الرئيسي للنظام");
    }
    if (
      !canDeleteStaffAccount(caller, {
        uid,
        role: existingRole,
        isPrimaryAdmin: isPrimary,
        mosqueId,
        isBootstrapAdmin: isBootstrapTarget,
      })
    ) {
      throw new ApiError(
        !caller.isPrimaryAdmin && existingRole !== "teacher"
          ? "المدير الفرعي يمكنه حذف حسابات المعلمين فقط"
          : "لا تملك صلاحية حذف هذا الحساب",
        403,
      );
    }

    const profileSnap = uid
      ? await getDoc(doc(db, "staff_profiles", uid)).catch(() => null)
      : caller.isPrimaryAdmin && email
        ? ((
            await getDocs(
              query(collection(db, "staff_profiles"), where("email", "==", normalizeEmail(email))),
            ).catch(() => null)
          )?.docs[0] ?? null)
        : null;
    const effectiveUid = uid || (profileSnap?.exists() ? profileSnap.id : "");

    const profileUsername = profileSnap?.exists()
      ? normalizeEmail(String(profileSnap.data()["username"] ?? ""))
      : "";
    const aliasKeys = Array.from(
      new Set(
        [
          usernameDocKey(existingUsername),
          usernameDocKey(deriveUsernameFromEmail(email)),
          usernameDocKey(profileUsername),
        ].filter(Boolean),
      ),
    );

    const chatKeys: string[] = [];
    if (effectiveUid && mosqueId) {
      chatKeys.push(assistantChatDocId(effectiveUid, mosqueId));
    } else if (effectiveUid && isPrimary) {
      const mosquesSnap = await getDocs(collection(db, "mosques")).catch(() => null);
      if (mosquesSnap) {
        for (const mDoc of mosquesSnap.docs) {
          chatKeys.push(assistantChatDocId(effectiveUid, mDoc.id));
        }
      }
    }

    const [aliasSnaps, chatSnaps] = await Promise.all([
      Promise.all(aliasKeys.map((k) => getDoc(doc(db, "login_aliases", k)).catch(() => null))),
      Promise.all(chatKeys.map((k) => getDoc(doc(db, "assistant_chats", k)).catch(() => null))),
    ]);

    const refsToDelete = new Map<string, ReturnType<typeof doc>>();
    const accountRef = doc(db, "staff_accounts", accountId);
    refsToDelete.set(accountRef.path, accountRef);
    if (profileSnap?.exists()) {
      refsToDelete.set(profileSnap.ref.path, profileSnap.ref);
    }
    for (const aliasSnap of aliasSnaps) {
      if (aliasSnap?.exists()) {
        refsToDelete.set(aliasSnap.ref.path, aliasSnap.ref);
      }
    }
    for (const chatSnap of chatSnaps) {
      if (chatSnap?.exists()) {
        refsToDelete.set(chatSnap.ref.path, chatSnap.ref);
      }
    }

    const allRefs = Array.from(refsToDelete.values());
    for (let i = 0; i < allRefs.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const ref of allRefs.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(ref);
      }
      await runWithRetry(() => batch.commit());
    }
    await syncDeleteToDatabase("/api/staff", {
      id: accountId,
      ...(effectiveUid ? { uid: effectiveUid } : {}),
      ...(email ? { email } : {}),
      ...(existingUsername || profileUsername
        ? { username: existingUsername || profileUsername }
        : {}),
      ...(mosqueId ? { mosqueId } : {}),
    });
  } catch (err) {
    if (
      err instanceof ApiError ||
      (err instanceof Error &&
        (err.message.includes("حسابك") || err.message.includes("المدير الأساسي")))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Settings & Debounced Public Leaderboard Sync ---

async function assertMosqueTeacherEntryAllowed(
  mosqueId: string,
  role: StaffRole,
  qc?: QueryClient,
): Promise<void> {
  if (role === "admin") return;

  const queryCached = qc?.getQueryData<{ teacher_entry_enabled: boolean }>([
    "teacher-entry",
    mosqueId,
  ]);
  if (queryCached) {
    if (!canRoleEnterData(role, queryCached.teacher_entry_enabled)) {
      throw new ApiError(TEACHER_ENTRY_BLOCKED_MESSAGE, 403);
    }
    return;
  }

  const memCached = teacherEntryCache.get(mosqueId);
  if (memCached && Date.now() - memCached.fetchedAt < TEACHER_ENTRY_CACHE_TTL_MS) {
    if (!canRoleEnterData(role, memCached.enabled)) {
      throw new ApiError(TEACHER_ENTRY_BLOCKED_MESSAGE, 403);
    }
    return;
  }

  const settings = await fetchMosqueSettingsFirestore(mosqueId);
  if (!canRoleEnterData(role, settings.teacher_entry_enabled)) {
    throw new ApiError(TEACHER_ENTRY_BLOCKED_MESSAGE, 403);
  }
}

async function verifyTeacherEntryNotBlocked(mosqueId: string, role: StaffRole): Promise<void> {
  if (role === "admin") return;
  teacherEntryCache.delete(mosqueId);
  const settings = await fetchMosqueSettingsFirestore(mosqueId).catch(() => null);
  if (settings && !canRoleEnterData(role, settings.teacher_entry_enabled)) {
    throw new ApiError(TEACHER_ENTRY_BLOCKED_MESSAGE, 403);
  }
}

export async function fetchMosqueSettingsFirestore(
  mosqueId: string,
): Promise<{ results_public: boolean; teacher_entry_enabled: boolean }> {
  const path = `mosques/${mosqueId}`;
  try {
    const snap = await getDoc(doc(db, "mosques", mosqueId));
    if (!snap.exists()) {
      return { results_public: false, teacher_entry_enabled: true };
    }
    const data = snap.data();
    const teacherEnabled = data["teacherEntryEnabled"] !== false;
    teacherEntryCache.set(mosqueId, { fetchedAt: Date.now(), enabled: teacherEnabled });
    return {
      results_public: Boolean(data["resultsPublic"]),
      teacher_entry_enabled: teacherEnabled,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlightSyncs = new Set<string>();
const pendingResyncs = new Set<string>();

async function syncPublicResultsForMosque(mosqueId: string, forcedOpen?: boolean): Promise<void> {
  const existingTimer = syncTimers.get(mosqueId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    syncTimers.delete(mosqueId);
  }
  if (inFlightSyncs.has(mosqueId)) {
    pendingResyncs.add(mosqueId);
    return;
  }
  inFlightSyncs.add(mosqueId);
  try {
    do {
      pendingResyncs.delete(mosqueId);
      const caller = await resolveCallerProfile();
      const mosqueSnap = await getDoc(doc(db, "mosques", mosqueId));
      if (!mosqueSnap.exists()) return;
      const isOpen =
        forcedOpen !== undefined ? forcedOpen : Boolean(mosqueSnap.data()["resultsPublic"]);
      const [students, attendance] = await Promise.all([
        fetchStudentsFirestore(mosqueId),
        fetchAllAttendanceFirestore(mosqueId),
      ]);
      const rows = computePublicLeaderboard(students, attendance);
      await runWithRetry(() =>
        setDoc(doc(db, "mosques", mosqueId, "public_results", "latest"), {
          mosqueId,
          results_public: isOpen,
          rows,
          updatedAt: serverTimestamp(),
          updatedByUid: caller.uid,
        }),
      );
    } while (pendingResyncs.has(mosqueId));
  } catch {
    /* non-blocking background snapshot sync */
  } finally {
    inFlightSyncs.delete(mosqueId);
    pendingResyncs.delete(mosqueId);
  }
}

/** Coalesced, non-blocking public leaderboard sync so concurrent check-ins never contend on a single doc. */
function schedulePublicResultsSync(mosqueId: string): void {
  const existingTimer = syncTimers.get(mosqueId);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    syncTimers.delete(mosqueId);
    void syncPublicResultsForMosque(mosqueId);
  }, 1_500);
  syncTimers.set(mosqueId, timer);
}

export async function setMosqueSettingsFirestore(
  mosqueId: string,
  patch: { results_public?: boolean; teacher_entry_enabled?: boolean },
): Promise<void> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("تعديل الإعدادات متاح للمدير فقط", 403);
  }
  const path = `mosques/${mosqueId}`;
  try {
    const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.results_public !== undefined) {
      updates["resultsPublic"] = patch.results_public;
    }
    if (patch.teacher_entry_enabled !== undefined) {
      updates["teacherEntryEnabled"] = patch.teacher_entry_enabled;
    }
    await runWithRetry(() => updateDoc(doc(db, "mosques", mosqueId), updates));
    if (patch.teacher_entry_enabled !== undefined) {
      teacherEntryCache.set(mosqueId, {
        fetchedAt: Date.now(),
        enabled: patch.teacher_entry_enabled,
      });
    }

    if (patch.results_public !== undefined) {
      await syncPublicResultsForMosque(mosqueId, patch.results_public);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchPublicMosqueResultsFirestore(mosqueId: string): Promise<{
  mosque: PublicMosqueSummary;
  open: boolean;
  rows: { full_name: string; days: number }[];
}> {
  const mosque = await getPublicMosqueFirestore(mosqueId);
  if (!mosque.resultsPublic) {
    return { mosque, open: false, rows: [] };
  }

  const pubPath = `mosques/${mosqueId}/public_results/latest`;
  try {
    const pubSnap = await getDoc(doc(db, "mosques", mosqueId, "public_results", "latest"));
    if (!pubSnap.exists()) {
      return { mosque, open: true, rows: [] };
    }
    const rawRows = pubSnap.data()["rows"];
    const rows = Array.isArray(rawRows)
      ? rawRows.map((r) => ({
          full_name: String((r as { full_name?: unknown })?.full_name ?? ""),
          days: Number((r as { days?: unknown })?.days ?? 0),
        }))
      : [];
    return { mosque, open: true, rows };
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (msg.includes("offline") || msg.includes("unavailable")) {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents/mosques/${encodeURIComponent(mosqueId)}/public_results/latest`;
      const pubDoc = await fetchPublicRestJson<FirestoreRestDocument>(url);
      const rawValues = pubDoc?.fields?.["rows"]?.arrayValue?.values ?? [];
      const rows = rawValues.map((entry) => {
        const f = entry.mapValue?.fields;
        return {
          full_name: String(f?.["full_name"]?.stringValue ?? ""),
          days: Number(f?.["days"]?.integerValue ?? f?.["days"]?.doubleValue ?? 0),
        };
      });
      return { mosque, open: true, rows };
    }
    handleFirestoreError(err, OperationType.GET, pubPath);
  }
}

// --- Students (Affiliated With Home Mosque; Shared Read For Cross-Mosque Check-In) ---

export async function fetchStudentsFirestore(mosqueId: string): Promise<Student[]> {
  const path = `mosques/${mosqueId}/students`;
  try {
    const snap = await getDocs(
      query(collection(db, "mosques", mosqueId, "students"), orderBy("full_name")),
    );
    const homeMosqueName = mosqueNameCache.get(mosqueId) || undefined;
    return snap.docs.map((d) => ({
      id: d.id,
      full_name: String(d.data()["full_name"] ?? ""),
      created_at: toIsoString(d.data()["createdAt"]),
      homeMosqueId: mosqueId,
      ...(homeMosqueName ? { homeMosqueName } : {}),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchSharedStudentsFirestore(
  preferredMosqueId?: string | null,
): Promise<Student[]> {
  let path = "mosques";
  try {
    const mosques = await listPublicMosquesFirestore();
    const collected: Student[] = [];
    await runInParallelChunks(mosques, 8, async (mosque) => {
      try {
        const snap = await getDocs(collection(db, "mosques", mosque.id, "students"));
        for (const d of snap.docs) {
          collected.push({
            id: d.id,
            full_name: String(d.data()["full_name"] ?? ""),
            created_at: toIsoString(d.data()["createdAt"]),
            homeMosqueId: mosque.id,
            homeMosqueName: mosque.name,
          });
        }
      } catch (err) {
        if (isPermissionDeniedError(err) && mosque.id !== preferredMosqueId) {
          return;
        }
        path = `mosques/${mosque.id}/students`;
        throw err;
      }
    });
    return collected.sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function findStudentAcrossMosquesByNormalizedName(
  normalizedName: string,
  preferredMosqueId?: string,
): Promise<{ student: Student; mosqueId: string; mosqueName: string } | null> {
  const mosques = await listPublicMosquesFirestore();
  const ordered = preferredMosqueId
    ? [
        ...mosques.filter((m) => m.id === preferredMosqueId),
        ...mosques.filter((m) => m.id !== preferredMosqueId),
      ]
    : mosques;

  let found: { student: Student; mosqueId: string; mosqueName: string } | null = null;
  await runInParallelChunks(ordered, 8, async (mosque) => {
    if (found) return;
    try {
      const snap = await getDocs(
        query(
          collection(db, "mosques", mosque.id, "students"),
          where("normalized_name", "==", normalizedName),
          limit(1),
        ),
      );
      if (!snap.empty && !found) {
        const first = snap.docs[0]!;
        found = {
          mosqueId: mosque.id,
          mosqueName: mosque.name,
          student: {
            id: first.id,
            full_name: String(first.data()["full_name"] ?? ""),
            created_at: toIsoString(first.data()["createdAt"]),
            homeMosqueId: mosque.id,
            homeMosqueName: mosque.name,
          },
        };
      }
    } catch (err) {
      if (isPermissionDeniedError(err) && mosque.id !== preferredMosqueId) {
        return;
      }
      throw err;
    }
  });
  return found;
}

export async function addStudentFirestore(
  mosqueId: string,
  rawName: string,
): Promise<
  | { status: "invalid" }
  | { status: "duplicate"; existing: string; student: Student | null }
  | { status: "created"; student: Student }
> {
  const { valid, full_name, normalized_name } = validateStudentDisplayName(rawName);
  if (!valid || full_name.split(" ").length < 2) return { status: "invalid" };

  const path = `mosques/${mosqueId}/students`;
  const dupPromise = findStudentAcrossMosquesByNormalizedName(normalized_name, mosqueId);
  dupPromise.catch(() => {});

  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role);

  try {
    const dupMatch = await dupPromise;
    if (dupMatch) {
      return {
        status: "duplicate",
        existing: dupMatch.student.full_name,
        student: dupMatch.student,
      };
    }

    const newRef = doc(collection(db, "mosques", mosqueId, "students"));
    await runWithRetry(() =>
      setDoc(newRef, {
        mosqueId,
        full_name,
        normalized_name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdByUid: caller.uid,
      }),
    );

    const homeMosqueName = await resolveMosqueNameById(mosqueId);
    schedulePublicResultsSync(mosqueId);
    return {
      status: "created",
      student: {
        id: newRef.id,
        full_name,
        created_at: new Date().toISOString(),
        homeMosqueId: mosqueId,
        ...(homeMosqueName ? { homeMosqueName } : {}),
      },
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function addStudentAndRecordAttendanceFirestore(
  qc: QueryClient,
  mosqueId: string,
  rawName: string,
  date: string,
): Promise<
  | { status: "invalid" }
  | { status: "duplicate"; existing: string; student: Student | null }
  | { status: "created"; student: Student; attendanceRecorded: true }
> {
  const { valid, full_name, normalized_name } = validateStudentDisplayName(rawName);
  if (!valid || full_name.split(" ").length < 2) return { status: "invalid" };

  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role, qc);

  const cachedShared = qc.getQueryData<Student[]>(["shared-students"]);
  const cachedMosque = qc.getQueryData<Student[]>(["students", mosqueId]);
  const pool = cachedShared ?? cachedMosque;
  const localMatch = pool?.find(
    (s) => validateStudentDisplayName(s.full_name).normalized_name === normalized_name,
  );
  if (localMatch) {
    return {
      status: "duplicate",
      existing: localMatch.full_name,
      student: localMatch,
    };
  }

  const path = `mosques/${mosqueId}/students`;
  try {
    const dupMatch = await findStudentAcrossMosquesByNormalizedName(normalized_name, mosqueId);
    if (dupMatch) {
      return {
        status: "duplicate",
        existing: dupMatch.student.full_name,
        student: dupMatch.student,
      };
    }

    const mosqueName = await resolveMosqueNameById(mosqueId);
    const studentRef = doc(collection(db, "mosques", mosqueId, "students"));
    const attDocId = attendanceDocId(date, studentRef.id);
    const attRef = doc(db, "global_attendance", attDocId);

    const batch = writeBatch(db);
    batch.set(studentRef, {
      mosqueId,
      full_name,
      normalized_name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: caller.uid,
    });
    batch.set(attRef, {
      student_id: studentRef.id,
      home_mosque_id: mosqueId,
      recorded_mosque_id: mosqueId,
      ...(mosqueName ? { home_mosque_name: mosqueName, recorded_mosque_name: mosqueName } : {}),
      student_name: full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
      attended_on: date,
      recorded_by_uid: caller.uid,
      recorded_by_name: caller.name,
      recorded_by_email: caller.email,
      createdAt: serverTimestamp(),
    });

    try {
      await runWithRetry(() => batch.commit());
    } catch (writeErr) {
      await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
      if (isPermissionDeniedError(writeErr)) {
        let globalUnavailable = false;
        try {
          await getDoc(attRef);
        } catch (probeErr) {
          if (isPermissionDeniedError(probeErr)) {
            globalUnavailable = true;
          }
        }
        if (globalUnavailable) {
          const legacyAttRef = doc(db, "mosques", mosqueId, "attendance", attDocId);
          const legacyBatch = writeBatch(db);
          legacyBatch.set(studentRef, {
            mosqueId,
            full_name,
            normalized_name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdByUid: caller.uid,
          });
          legacyBatch.set(legacyAttRef, {
            mosqueId,
            student_id: studentRef.id,
            student_name: full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
            attended_on: date,
            recorded_by_uid: caller.uid,
            recorded_by_name: caller.name,
            recorded_by_email: caller.email,
            createdAt: serverTimestamp(),
          });
          await runWithRetry(() => legacyBatch.commit());
        } else {
          throw writeErr;
        }
      } else {
        throw writeErr;
      }
    }

    const nowIso = new Date().toISOString();
    const createdStudent: Student = {
      id: studentRef.id,
      full_name,
      created_at: nowIso,
      homeMosqueId: mosqueId,
      ...(mosqueName ? { homeMosqueName: mosqueName } : {}),
    };

    qc.setQueryData<Student[]>(["students", mosqueId], (old) =>
      old && !old.some((s) => s.id === createdStudent.id)
        ? [...old, createdStudent].sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"))
        : old,
    );
    qc.setQueryData<Student[]>(["shared-students"], (old) =>
      old && !old.some((s) => s.id === createdStudent.id)
        ? [...old, createdStudent].sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"))
        : old,
    );
    const hadAttendanceCache = Array.isArray(qc.getQueryData(["attendance", mosqueId, date]));
    if (!hadAttendanceCache) {
      await qc.cancelQueries({ queryKey: ["attendance", mosqueId, date] });
    }
    const createdDayRow: DayRow = {
      id: attDocId,
      student_id: createdStudent.id,
      full_name: createdStudent.full_name,
      created_at: nowIso,
      recorded_by_name: caller.name,
      recorded_by_username: caller.username,
      home_mosque_id: mosqueId,
      ...(mosqueName ? { home_mosque_name: mosqueName } : {}),
    };
    qc.setQueryData<DayRow[]>(["attendance", mosqueId, date], (old) => {
      if (!old) return [createdDayRow];
      return old.some((r) => r.id === attDocId) ? old : [createdDayRow, ...old];
    });
    if (!hadAttendanceCache) {
      void qc.invalidateQueries({ queryKey: ["attendance", mosqueId, date] });
    }

    const hadMineCache = Array.isArray(qc.getQueryData(["my-day-recordings", mosqueId, date]));
    if (!hadMineCache) {
      await qc.cancelQueries({ queryKey: ["my-day-recordings", mosqueId, date] });
    }
    const createdMineRow: StaffRecordingItem = {
      id: attDocId,
      teacherId: caller.uid,
      teacherUsername: caller.username,
      teacherName: caller.name,
      studentId: createdStudent.id,
      studentName: createdStudent.full_name,
      attendedOn: date,
      recordedAt: nowIso,
      homeMosqueId: mosqueId,
      ...(mosqueName ? { homeMosqueName: mosqueName } : {}),
    };
    qc.setQueryData<StaffRecordingItem[]>(["my-day-recordings", mosqueId, date], (old) => {
      if (!old) return [createdMineRow];
      return old.some((r) => r.id === attDocId) ? old : [createdMineRow, ...old];
    });
    if (!hadMineCache) {
      void qc.invalidateQueries({ queryKey: ["my-day-recordings", mosqueId, date] });
    }

    schedulePublicResultsSync(mosqueId);

    return {
      status: "created",
      student: createdStudent,
      attendanceRecorded: true,
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function addStudentsBulkFirestore(
  mosqueId: string,
  rawNames: readonly string[],
): Promise<{ created: Student[]; duplicates: string[] }> {
  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role);

  const path = `mosques/${mosqueId}/students`;
  try {
    const allStudents = await fetchSharedStudentsFirestore(mosqueId);
    const existingMap = new Map<string, Student>();
    for (const s of allStudents) {
      const norm = validateStudentDisplayName(s.full_name).normalized_name;
      if (norm) existingMap.set(norm, s);
    }

    const pending: Array<{
      ref: ReturnType<typeof doc>;
      full_name: string;
      normalized_name: string;
    }> = [];
    const duplicates: string[] = [];

    for (const raw of rawNames) {
      const { valid, full_name, normalized_name } = validateStudentDisplayName(raw);
      if (!valid || full_name.split(" ").length < 2) continue;
      const conflict = existingMap.get(normalized_name);
      if (conflict) {
        const label =
          conflict.homeMosqueId && conflict.homeMosqueId !== mosqueId && conflict.homeMosqueName
            ? `${full_name} (${conflict.homeMosqueName})`
            : full_name;
        duplicates.push(label);
        continue;
      }
      const ref = doc(collection(db, "mosques", mosqueId, "students"));
      existingMap.set(normalized_name, {
        id: ref.id,
        full_name,
        created_at: new Date().toISOString(),
        homeMosqueId: mosqueId,
      });
      pending.push({
        ref,
        full_name,
        normalized_name,
      });
    }

    if (pending.length > 0) {
      await runInParallelChunks(pending, CONCURRENT_WRITE_CHUNK_SIZE, (item) =>
        runWithRetry(() =>
          setDoc(item.ref, {
            mosqueId,
            full_name: item.full_name,
            normalized_name: item.normalized_name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdByUid: caller.uid,
          }),
        ),
      );
      schedulePublicResultsSync(mosqueId);
    }

    const homeMosqueName = await resolveMosqueNameById(mosqueId);
    const nowIso = new Date().toISOString();
    return {
      created: pending.map((p) => ({
        id: p.ref.id,
        full_name: p.full_name,
        created_at: nowIso,
        homeMosqueId: mosqueId,
        ...(homeMosqueName ? { homeMosqueName } : {}),
      })),
      duplicates,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function renameStudentFirestore(
  mosqueId: string,
  id: string,
  rawName: string,
): Promise<
  | { status: "renamed"; full_name: string }
  | { status: "invalid" }
  | { status: "duplicate"; existing: string }
> {
  const { valid, full_name, normalized_name } = validateStudentDisplayName(rawName);
  if (!valid || full_name.split(" ").length < 2) return { status: "invalid" };

  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role);

  const path = `mosques/${mosqueId}/students/${id}`;
  try {
    const dupMatch = await findStudentAcrossMosquesByNormalizedName(normalized_name, mosqueId);
    if (dupMatch && dupMatch.student.id !== id) {
      const label =
        dupMatch.mosqueId !== mosqueId && dupMatch.mosqueName
          ? `${dupMatch.student.full_name} (${dupMatch.mosqueName})`
          : dupMatch.student.full_name;
      return { status: "duplicate", existing: label };
    }

    await runWithRetry(() =>
      updateDoc(doc(db, "mosques", mosqueId, "students", id), {
        full_name,
        normalized_name,
        updatedAt: serverTimestamp(),
      }),
    );
    schedulePublicResultsSync(mosqueId);
    await syncRenameStudentToDatabase(mosqueId, id, full_name).catch(() => {});
    return { status: "renamed", full_name };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStudentFirestore(mosqueId: string, id: string): Promise<void> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("حذف الطلاب متاح للمدير فقط", 403);
  }
  const path = `mosques/${mosqueId}/students/${id}`;
  try {
    const [studentSnap, mosqueSnap, globalHomeAttSnap, globalRecAttSnap, legacyAttSnap] =
      await Promise.all([
        getDoc(doc(db, "mosques", mosqueId, "students", id)).catch(() => null),
        getDoc(doc(db, "mosques", mosqueId)).catch(() => null),
        getDocs(
          query(collection(db, "global_attendance"), where("home_mosque_id", "==", mosqueId)),
        ).catch((err) => {
          if (isPermissionDeniedError(err)) return null;
          throw err;
        }),
        getDocs(
          query(collection(db, "global_attendance"), where("recorded_mosque_id", "==", mosqueId)),
        ).catch((err) => {
          if (isPermissionDeniedError(err)) return null;
          throw err;
        }),
        getDocs(
          query(collection(db, "mosques", mosqueId, "attendance"), where("student_id", "==", id)),
        ),
      ]);
    const studentData = studentSnap?.exists() ? studentSnap.data() : undefined;
    const mosqueMeta = mosqueSnap?.exists() ? mosqueSnap.data() : undefined;
    const fullName = typeof studentData?.["full_name"] === "string" ? studentData["full_name"] : "";
    const mosqueName = typeof mosqueMeta?.["name"] === "string" ? mosqueMeta["name"] : "";
    const mosqueSlug = typeof mosqueMeta?.["slug"] === "string" ? mosqueMeta["slug"] : "";

    const docsByPath = new Map<string, (typeof legacyAttSnap.docs)[number]>();
    for (const snap of [globalHomeAttSnap, globalRecAttSnap]) {
      if (!snap) continue;
      for (const d of snap.docs) {
        if (d.data()["student_id"] === id) {
          docsByPath.set(d.ref.path, d);
        }
      }
    }
    for (const d of legacyAttSnap.docs) {
      docsByPath.set(d.ref.path, d);
    }
    const docsToDelete = Array.from(docsByPath.values());

    for (let i = 0; i < docsToDelete.length; i += DELETE_BATCH_LIMIT) {
      const batch = writeBatch(db);
      for (const attDoc of docsToDelete.slice(i, i + DELETE_BATCH_LIMIT)) {
        batch.delete(attDoc.ref);
      }
      await runWithRetry(() => batch.commit());
    }
    await runWithRetry(() => deleteDoc(doc(db, "mosques", mosqueId, "students", id)));
    await syncPublicResultsForMosque(mosqueId);
    await syncDeleteToDatabase("/api/students", {
      id,
      mosqueId,
      ...(fullName ? { fullName } : {}),
      ...(mosqueName ? { mosqueName } : {}),
      ...(mosqueSlug ? { mosqueSlug } : {}),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Shared Cross-Mosque Attendance (/global_attendance) ---

export type DayRow = {
  id: string;
  student_id: string;
  full_name: string;
  created_at: string;
  recorded_by_name?: string;
  recorded_by_username?: string;
  home_mosque_id?: string;
  home_mosque_name?: string;
};

export async function fetchDayAttendanceFirestore(
  mosqueId: string,
  date: string,
): Promise<DayRow[]> {
  let path = "global_attendance";
  try {
    const snap = await getDocs(
      query(collection(db, "global_attendance"), where("recorded_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    if (snap) {
      return snap.docs
        .filter((d) => String(d.data()["attended_on"] ?? "") === date)
        .map((d) => {
          const data = d.data();
          const email = String(data["recorded_by_email"] ?? "");
          const homeMosqueId = String(data["home_mosque_id"] ?? "");
          const homeMosqueName = String(data["home_mosque_name"] ?? "");
          return {
            id: d.id,
            student_id: String(data["student_id"] ?? ""),
            full_name: String(data["student_name"] ?? ""),
            created_at: toIsoString(data["createdAt"]),
            recorded_by_name: String(data["recorded_by_name"] ?? "غير معروف"),
            ...(email ? { recorded_by_username: deriveUsernameFromEmail(email) } : {}),
            ...(homeMosqueId ? { home_mosque_id: homeMosqueId } : {}),
            ...(homeMosqueName ? { home_mosque_name: homeMosqueName } : {}),
          };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }

    path = `mosques/${mosqueId}/attendance`;
    const legacySnap = await getDocs(
      query(collection(db, "mosques", mosqueId, "attendance"), where("attended_on", "==", date)),
    );
    return legacySnap.docs
      .map((d) => {
        const data = d.data();
        const email = String(data["recorded_by_email"] ?? "");
        return {
          id: d.id,
          student_id: String(data["student_id"] ?? ""),
          full_name: String(data["student_name"] ?? ""),
          created_at: toIsoString(data["createdAt"]),
          recorded_by_name: String(data["recorded_by_name"] ?? "غير معروف"),
          ...(email ? { recorded_by_username: deriveUsernameFromEmail(email) } : {}),
          home_mosque_id: mosqueId,
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchStudentAttendanceFirestore(
  mosqueId: string,
  studentId: string,
): Promise<AttendanceRow[]> {
  let path = "global_attendance";
  try {
    const snap = await getDocs(
      query(collection(db, "global_attendance"), where("home_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    if (snap) {
      return snap.docs
        .filter((d) => String(d.data()["student_id"] ?? "") === studentId)
        .map((d) => {
          const data = d.data();
          const recMosqueId = String(data["recorded_mosque_id"] ?? "");
          const recMosqueName = String(data["recorded_mosque_name"] ?? "");
          const homeMosqueId = String(data["home_mosque_id"] ?? "");
          const homeMosqueName = String(data["home_mosque_name"] ?? "");
          return {
            id: d.id,
            student_id: String(data["student_id"] ?? studentId),
            attended_on: String(data["attended_on"] ?? ""),
            created_at: toIsoString(data["createdAt"]),
            ...(homeMosqueId ? { home_mosque_id: homeMosqueId } : {}),
            ...(homeMosqueName ? { home_mosque_name: homeMosqueName } : {}),
            ...(recMosqueId ? { recorded_mosque_id: recMosqueId } : {}),
            ...(recMosqueName ? { recorded_mosque_name: recMosqueName } : {}),
          };
        })
        .sort((a, b) => b.attended_on.localeCompare(a.attended_on));
    }

    path = `mosques/${mosqueId}/attendance`;
    const legacySnap = await getDocs(
      query(
        collection(db, "mosques", mosqueId, "attendance"),
        where("student_id", "==", studentId),
      ),
    );
    return legacySnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          student_id: String(data["student_id"] ?? studentId),
          attended_on: String(data["attended_on"] ?? ""),
          created_at: toIsoString(data["createdAt"]),
          home_mosque_id: mosqueId,
          recorded_mosque_id: mosqueId,
        };
      })
      .sort((a, b) => b.attended_on.localeCompare(a.attended_on));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllAttendanceFirestore(
  mosqueId: string,
  from?: string,
  to?: string,
): Promise<AttendanceRow[]> {
  let path = "global_attendance";
  try {
    const snap = await getDocs(
      query(collection(db, "global_attendance"), where("home_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    const rows: AttendanceRow[] = snap
      ? snap.docs.map((d) => {
          const data = d.data();
          const recMosqueId = String(data["recorded_mosque_id"] ?? "");
          const recMosqueName = String(data["recorded_mosque_name"] ?? "");
          return {
            id: d.id,
            student_id: String(data["student_id"] ?? ""),
            attended_on: String(data["attended_on"] ?? ""),
            created_at: toIsoString(data["createdAt"]),
            home_mosque_id: mosqueId,
            ...(recMosqueId ? { recorded_mosque_id: recMosqueId } : {}),
            ...(recMosqueName ? { recorded_mosque_name: recMosqueName } : {}),
          };
        })
      : await (async () => {
          path = `mosques/${mosqueId}/attendance`;
          const legacySnap = await getDocs(collection(db, "mosques", mosqueId, "attendance"));
          return legacySnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              student_id: String(data["student_id"] ?? ""),
              attended_on: String(data["attended_on"] ?? ""),
              created_at: toIsoString(data["createdAt"]),
              home_mosque_id: mosqueId,
              recorded_mosque_id: mosqueId,
            };
          });
        })();

    return rows
      .filter((r) => (!from || r.attended_on >= from) && (!to || r.attended_on <= to))
      .sort((a, b) => a.attended_on.localeCompare(b.attended_on));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordAttendanceFirestore(
  qc: QueryClient,
  mosqueId: string,
  student: Student,
  date: string,
): Promise<"recorded" | "duplicate"> {
  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role, qc);

  const homeMosqueId = student.homeMosqueId ?? mosqueId;
  const docId = attendanceDocId(date, student.id);
  let path = `global_attendance/${docId}`;
  const ref = doc(db, "global_attendance", docId);

  const cachedDay = qc.getQueryData<DayRow[]>(["attendance", mosqueId, date]);
  if (cachedDay?.some((r) => r.id === docId || r.student_id === student.id)) {
    return "duplicate";
  }
  const cachedMine = qc.getQueryData<StaffRecordingItem[]>(["my-day-recordings", mosqueId, date]);
  if (cachedMine?.some((r) => r.id === docId || r.studentId === student.id)) {
    return "duplicate";
  }

  const [homeMosqueName, recordedMosqueName] = await Promise.all([
    student.homeMosqueName
      ? Promise.resolve(student.homeMosqueName)
      : resolveMosqueNameById(homeMosqueId),
    resolveMosqueNameById(mosqueId),
  ]);

  try {
    try {
      await runWithRetry(() =>
        setDoc(ref, {
          student_id: student.id,
          home_mosque_id: homeMosqueId,
          recorded_mosque_id: mosqueId,
          ...(homeMosqueName ? { home_mosque_name: homeMosqueName } : {}),
          ...(recordedMosqueName ? { recorded_mosque_name: recordedMosqueName } : {}),
          student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
          attended_on: date,
          recorded_by_uid: caller.uid,
          recorded_by_name: caller.name,
          recorded_by_email: caller.email,
          createdAt: serverTimestamp(),
        }),
      );
    } catch (writeErr) {
      await verifyTeacherEntryNotBlocked(mosqueId, caller.role);

      // Existing doc fails `allow update: if false;` -> duplicate across ANY mosque on the same day.
      // If `getDoc` ALSO returns permission-denied, `global_attendance` rules are not deployed yet.
      let globalReadable = false;
      try {
        const checkSnap = await getDoc(ref);
        if (checkSnap.exists()) {
          return "duplicate";
        }
        globalReadable = true;
      } catch (probeErr) {
        if (!isPermissionDeniedError(probeErr)) {
          throw writeErr;
        }
      }

      if (!globalReadable && isPermissionDeniedError(writeErr)) {
        if (homeMosqueId !== mosqueId) {
          throw new ApiError(
            "لتسجيل حضور طالب من مسجد آخر، يجب نشر قواعد Firestore المحدثة أولاً",
            403,
          );
        }
        path = `mosques/${mosqueId}/attendance/${docId}`;
        const legacyRef = doc(db, "mosques", mosqueId, "attendance", docId);
        try {
          await runWithRetry(() =>
            setDoc(legacyRef, {
              mosqueId,
              student_id: student.id,
              student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
              attended_on: date,
              recorded_by_uid: caller.uid,
              recorded_by_name: caller.name,
              recorded_by_email: caller.email,
              createdAt: serverTimestamp(),
            }),
          );
        } catch (legacyErr) {
          const legacySnap = await getDoc(legacyRef).catch(() => null);
          if (legacySnap?.exists()) {
            return "duplicate";
          }
          await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
          throw legacyErr;
        }
      } else {
        throw writeErr;
      }
    }

    const nowIso = new Date().toISOString();
    const createdRow: DayRow = {
      id: docId,
      student_id: student.id,
      full_name: student.full_name,
      created_at: nowIso,
      recorded_by_name: caller.name,
      recorded_by_username: caller.username,
      home_mosque_id: homeMosqueId,
      ...(homeMosqueName ? { home_mosque_name: homeMosqueName } : {}),
    };

    const hadAttendanceCache = Array.isArray(qc.getQueryData(["attendance", mosqueId, date]));
    if (!hadAttendanceCache) {
      await qc.cancelQueries({ queryKey: ["attendance", mosqueId, date] });
    }
    qc.setQueryData<DayRow[]>(["attendance", mosqueId, date], (old) => {
      if (!old) return [createdRow];
      return old.some((r) => r.id === docId) ? old : [createdRow, ...old];
    });
    if (!hadAttendanceCache) {
      void qc.invalidateQueries({ queryKey: ["attendance", mosqueId, date] });
    }

    const hadMineCache = Array.isArray(qc.getQueryData(["my-day-recordings", mosqueId, date]));
    if (!hadMineCache) {
      await qc.cancelQueries({ queryKey: ["my-day-recordings", mosqueId, date] });
    }
    const createdMineRow: StaffRecordingItem = {
      id: docId,
      teacherId: caller.uid,
      teacherUsername: caller.username,
      teacherName: caller.name,
      studentId: student.id,
      studentName: student.full_name,
      attendedOn: date,
      recordedAt: nowIso,
      homeMosqueId,
      ...(homeMosqueName ? { homeMosqueName } : {}),
    };
    qc.setQueryData<StaffRecordingItem[]>(["my-day-recordings", mosqueId, date], (old) => {
      if (!old) return [createdMineRow];
      return old.some((r) => r.id === docId) ? old : [createdMineRow, ...old];
    });
    if (!hadMineCache) {
      void qc.invalidateQueries({ queryKey: ["my-day-recordings", mosqueId, date] });
    }
    schedulePublicResultsSync(mosqueId);
    if (homeMosqueId !== mosqueId && caller.isPrimaryAdmin) {
      schedulePublicResultsSync(homeMosqueId);
    }
    return "recorded";
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordAttendanceBulkFirestore(
  qc: QueryClient,
  mosqueId: string,
  studentIds: readonly string[],
  date: string,
): Promise<{ recorded: number; skipped: number }> {
  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role);

  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  if (!uniqueIds.length) return { recorded: 0, skipped: 0 };

  let path = "global_attendance";
  try {
    const cachedStudents = qc.getQueryData<Student[]>(["students", mosqueId]);
    const studentsList = cachedStudents ?? (await fetchStudentsFirestore(mosqueId));
    const studentsById = new Map(studentsList.map((s) => [s.id, s]));
    const mosqueName = await resolveMosqueNameById(mosqueId);

    const pending: Student[] = [];
    for (const sid of uniqueIds) {
      const student = studentsById.get(sid);
      if (student) pending.push(student);
    }

    let recorded = 0;
    if (pending.length > 0) {
      let globalBlocked = false;
      await runInParallelChunks(pending, CONCURRENT_WRITE_CHUNK_SIZE, async (student) => {
        const homeMosqueId = student.homeMosqueId ?? mosqueId;
        const docId = attendanceDocId(date, student.id);
        const writeLegacy = async () => {
          if (homeMosqueId !== mosqueId) return;
          path = `mosques/${mosqueId}/attendance`;
          const legacyRef = doc(db, "mosques", mosqueId, "attendance", docId);
          try {
            await runWithRetry(() =>
              setDoc(legacyRef, {
                mosqueId,
                student_id: student.id,
                student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
                attended_on: date,
                recorded_by_uid: caller.uid,
                recorded_by_name: caller.name,
                recorded_by_email: caller.email,
                createdAt: serverTimestamp(),
              }),
            );
            recorded += 1;
          } catch (legacyErr) {
            const checkSnap = await getDoc(legacyRef).catch(() => null);
            if (!checkSnap?.exists()) throw legacyErr;
          }
        };

        if (globalBlocked) {
          await writeLegacy();
          return;
        }

        const ref = doc(db, "global_attendance", docId);
        try {
          await runWithRetry(() =>
            setDoc(ref, {
              student_id: student.id,
              home_mosque_id: homeMosqueId,
              recorded_mosque_id: mosqueId,
              ...(mosqueName
                ? { home_mosque_name: mosqueName, recorded_mosque_name: mosqueName }
                : {}),
              student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
              attended_on: date,
              recorded_by_uid: caller.uid,
              recorded_by_name: caller.name,
              recorded_by_email: caller.email,
              createdAt: serverTimestamp(),
            }),
          );
          recorded += 1;
        } catch (err) {
          let globalReadable = false;
          try {
            const checkSnap = await getDoc(ref);
            if (checkSnap.exists()) return;
            globalReadable = true;
          } catch (probeErr) {
            if (isPermissionDeniedError(probeErr) && isPermissionDeniedError(err)) {
              globalBlocked = true;
              await writeLegacy();
              return;
            }
          }
          if (globalReadable || !isPermissionDeniedError(err)) {
            throw err;
          }
        }
      });
      await syncPublicResultsForMosque(mosqueId);
    }
    return { recorded, skipped: uniqueIds.length - recorded };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordStudentPastDatesFirestore(
  mosqueId: string,
  student: Student,
  dates: readonly string[],
  maxDate: string,
): Promise<{ recorded: number; skipped: number }> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("تسجيل عدة أيام سابقة متاح للمدير فقط", 403);
  }

  let path = "global_attendance";
  try {
    const homeMosqueId = student.homeMosqueId ?? mosqueId;
    const existingRows = await fetchStudentAttendanceFirestore(homeMosqueId, student.id);
    const existingDates = new Set(existingRows.map((r) => r.attended_on));
    const { validDates, skippedCount } = normalizePastAttendanceDates(
      dates,
      maxDate,
      existingDates,
    );

    if (validDates.length > 0) {
      const [homeMosqueName, recordedMosqueName] = await Promise.all([
        resolveMosqueNameById(homeMosqueId),
        resolveMosqueNameById(mosqueId),
      ]);
      let globalBlocked = false;
      await runInParallelChunks(validDates, CONCURRENT_WRITE_CHUNK_SIZE, async (date) => {
        const docId = attendanceDocId(date, student.id);
        const writeLegacy = async () => {
          if (homeMosqueId !== mosqueId) {
            throw new ApiError(
              "لتسجيل حضور طالب من مسجد آخر، يجب نشر قواعد Firestore المحدثة أولاً",
              403,
            );
          }
          path = `mosques/${mosqueId}/attendance`;
          const legacyRef = doc(db, "mosques", mosqueId, "attendance", docId);
          try {
            await runWithRetry(() =>
              setDoc(legacyRef, {
                mosqueId,
                student_id: student.id,
                student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
                attended_on: date,
                recorded_by_uid: caller.uid,
                recorded_by_name: caller.name,
                recorded_by_email: caller.email,
                createdAt: serverTimestamp(),
              }),
            );
          } catch (legacyErr) {
            const checkSnap = await getDoc(legacyRef).catch(() => null);
            if (!checkSnap?.exists()) throw legacyErr;
          }
        };

        if (globalBlocked) {
          await writeLegacy();
          return;
        }

        const ref = doc(db, "global_attendance", docId);
        try {
          await runWithRetry(() =>
            setDoc(ref, {
              student_id: student.id,
              home_mosque_id: homeMosqueId,
              recorded_mosque_id: mosqueId,
              ...(homeMosqueName ? { home_mosque_name: homeMosqueName } : {}),
              ...(recordedMosqueName ? { recorded_mosque_name: recordedMosqueName } : {}),
              student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
              attended_on: date,
              recorded_by_uid: caller.uid,
              recorded_by_name: caller.name,
              recorded_by_email: caller.email,
              createdAt: serverTimestamp(),
            }),
          );
        } catch (err) {
          let globalReadable = false;
          try {
            const checkSnap = await getDoc(ref);
            if (checkSnap.exists()) return;
            globalReadable = true;
          } catch (probeErr) {
            if (isPermissionDeniedError(probeErr) && isPermissionDeniedError(err)) {
              globalBlocked = true;
              await writeLegacy();
              return;
            }
          }
          if (globalReadable || !isPermissionDeniedError(err)) {
            throw err;
          }
        }
      });
      await syncPublicResultsForMosque(mosqueId);
    }

    return { recorded: validDates.length, skipped: skippedCount };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function importAttendanceExcelFirestore(
  mosqueId: string,
  entries: ReadonlyArray<{ fullName: string; dates: string[] }>,
): Promise<{
  studentsCreated: number;
  studentsMatched: number;
  attendanceRecorded: number;
  attendanceSkipped: number;
}> {
  const caller = await resolveCallerProfile();
  if (caller.role !== "admin") {
    throw new ApiError("استيراد ملفات الإكسل متاح للمدير فقط", 403);
  }

  const [allSharedStudents, homeAttSnap, recAttSnap, currentMosqueName] = await Promise.all([
    fetchSharedStudentsFirestore(mosqueId),
    getDocs(
      query(collection(db, "global_attendance"), where("home_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    }),
    getDocs(
      query(collection(db, "global_attendance"), where("recorded_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    }),
    resolveMosqueNameById(mosqueId),
  ]);

  const useLegacyAttendance = homeAttSnap === null || recAttSnap === null;
  const legacyAttSnap = useLegacyAttendance
    ? await getDocs(collection(db, "mosques", mosqueId, "attendance"))
    : null;

  const byNorm = new Map<
    string,
    { id: string; full_name: string; homeMosqueId: string; homeMosqueName: string }
  >();
  for (const s of allSharedStudents) {
    const norm = validateStudentDisplayName(s.full_name).normalized_name;
    if (norm) {
      byNorm.set(norm, {
        id: s.id,
        full_name: s.full_name,
        homeMosqueId: s.homeMosqueId ?? mosqueId,
        homeMosqueName: s.homeMosqueName ?? currentMosqueName,
      });
    }
  }

  const existingAttendanceIds = new Set<string>(
    legacyAttSnap
      ? legacyAttSnap.docs.map((d) => d.id)
      : [
          ...(homeAttSnap?.docs.map((d) => d.id) ?? []),
          ...(recAttSnap?.docs.map((d) => d.id) ?? []),
        ],
  );
  const pendingStudents: Array<{
    ref: ReturnType<typeof doc>;
    full_name: string;
    normalized_name: string;
  }> = [];
  let studentsMatched = 0;

  for (const item of entries) {
    const checked = validateStudentDisplayName(item.fullName);
    if (!checked.valid) continue;
    if (byNorm.has(checked.normalized_name)) {
      studentsMatched += 1;
    } else {
      const ref = doc(collection(db, "mosques", mosqueId, "students"));
      byNorm.set(checked.normalized_name, {
        id: ref.id,
        full_name: checked.full_name,
        homeMosqueId: mosqueId,
        homeMosqueName: currentMosqueName,
      });
      pendingStudents.push({
        ref,
        full_name: checked.full_name,
        normalized_name: checked.normalized_name,
      });
    }
  }

  // Phase 1: Commit all missing students first so exists(/students/...) succeeds in Phase 2
  if (pendingStudents.length > 0) {
    try {
      await runInParallelChunks(pendingStudents, CONCURRENT_WRITE_CHUNK_SIZE, (s) =>
        runWithRetry(() =>
          setDoc(s.ref, {
            mosqueId,
            full_name: s.full_name,
            normalized_name: s.normalized_name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdByUid: caller.uid,
          }),
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mosques/${mosqueId}/students`);
    }
  }

  // Phase 2: Commit missing attendance records in bounded parallel chunks
  const pendingAttendance: Array<{
    docId: string;
    student_id: string;
    student_name: string;
    home_mosque_id: string;
    home_mosque_name: string;
    attended_on: string;
  }> = [];
  let attendanceSkipped = 0;

  for (const item of entries) {
    const checked = validateStudentDisplayName(item.fullName);
    if (!checked.valid) continue;
    const student = byNorm.get(checked.normalized_name);
    if (!student) continue;

    for (const date of item.dates) {
      if (!STAFF_LIMITS.DATE_PATTERN.test(date)) continue;
      const docId = attendanceDocId(date, student.id);
      if (existingAttendanceIds.has(docId)) {
        attendanceSkipped += 1;
        continue;
      }
      if (useLegacyAttendance && student.homeMosqueId !== mosqueId) {
        attendanceSkipped += 1;
        continue;
      }
      existingAttendanceIds.add(docId);
      pendingAttendance.push({
        docId,
        student_id: student.id,
        student_name: student.full_name.slice(0, STAFF_LIMITS.STUDENT_NAME_MAX),
        home_mosque_id: student.homeMosqueId,
        home_mosque_name: student.homeMosqueName,
        attended_on: date,
      });
    }
  }

  let attendanceRecorded = 0;
  if (pendingAttendance.length > 0) {
    let legacyMode = useLegacyAttendance;
    const targetPath = () => (legacyMode ? `mosques/${mosqueId}/attendance` : "global_attendance");
    try {
      await runInParallelChunks(pendingAttendance, CONCURRENT_WRITE_CHUNK_SIZE, async (a) => {
        const writeLegacy = async () => {
          if (a.home_mosque_id !== mosqueId) {
            attendanceSkipped += 1;
            return;
          }
          const legacyRef = doc(db, "mosques", mosqueId, "attendance", a.docId);
          try {
            await runWithRetry(() =>
              setDoc(legacyRef, {
                mosqueId,
                student_id: a.student_id,
                student_name: a.student_name,
                attended_on: a.attended_on,
                recorded_by_uid: caller.uid,
                recorded_by_name: caller.name,
                recorded_by_email: caller.email,
                createdAt: serverTimestamp(),
              }),
            );
            attendanceRecorded += 1;
          } catch (legacyErr) {
            const checkSnap = await getDoc(legacyRef).catch(() => null);
            if (checkSnap?.exists()) {
              attendanceSkipped += 1;
              return;
            }
            throw legacyErr;
          }
        };

        if (legacyMode) {
          await writeLegacy();
          return;
        }

        const globalRef = doc(db, "global_attendance", a.docId);
        try {
          await runWithRetry(() =>
            setDoc(globalRef, {
              student_id: a.student_id,
              home_mosque_id: a.home_mosque_id,
              recorded_mosque_id: mosqueId,
              ...(a.home_mosque_name ? { home_mosque_name: a.home_mosque_name } : {}),
              ...(currentMosqueName ? { recorded_mosque_name: currentMosqueName } : {}),
              student_name: a.student_name,
              attended_on: a.attended_on,
              recorded_by_uid: caller.uid,
              recorded_by_name: caller.name,
              recorded_by_email: caller.email,
              createdAt: serverTimestamp(),
            }),
          );
          attendanceRecorded += 1;
        } catch (err) {
          try {
            const checkSnap = await getDoc(globalRef);
            if (checkSnap.exists()) {
              attendanceSkipped += 1;
              return;
            }
          } catch (probeErr) {
            if (isPermissionDeniedError(probeErr) && isPermissionDeniedError(err)) {
              legacyMode = true;
              await writeLegacy();
              return;
            }
          }
          throw err;
        }
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, targetPath());
    }
  }

  if (pendingStudents.length > 0 || attendanceRecorded > 0) {
    await syncPublicResultsForMosque(mosqueId);
  }

  return {
    studentsCreated: pendingStudents.length,
    studentsMatched,
    attendanceRecorded,
    attendanceSkipped,
  };
}

export async function deleteAttendanceFirestore(
  mosqueId: string,
  id: string,
  qc?: QueryClient,
): Promise<void> {
  const caller = await resolveCallerProfile();
  await assertMosqueTeacherEntryAllowed(mosqueId, caller.role, qc);
  let path = `global_attendance/${id}`;
  const globalRef = doc(db, "global_attendance", id);
  const legacyRef = doc(db, "mosques", mosqueId, "attendance", id);
  try {
    const [preGlobalSnap, preLegacySnap, mosqueSnap] = await Promise.all([
      getDoc(globalRef).catch(() => null),
      getDoc(legacyRef).catch(() => null),
      getDoc(doc(db, "mosques", mosqueId)).catch(() => null),
    ]);
    const attData = preGlobalSnap?.exists()
      ? preGlobalSnap.data()
      : preLegacySnap?.exists()
        ? preLegacySnap.data()
        : undefined;
    const mosqueMeta = mosqueSnap?.exists() ? mosqueSnap.data() : undefined;
    let homeMosqueId =
      typeof attData?.["home_mosque_id"] === "string" ? attData["home_mosque_id"] : "";
    let studentId = typeof attData?.["student_id"] === "string" ? attData["student_id"] : "";
    let studentName = typeof attData?.["student_name"] === "string" ? attData["student_name"] : "";
    let attendedOn = typeof attData?.["attended_on"] === "string" ? attData["attended_on"] : "";
    const mosqueName = typeof mosqueMeta?.["name"] === "string" ? mosqueMeta["name"] : "";
    const mosqueSlug = typeof mosqueMeta?.["slug"] === "string" ? mosqueMeta["slug"] : "";

    if (qc && (!studentId || !studentName || !homeMosqueId)) {
      const cachedRows = qc.getQueriesData<DayRow[]>({ queryKey: ["attendance", mosqueId] });
      for (const [key, rows] of cachedRows) {
        const match = rows?.find((r) => r.id === id);
        if (match) {
          if (!studentId && match.student_id) studentId = match.student_id;
          if (!studentName && match.full_name) studentName = match.full_name;
          if (!homeMosqueId && match.home_mosque_id) homeMosqueId = match.home_mosque_id;
          if (!attendedOn && typeof key[2] === "string") attendedOn = key[2];
          break;
        }
      }
    }

    let deletedGlobal = false;
    try {
      await runWithRetry(() => deleteDoc(globalRef));
      deletedGlobal = true;
    } catch (globalErr) {
      if (!isPermissionDeniedError(globalErr)) {
        throw globalErr;
      }
      let existingGlobal = false;
      try {
        const snap = await getDoc(globalRef);
        existingGlobal = snap.exists();
      } catch (probeErr) {
        if (!isPermissionDeniedError(probeErr)) {
          throw globalErr;
        }
      }
      if (existingGlobal) {
        throw globalErr;
      }
      path = `mosques/${mosqueId}/attendance/${id}`;
      await runWithRetry(() => deleteDoc(legacyRef));
    }

    if (deletedGlobal) {
      await deleteDoc(legacyRef).catch(() => {});
    }
    await syncDeleteToDatabase("/api/attendance", {
      id,
      mosqueId,
      ...(homeMosqueId ? { homeMosqueId } : {}),
      ...(studentId ? { studentId } : {}),
      ...(studentName ? { studentName } : {}),
      ...(attendedOn ? { attendedOn } : {}),
      ...(mosqueName ? { mosqueName } : {}),
      ...(mosqueSlug ? { mosqueSlug } : {}),
    });

    if (qc) {
      qc.setQueriesData<DayRow[]>({ queryKey: ["attendance", mosqueId] }, (old) =>
        old ? old.filter((r) => r.id !== id) : old,
      );
      qc.setQueriesData<StaffRecordingItem[]>(
        { queryKey: ["my-day-recordings", mosqueId] },
        (old) => (old ? old.filter((r) => r.id !== id) : old),
      );
    }
    schedulePublicResultsSync(mosqueId);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    await verifyTeacherEntryNotBlocked(mosqueId, caller.role);
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listMyDayRecordingsFirestore(
  mosqueId: string,
  date: string,
): Promise<StaffRecordingItem[]> {
  const caller = await resolveCallerProfile();
  let path = "global_attendance";
  try {
    const snap = await getDocs(
      query(collection(db, "global_attendance"), where("recorded_by_uid", "==", caller.uid)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    if (snap) {
      return snap.docs
        .map((d) => {
          const data = d.data();
          const homeMosqueId = String(data["home_mosque_id"] ?? "");
          const homeMosqueName = String(data["home_mosque_name"] ?? "");
          return {
            id: d.id,
            teacherId: String(data["recorded_by_uid"] ?? caller.uid),
            teacherUsername: deriveUsernameFromEmail(
              String(data["recorded_by_email"] ?? caller.email),
            ),
            teacherName: String(data["recorded_by_name"] ?? caller.name),
            studentId: String(data["student_id"] ?? ""),
            studentName: String(data["student_name"] ?? ""),
            attendedOn: String(data["attended_on"] ?? ""),
            recordedAt: toIsoString(data["createdAt"]),
            ...(homeMosqueId ? { homeMosqueId } : {}),
            ...(homeMosqueName ? { homeMosqueName } : {}),
            _recordedMosqueId: String(data["recorded_mosque_id"] ?? ""),
          };
        })
        .filter((r) => r.attendedOn === date && r._recordedMosqueId === mosqueId)
        .map(({ _recordedMosqueId, ...rest }) => rest)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    }

    path = `mosques/${mosqueId}/attendance`;
    const legacySnap = await getDocs(
      query(
        collection(db, "mosques", mosqueId, "attendance"),
        where("recorded_by_uid", "==", caller.uid),
      ),
    );
    return legacySnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          teacherId: String(data["recorded_by_uid"] ?? caller.uid),
          teacherUsername: deriveUsernameFromEmail(
            String(data["recorded_by_email"] ?? caller.email),
          ),
          teacherName: String(data["recorded_by_name"] ?? caller.name),
          studentId: String(data["student_id"] ?? ""),
          studentName: String(data["student_name"] ?? ""),
          attendedOn: String(data["attended_on"] ?? ""),
          recordedAt: toIsoString(data["createdAt"]),
          homeMosqueId: mosqueId,
        };
      })
      .filter((r) => r.attendedOn === date)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function listTeacherDayRecordingsFirestore(
  mosqueId: string,
  staffAccountId: string,
  date: string,
): Promise<StaffRecordingItem[]> {
  let path = "staff_accounts";
  try {
    const accountSnap = await getDoc(doc(db, "staff_accounts", staffAccountId));
    path = "global_attendance";
    const globalDaySnap = await getDocs(
      query(collection(db, "global_attendance"), where("recorded_mosque_id", "==", mosqueId)),
    ).catch((err) => {
      if (isPermissionDeniedError(err)) return null;
      throw err;
    });

    const daySnap =
      globalDaySnap ??
      (await (async () => {
        path = `mosques/${mosqueId}/attendance`;
        return getDocs(
          query(
            collection(db, "mosques", mosqueId, "attendance"),
            where("attended_on", "==", date),
          ),
        );
      })());

    const accountData = accountSnap.exists() ? accountSnap.data() : {};
    const targetUid = String(accountData["uid"] ?? "");
    const targetEmail = normalizeEmail(String(accountData["email"] ?? ""));

    return daySnap.docs
      .filter((d) => String(d.data()["attended_on"] ?? "") === date)
      .map((d) => {
        const data = d.data();
        const email = normalizeEmail(String(data["recorded_by_email"] ?? ""));
        const homeMosqueId = String(data["home_mosque_id"] ?? "");
        const homeMosqueName = String(data["home_mosque_name"] ?? "");
        return {
          id: d.id,
          teacherId: String(data["recorded_by_uid"] ?? ""),
          teacherUsername: deriveUsernameFromEmail(email),
          teacherName: String(data["recorded_by_name"] ?? ""),
          studentId: String(data["student_id"] ?? ""),
          studentName: String(data["student_name"] ?? ""),
          attendedOn: String(data["attended_on"] ?? date),
          recordedAt: toIsoString(data["createdAt"]),
          ...(homeMosqueId ? { homeMosqueId } : {}),
          ...(homeMosqueName ? { homeMosqueName } : {}),
          _email: email,
        };
      })
      .filter(
        (r) =>
          (targetUid && r.teacherId === targetUid) ||
          (targetEmail && r._email === targetEmail) ||
          r.teacherId === staffAccountId,
      )
      .map(({ _email, ...rest }) => rest)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export type { StaffAccount };
