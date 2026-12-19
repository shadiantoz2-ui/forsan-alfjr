import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { ApiError, setSessionBearerToken } from "./api-client";
import {
  fetchFirebaseAuthState,
  fetchSignedInUserSession,
  getFirebaseIdToken,
  getQuickFirebaseIdToken,
  registerInitialAdmin,
  signInStaffWithCredentials,
  signOutFirebase,
} from "./firebase/auth";
import type { HiddenVisibilityUpdateResult } from "./firebase/domain";
import {
  addStudentAndRecordAttendanceFirestore,
  addStudentFirestore,
  addStudentsBulkFirestore,
  clearFirestoreSessionCache,
  createMosqueFirestore,
  createStaffAccountFirestore,
  deleteAttendanceFirestore,
  deleteMosqueFirestore,
  deleteStaffAccountFirestore,
  deleteStudentFirestore,
  exportMultiMosqueAttendanceFirestore,
  exportUnifiedMosquesDatabaseFirestore,
  fetchAllAttendanceFirestore,
  fetchDayAttendanceFirestore,
  fetchMosqueSettingsFirestore,
  fetchPublicMosqueResultsFirestore,
  fetchSharedStudentsFirestore,
  fetchStudentAttendanceFirestore,
  fetchStudentsFirestore,
  getPlatformOverviewForDateFirestore,
  getPublicMosqueFirestore,
  importAttendanceExcelFirestore,
  listMyDayRecordingsFirestore,
  listPrimaryAdminsFirestore,
  listPublicMosquesFirestore,
  listStaffAccountsFirestore,
  listTeacherDayRecordingsFirestore,
  mergeStudentsFirestore,
  recordAttendanceBulkFirestore,
  recordAttendanceFirestore,
  recordStudentPastDatesFirestore,
  renameStudentFirestore,
  setAllMosquesResultsPublicFirestore,
  setMosqueSettingsFirestore,
  setStudentHiddenFromPublicFirestore,
  subscribeHiddenStudentIdsFirestore,
  updateMosqueFirestore,
  updateStaffAccountFirestore,
  type DayRow,
} from "./firebase/firestore-api";
import { getActiveMosqueId, isAllMosquesId, setActiveMosqueId } from "./mosque-context";
import type {
  AttendanceRow,
  Mosque,
  PlatformOverviewResponse,
  PublicMosqueSummary,
  StaffAccountView,
  StaffRecordingItem,
  StaffRole,
  StaffSessionUser,
  Student,
} from "./types";

export type { DayRow };

export type RenameResult =
  | { status: "renamed"; full_name?: string }
  | { status: "invalid" }
  | { status: "duplicate"; existing: string };

export type AuthStateResponse = {
  needsSetup: boolean;
  user: StaffSessionUser | null;
  token?: string | null;
};

function resolveClientMosqueId(mosqueIdOverride?: string | null): string | null {
  const candidate = mosqueIdOverride ?? getActiveMosqueId();
  if (!candidate || isAllMosquesId(candidate)) return null;
  return candidate;
}

function requireClientMosqueId(mosqueIdOverride?: string | null): string {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  if (!mosqueId) {
    throw new ApiError("اختر المسجد أولاً", 400);
  }
  return mosqueId;
}

export async function fetchAuthState(): Promise<AuthStateResponse> {
  const res = await fetchFirebaseAuthState();
  const idToken = res.user
    ? ((await getQuickFirebaseIdToken()) ?? (await getFirebaseIdToken()) ?? null)
    : null;
  setSessionBearerToken(idToken);
  if (res.user && !res.user.isPrimaryAdmin && res.user.mosqueId) {
    setActiveMosqueId(res.user.mosqueId);
  }
  return {
    needsSetup: res.needsSetup,
    user: res.user,
    token: idToken,
  };
}

export async function fetchSignedInSessionUser(): Promise<StaffSessionUser | null> {
  const user = await fetchSignedInUserSession();
  const idToken = user
    ? ((await getQuickFirebaseIdToken()) ?? (await getFirebaseIdToken()) ?? null)
    : null;
  setSessionBearerToken(idToken);
  if (user && !user.isPrimaryAdmin && user.mosqueId) {
    setActiveMosqueId(user.mosqueId);
  }
  return user;
}

export async function setupPrimaryAdminAccount(input: {
  name: string;
  username: string;
  password: string;
}): Promise<StaffSessionUser> {
  const user = await registerInitialAdmin(input);
  const idToken = (await getFirebaseIdToken()) ?? null;
  setSessionBearerToken(idToken);
  setActiveMosqueId(null);
  return user;
}

