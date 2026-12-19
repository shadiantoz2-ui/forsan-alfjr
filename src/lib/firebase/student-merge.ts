import { STAFF_LIMITS, attendanceDocId, validateStudentDisplayName } from "./domain";

export type MergeStudentRef = {
  id: string;
  mosqueId: string;
  full_name: string;
};

export type MergeAttendanceRecord = {
  docId: string;
  studentId: string;
  attendedOn: string;
  homeMosqueId?: string;
  recordedMosqueId?: string;
  recordedMosqueName?: string;
  recordedById?: string;
  recordedByName?: string;
  recordedByUsername?: string;
  createdAt?: string;
  storage: "global" | "legacy";
  legacyMosqueId?: string;
};

export type MergePlanResult =
  | {
      ok: true;
      targetStudentId: string;
      targetMosqueId: string;
      targetFullName: string;
      targetNormalizedName: string;
      needsRename: boolean;
      sourceStudents: MergeStudentRef[];
      attendanceToCreate: Array<{
        docId: string;
        attendedOn: string;
        recordedMosqueId: string;
        recordedMosqueName?: string;
        recordedById?: string;
        recordedByName?: string;
        recordedByUsername?: string;
        createdAt?: string;
      }>;
      docsToDelete: Array<{
        docId: string;
        storage: "global" | "legacy";
        legacyMosqueId?: string;
        studentId: string;
      }>;
      totalUniqueDates: number;
    }
  | {
      ok: false;
      reason: "invalid_selection" | "invalid_name" | "duplicate_name";
      message: string;
      existing?: string;
    };

export function planStudentMerge(input: {
  targetStudent: MergeStudentRef | null | undefined;
  allSelectedStudents: readonly MergeStudentRef[];
  desiredName: string;
  knownStudents: readonly MergeStudentRef[];
  attendanceRecords: readonly MergeAttendanceRecord[];
}): MergePlanResult {
  const { targetStudent, allSelectedStudents, desiredName, knownStudents, attendanceRecords } =
    input;

  const uniqueSelectedMap = new Map<string, MergeStudentRef>();
  for (const s of allSelectedStudents) {
    if (s.id && s.mosqueId && !uniqueSelectedMap.has(s.id)) {
      uniqueSelectedMap.set(s.id, s);
    }
  }

  if (!targetStudent || !targetStudent.id || !targetStudent.mosqueId) {
    return {
      ok: false,
      reason: "invalid_selection",
      message: "اختر الطالب الأساسي المراد الدمج إليه",
    };
  }

  uniqueSelectedMap.set(targetStudent.id, targetStudent);

  const sourceStudents = Array.from(uniqueSelectedMap.values()).filter(
    (s) => s.id !== targetStudent.id,
  );
  if (sourceStudents.length === 0) {
    return {
      ok: false,
      reason: "invalid_selection",
      message: "اختر طالبين على الأقل لتوحيدهما",
    };
  }

  const checkedName = validateStudentDisplayName(desiredName);
  if (!checkedName.valid || checkedName.full_name.split(" ").length < 2) {
    return {
      ok: false,
      reason: "invalid_name",
      message: "اكتب الاسم النهائي الموحد (الاسم والكنية على الأقل)",
    };
  }

  const mergingIds = new Set(uniqueSelectedMap.keys());
  for (const existing of knownStudents) {
    if (mergingIds.has(existing.id)) continue;
    // Check conflicts inside target mosque (and globally across mosques to match unique student check)
    const existingNorm = validateStudentDisplayName(existing.full_name).normalized_name;
    if (existingNorm && existingNorm === checkedName.normalized_name) {
      return {
        ok: false,
        reason: "duplicate_name",
        message: `الاسم «${existing.full_name}» مسجّل لطالب آخر غير محدد في الدمج`,
        existing: existing.full_name,
      };
    }
  }

  const sourceIdSet = new Set(sourceStudents.map((s) => s.id));
  const sourceMosqueById = new Map(sourceStudents.map((s) => [s.id, s.mosqueId]));

  // Sort chronologically first, then global before legacy so richest metadata wins per date
  const sortedRecords = [...attendanceRecords].sort((a, b) => {
    const dateCmp = a.attendedOn.localeCompare(b.attendedOn);
    if (dateCmp !== 0) return dateCmp;
    if (a.storage !== b.storage) return a.storage === "global" ? -1 : 1;
    return 0;
  });

  const claimedDates = new Set<string>();
  for (const rec of sortedRecords) {
    if (rec.studentId === targetStudent.id && STAFF_LIMITS.DATE_PATTERN.test(rec.attendedOn)) {
      claimedDates.add(rec.attendedOn);
    }
  }

  const attendanceToCreate: Array<{
    docId: string;
    attendedOn: string;
    recordedMosqueId: string;
    recordedMosqueName?: string;
    recordedById?: string;
    recordedByName?: string;
    recordedByUsername?: string;
    createdAt?: string;
  }> = [];

  const docsToDelete: Array<{
    docId: string;
    storage: "global" | "legacy";
    legacyMosqueId?: string;
    studentId: string;
  }> = [];

  const seenDeleteKey = new Set<string>();

  for (const rec of sortedRecords) {
    if (!sourceIdSet.has(rec.studentId)) continue;

    const delKey = `${rec.storage}:${rec.legacyMosqueId ?? ""}:${rec.docId}`;
    if (!seenDeleteKey.has(delKey)) {
      seenDeleteKey.add(delKey);
      docsToDelete.push({
        docId: rec.docId,
        storage: rec.storage,
        ...(rec.legacyMosqueId ? { legacyMosqueId: rec.legacyMosqueId } : {}),
        studentId: rec.studentId,
      });
    }

    if (!STAFF_LIMITS.DATE_PATTERN.test(rec.attendedOn)) continue;
    if (claimedDates.has(rec.attendedOn)) continue;

    claimedDates.add(rec.attendedOn);
    const fallbackMosqueId = sourceMosqueById.get(rec.studentId) ?? targetStudent.mosqueId;
    attendanceToCreate.push({
      docId: attendanceDocId(rec.attendedOn, targetStudent.id),
      attendedOn: rec.attendedOn,
      recordedMosqueId: rec.recordedMosqueId?.trim() || fallbackMosqueId,
      ...(rec.recordedMosqueName?.trim()
        ? { recordedMosqueName: rec.recordedMosqueName.trim() }
        : {}),
      ...(rec.recordedById ? { recordedById: rec.recordedById } : {}),
      ...(rec.recordedByName ? { recordedByName: rec.recordedByName } : {}),
      ...(rec.recordedByUsername ? { recordedByUsername: rec.recordedByUsername } : {}),
      ...(rec.createdAt ? { createdAt: rec.createdAt } : {}),
    });
  }

  return {
    ok: true,
    targetStudentId: targetStudent.id,
    targetMosqueId: targetStudent.mosqueId,
    targetFullName: checkedName.full_name,
    targetNormalizedName: checkedName.normalized_name,
    needsRename: targetStudent.full_name !== checkedName.full_name,
    sourceStudents,
    attendanceToCreate,
    docsToDelete,
    totalUniqueDates: claimedDates.size,
  };
}