export async function loginWithPassword(input: {
  username: string;
  password: string;
  mosqueId?: string;
}): Promise<StaffSessionUser> {
  const user = await signInStaffWithCredentials(input.username, input.password, input.mosqueId);
  const idToken = (await getFirebaseIdToken()) ?? null;
  setSessionBearerToken(idToken);
  if (!user.isPrimaryAdmin && user.mosqueId) {
    setActiveMosqueId(user.mosqueId);
  } else if (user.isPrimaryAdmin && input.mosqueId) {
    setActiveMosqueId(input.mosqueId);
  }
  return user;
}

export async function logoutSession(): Promise<void> {
  try {
    await signOutFirebase();
  } finally {
    clearFirestoreSessionCache();
    setSessionBearerToken(null);
    setActiveMosqueId(null);
  }
}

export const publicMosquesQuery = () =>
  queryOptions({
    queryKey: ["mosques"],
    queryFn: (): Promise<PublicMosqueSummary[]> => listPublicMosquesFirestore(),
    staleTime: 60_000,
  });

export async function getPublicMosqueMeta(mosqueId: string): Promise<PublicMosqueSummary> {
  return getPublicMosqueFirestore(mosqueId);
}

export const publicMosqueResultsQuery = (mosqueId: string) =>
  queryOptions({
    queryKey: ["public-results", mosqueId],
    queryFn: () => fetchPublicMosqueResultsFirestore(mosqueId),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });

export const platformOverviewQuery = (date: string) =>
  queryOptions({
    queryKey: ["platform-overview", date],
    queryFn: (): Promise<PlatformOverviewResponse> => getPlatformOverviewForDateFirestore(date),
    staleTime: 30_000,
  });

export async function createMosqueApi(input: { name: string; logoUrl?: string }): Promise<Mosque> {
  return createMosqueFirestore(input);
}

export async function updateMosqueApi(
  id: string,
  patch: { name?: string; logoUrl?: string },
): Promise<Mosque> {
  return updateMosqueFirestore(id, patch);
}

export async function deleteMosqueApi(id: string): Promise<void> {
  await deleteMosqueFirestore(id);
}

export async function exportUnifiedDatabaseApi(): Promise<unknown> {
  return exportUnifiedMosquesDatabaseFirestore();
}

export async function exportMultiMosqueAttendanceApi(
  mosqueIds: readonly string[],
  startDate: string,
  endDate: string,
) {
  return exportMultiMosqueAttendanceFirestore(mosqueIds, startDate, endDate);
}

export const primaryAdminsQuery = () =>
  queryOptions({
    queryKey: ["primary-admins"],
    queryFn: (): Promise<StaffAccountView[]> => listPrimaryAdminsFirestore(),
    staleTime: 60_000,
  });

export const staffAccountsQuery = (mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["staff-accounts", mosqueId ?? ""],
    queryFn: async (): Promise<StaffAccountView[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return listStaffAccountsFirestore(targetId);
    },
    staleTime: 60_000,
  });
};

export const myDayRecordingsQuery = (date: string, mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["my-day-recordings", mosqueId ?? "", date],
    queryFn: async (): Promise<StaffRecordingItem[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return listMyDayRecordingsFirestore(targetId, date);
    },
    staleTime: 30_000,
  });
};

export const teacherDayRecordingsQuery = (
  staffId: string,
  date: string,
  mosqueIdOverride?: string | null,
) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["teacher-day-recordings", mosqueId ?? "", staffId, date],
    queryFn: async (): Promise<StaffRecordingItem[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return listTeacherDayRecordingsFirestore(targetId, staffId, date);
    },
  });
};

export async function createStaffAccountApi(input: {
  name: string;
  username?: string;
  password?: string;
  role: StaffRole;
  isPrimaryAdmin?: boolean;
  email?: string | null;
  mosqueId?: string | null;
}): Promise<StaffAccountView> {
  const mosqueId = input.isPrimaryAdmin ? null : requireClientMosqueId(input.mosqueId);
  return createStaffAccountFirestore({
    mosqueId,
    name: input.name,
    ...(input.username !== undefined ? { username: input.username } : {}),
    ...(input.password !== undefined ? { password: input.password } : {}),
    role: input.isPrimaryAdmin ? "admin" : input.role,
    ...(input.isPrimaryAdmin !== undefined ? { isPrimaryAdmin: input.isPrimaryAdmin } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
  });
}

export async function updateStaffAccountApi(
  id: string,
  patch: { name?: string; username?: string; password?: string; role?: StaffRole },
): Promise<StaffAccountView> {
  return updateStaffAccountFirestore(id, patch);
}

export async function deleteStaffAccountApi(id: string): Promise<void> {
  await deleteStaffAccountFirestore(id);
}

export const studentsQuery = (mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["students", mosqueId ?? ""],
    queryFn: async (): Promise<Student[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return fetchStudentsFirestore(targetId);
    },
    staleTime: 300_000,
  });
};

export const sharedStudentsQuery = (
  mosqueIdOverride?: string | null,
  options?: { includeHiddenStatus?: boolean },
) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  const includeHiddenStatus = options?.includeHiddenStatus === true;
  return queryOptions({
    queryKey: includeHiddenStatus ? ["shared-students", "with-hidden"] : ["shared-students"],
    queryFn: (): Promise<Student[]> =>
      fetchSharedStudentsFirestore(
        mosqueId,
        includeHiddenStatus ? { includeHiddenStatus } : undefined,
      ),
    staleTime: 300_000,
  });
};

export const dayAttendanceQuery = (date: string, mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["attendance", mosqueId ?? "", date],
    queryFn: async (): Promise<DayRow[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return fetchDayAttendanceFirestore(targetId, date);
    },
    staleTime: 30_000,
  });
};

export const settingsQuery = (mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["settings", mosqueId ?? ""],
    queryFn: async () => {
      const targetId = requireClientMosqueId(mosqueId);
      return fetchMosqueSettingsFirestore(targetId);
    },
    staleTime: 60_000,
  });
};

export const teacherEntryQuery = (mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["teacher-entry", mosqueId ?? ""],
    queryFn: async () => {
      const targetId = requireClientMosqueId(mosqueId);
      const res = await fetchMosqueSettingsFirestore(targetId);
      return { teacher_entry_enabled: res.teacher_entry_enabled };
    },
    staleTime: 20_000,
    refetchInterval: 45_000,
  });
};

export async function setResultsPublic(value: boolean) {
  const mosqueId = requireClientMosqueId();
  await setMosqueSettingsFirestore(mosqueId, { results_public: value });
}

export async function setAllMosquesResultsPublic(value: boolean) {
  return setAllMosquesResultsPublicFirestore(value);
}

export async function setTeacherEntryEnabledApi(value: boolean) {
  const mosqueId = requireClientMosqueId();
  await setMosqueSettingsFirestore(mosqueId, { teacher_entry_enabled: value });
}

export async function addStudent(
  rawName: string,
  mosqueIdOverride?: string | null,
): Promise<
  | { status: "created"; student: Student }
  | { status: "duplicate"; existing: string; student: Student | null }
  | { status: "invalid" }
> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  return addStudentFirestore(mosqueId, rawName);
}

export async function addStudentAndRecordAttendance(
  qc: QueryClient,
  rawName: string,
  date: string,
): Promise<
  | { status: "created"; student: Student; attendanceRecorded: true }
  | { status: "duplicate"; existing: string; student: Student | null }
  | { status: "invalid" }
> {
  const mosqueId = requireClientMosqueId();
  return addStudentAndRecordAttendanceFirestore(qc, mosqueId, rawName, date);
}

export async function addStudentsBulk(
  names: readonly string[],
  mosqueIdOverride?: string | null,
): Promise<{ created: Student[]; duplicates: string[] }> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  return addStudentsBulkFirestore(mosqueId, names);
}

export const studentAttendanceQuery = (studentId: string, mosqueIdOverride?: string | null) => {
  const mosqueId = resolveClientMosqueId(mosqueIdOverride);
  return queryOptions({
    queryKey: ["student-attendance", mosqueId ?? "", studentId],
    queryFn: async (): Promise<AttendanceRow[]> => {
      const targetId = requireClientMosqueId(mosqueId);
      return fetchStudentAttendanceFirestore(targetId, studentId);
    },
  });
};

export async function renameStudent(
  id: string,
  rawName: string,
  mosqueIdOverride?: string | null,
  qc?: QueryClient,
): Promise<RenameResult> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  return renameStudentFirestore(mosqueId, id, rawName, qc);
}

export async function deleteStudent(id: string, mosqueIdOverride?: string | null) {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  await deleteStudentFirestore(mosqueId, id);
}

export async function setStudentHiddenFromPublic(
  id: string,
  hidden: boolean,
  mosqueIdOverride?: string | null,
  qc?: QueryClient,
): Promise<HiddenVisibilityUpdateResult> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  return setStudentHiddenFromPublicFirestore(mosqueId, id, hidden, qc);
}

export function subscribeHiddenStudentIds(
  mosqueId: string,
  onUpdate: (hiddenIds: Set<string>) => void,
): () => void {
  return subscribeHiddenStudentIdsFirestore(mosqueId, onUpdate);
}

export async function mergeStudents(
  qc: QueryClient,
  input: {
    targetStudent: { id: string; mosqueId: string; full_name: string; created_at?: string };
    sourceStudents: ReadonlyArray<{ id: string; mosqueId: string; full_name: string }>;
    targetName: string;
  },
) {
  return mergeStudentsFirestore(qc, input);
}

export async function recordAttendance(
  qc: QueryClient,
  student: Student,
  date: string,
  mosqueIdOverride?: string | null,
): Promise<"recorded" | "duplicate"> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  const status = await recordAttendanceFirestore(qc, mosqueId, student, date);

  void qc.invalidateQueries({ queryKey: ["student-attendance"], refetchType: "inactive" });
  void qc.invalidateQueries({ queryKey: ["public-results"], refetchType: "inactive" });
  void qc.invalidateQueries({ queryKey: ["platform-overview"], refetchType: "inactive" });
  return status;
}

export async function recordAttendanceBulk(
  qc: QueryClient,
  studentIds: string[],
  date: string,
  mosqueIdOverride?: string | null,
): Promise<{ recorded: number; skipped: number }> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  const res = await recordAttendanceBulkFirestore(qc, mosqueId, studentIds, date);
  void qc.invalidateQueries({ queryKey: ["attendance"] });
  void qc.invalidateQueries({ queryKey: ["my-day-recordings"] });
  void qc.invalidateQueries({ queryKey: ["student-attendance"], refetchType: "inactive" });
  void qc.invalidateQueries({ queryKey: ["public-results"], refetchType: "inactive" });
  void qc.invalidateQueries({ queryKey: ["platform-overview"], refetchType: "inactive" });
  return res;
}

export async function deleteAttendance(
  id: string,
  qc?: QueryClient,
  mosqueIdOverride?: string | null,
) {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  await deleteAttendanceFirestore(mosqueId, id, qc);
  if (qc) {
    void qc.invalidateQueries({ queryKey: ["student-attendance"], refetchType: "inactive" });
    void qc.invalidateQueries({ queryKey: ["public-results"], refetchType: "inactive" });
    void qc.invalidateQueries({ queryKey: ["platform-overview"], refetchType: "inactive" });
  }
}

export async function fetchAllAttendance(from?: string, to?: string): Promise<AttendanceRow[]> {
  const mosqueId = requireClientMosqueId();
  return fetchAllAttendanceFirestore(mosqueId, from, to);
}

export async function recordStudentPastDates(
  qc: QueryClient,
  student: Student,
  dates: readonly string[],
  maxDate: string,
  mosqueIdOverride?: string | null,
): Promise<{ recorded: number; skipped: number }> {
  const mosqueId = requireClientMosqueId(mosqueIdOverride);
  const res = await recordStudentPastDatesFirestore(mosqueId, student, dates, maxDate);
  void qc.invalidateQueries({ queryKey: ["attendance"] });
  void qc.invalidateQueries({ queryKey: ["student-attendance"] });
  void qc.invalidateQueries({ queryKey: ["public-results"] });
  void qc.invalidateQueries({ queryKey: ["platform-overview"] });
  return res;
}

export async function importAttendanceExcelApi(
  qc: QueryClient,
  entries: ReadonlyArray<{ fullName: string; dates: string[] }>,
): Promise<{
  studentsCreated: number;
  studentsMatched: number;
  attendanceRecorded: number;
  attendanceSkipped: number;
}> {
  const mosqueId = requireClientMosqueId();
  const res = await importAttendanceExcelFirestore(mosqueId, entries);
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["students"] }),
    qc.invalidateQueries({ queryKey: ["shared-students"] }),
    qc.invalidateQueries({ queryKey: ["attendance"] }),
    qc.invalidateQueries({ queryKey: ["student-attendance"] }),
    qc.invalidateQueries({ queryKey: ["my-day-recordings"] }),
    qc.invalidateQueries({ queryKey: ["public-results"] }),
    qc.invalidateQueries({ queryKey: ["platform-overview"] }),
  ]);
  return res;
}
