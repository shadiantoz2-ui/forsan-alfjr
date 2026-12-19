import { describe, expect, it } from "vitest";
import {
  attendanceDocId,
  canCreatePrimaryAdmin,
  canDeleteStaffAccount,
  canEditStaffAccount,
  canRoleEnterData,
  computePublicLeaderboard,
  diagnoseStudentDocForRules,
  emailDocKey,
  formatAttendanceRecorderLabel,
  isStudentHiddenBySources,
  normalizePastAttendanceDates,
  resolveRoleForAccount,
  STAFF_LIMITS,
  validateStaffAccountInput,
} from "./domain";

describe("Firebase Staff & Attendance Domain", () => {
  it("produces safe Firestore IDs matching firestore.rules", () => {
    expect(emailDocKey("Teacher.One@rijal-alfajr.app ")).toBe("teacher_one_rijal_alfajr_app");
    expect(emailDocKey("ahmad+fajr@gmail.com")).toMatch(STAFF_LIMITS.ID_PATTERN);
  });

  it("produces deterministic date_student attendance IDs", () => {
    expect(attendanceDocId("2026-11-24", "stu_1")).toBe("2026-11-24_stu_1");
    expect(attendanceDocId("2026-11-24", "stu_1")).toMatch(STAFF_LIMITS.ID_PATTERN);
  });

  it("grants teacher or admin only when UID and email match staff profile doc", () => {
    expect(
      resolveRoleForAccount("uid-1", "teacher1@rijal-alfajr.app", {
        uid: "uid-1",
        email: "teacher1@rijal-alfajr.app",
        role: "teacher",
      }),
    ).toBe("teacher");
    expect(
      resolveRoleForAccount("uid-2", "admin@rijal-alfajr.app", {
        uid: "uid-2",
        email: "admin@rijal-alfajr.app",
        role: "admin",
      }),
    ).toBe("admin");
    expect(
      resolveRoleForAccount("uid-attacker", "other@rijal-alfajr.app", {
        uid: "uid-2",
        email: "admin@rijal-alfajr.app",
        role: "admin",
      }),
    ).toBeNull();
    expect(resolveRoleForAccount("uid-3", "unknown@rijal-alfajr.app", null)).toBeNull();
  });

  it("validates staff username, password, and display name against blueprint limits", () => {
    expect(
      validateStaffAccountInput({
        name: "  أحمد   المعلم  ",
        username: "Ahmad.1",
        password: "secret123",
        role: "teacher",
      }),
    ).toEqual({
      ok: true,
      name: "أحمد المعلم",
      username: "ahmad.1",
      email: "ahmad.1@rijal-alfajr.app",
      role: "teacher",
    });

    expect(
      validateStaffAccountInput({
        name: "أ",
        username: "ahmad",
        password: "secret123",
        role: "teacher",
      }).ok,
    ).toBe(false);
    expect(
      validateStaffAccountInput({
        name: "أحمد",
        username: "a b",
        password: "secret123",
        role: "admin",
      }).ok,
    ).toBe(false);
    expect(
      validateStaffAccountInput({ name: "أحمد", username: "ahmad", password: "123", role: "admin" })
        .ok,
    ).toBe(false);
    expect(
      validateStaffAccountInput({
        name: "أحمد",
        username: "ahmad",
        role: "admin",
        requirePassword: false,
      }).ok,
    ).toBe(true);
  });

  it("computes public leaderboard sorted descending by days then Arabic name and excludes hidden teachers", () => {
    const rows = computePublicLeaderboard(
      [
        { id: "s1", full_name: "بدر العتيبي" },
        { id: "s2", full_name: "أحمد القحطاني" },
        { id: "s3", full_name: "خالد الدوسري" },
        { id: "t1", full_name: "الأستاذ محمد", hidden_from_public: true },
      ],
      [
        { student_id: "s1" },
        { student_id: "s2" },
        { student_id: "s2" },
        { student_id: "s3" },
        { student_id: "t1" },
        { student_id: "t1" },
        { student_id: "t1" },
      ],
    );
    expect(rows).toEqual([
      { full_name: "أحمد القحطاني", days: 2 },
      { full_name: "بدر العتيبي", days: 1 },
      { full_name: "خالد الدوسري", days: 1 },
    ]);
  });

  it("normalizes, sorts, and filters past attendance dates against maxDate and existing records", () => {
    const existing = new Set(["2026-11-22", "2026-11-24"]);
    const res = normalizePastAttendanceDates(
      ["2026-11-23", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-29", "invalid"],
      "2026-11-24",
      existing,
    );
    expect(res).toEqual({
      validDates: ["2026-11-21", "2026-11-23"],
      skippedCount: 1,
    });
  });

  it("enforces teacher data entry toggle while always allowing admins", () => {
    expect(canRoleEnterData("admin", true)).toBe(true);
    expect(canRoleEnterData("admin", false)).toBe(true);
    expect(canRoleEnterData("teacher", true)).toBe(true);
    expect(canRoleEnterData("teacher", false)).toBe(false);
  });

  it("formats attendance recorder name cleanly with fallback", () => {
    expect(formatAttendanceRecorderLabel("  عمران الصغير  ")).toBe("عمران الصغير");
    expect(formatAttendanceRecorderLabel("   ")).toBe("غير معروف");
    expect(formatAttendanceRecorderLabel(null)).toBe("غير معروف");
  });

  it("allows primary admins to delete other non-bootstrap primary admins while protecting bootstrap and self", () => {
    const primaryActor = {
      uid: "primary-2",
      role: "admin" as const,
      isPrimaryAdmin: true,
      mosqueId: null,
    };
    const subAdminActor = {
      uid: "sub-1",
      role: "admin" as const,
      isPrimaryAdmin: false,
      mosqueId: "mosque-a",
    };

    expect(
      canDeleteStaffAccount(primaryActor, {
        uid: "primary-3",
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
        isBootstrapAdmin: false,
      }),
    ).toBe(true);

    expect(
      canDeleteStaffAccount(primaryActor, {
        uid: "primary-1",
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
        isBootstrapAdmin: true,
      }),
    ).toBe(false);

    expect(
      canDeleteStaffAccount(primaryActor, {
        uid: "primary-2",
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
        isBootstrapAdmin: false,
      }),
    ).toBe(false);

    expect(
      canDeleteStaffAccount(subAdminActor, {
        uid: "primary-3",
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
        isBootstrapAdmin: false,
      }),
    ).toBe(false);

    expect(
      canDeleteStaffAccount(subAdminActor, {
        uid: "teacher-a",
        role: "teacher",
        isPrimaryAdmin: false,
        mosqueId: "mosque-a",
      }),
    ).toBe(true);

    expect(
      canDeleteStaffAccount(subAdminActor, {
        uid: "teacher-b",
        role: "teacher",
        isPrimaryAdmin: false,
        mosqueId: "mosque-b",
      }),
    ).toBe(false);

    expect(
      canEditStaffAccount(primaryActor, {
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
      }),
    ).toBe(true);

    expect(
      canEditStaffAccount(subAdminActor, {
        role: "admin",
        isPrimaryAdmin: true,
        mosqueId: null,
      }),
    ).toBe(false);
  });

  it("allows only the main bootstrap admin to create primary admin accounts", () => {
    expect(
      canCreatePrimaryAdmin({ role: "admin", isPrimaryAdmin: true, isBootstrapAdmin: true }),
    ).toBe(true);
    expect(
      canCreatePrimaryAdmin({ role: "admin", isPrimaryAdmin: true, isBootstrapAdmin: false }),
    ).toBe(false);
    expect(canCreatePrimaryAdmin({ role: "admin", isPrimaryAdmin: true })).toBe(false);
    expect(
      canCreatePrimaryAdmin({ role: "admin", isPrimaryAdmin: false, isBootstrapAdmin: false }),
    ).toBe(false);
    expect(canCreatePrimaryAdmin({ role: "teacher", isPrimaryAdmin: false })).toBe(false);
  });

  it("diagnoses student document fields against firestore.rules isValidStudent", () => {
    const validDoc = {
      mosqueId: "mosque_1",
      full_name: "أحمد محمد علي",
      normalized_name: "احمد محمد علي",
      hidden_from_public: true,
      createdAt: { seconds: 1700000000, toDate: () => new Date() },
      updatedAt: { seconds: 1700000000, toDate: () => new Date() },
      createdByUid: "uid_admin_1",
    };
    expect(diagnoseStudentDocForRules(validDoc, "mosque_1")).toEqual([]);

    const legacyIssues = diagnoseStudentDocForRules(
      {
        mosqueId: "mosque_other",
        full_name: "أحمد محمد",
        normalized_name: "احمد محمد",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: { seconds: 1700000000 },
        legacy_flag: true,
      },
      "mosque_1",
    );
    expect(legacyIssues).toContain("حقل مفقود: createdByUid");
    expect(legacyIssues).toContain("حقل غير متوقع: legacy_flag");
    expect(legacyIssues).toContain("عدم تطابق mosqueId");
    expect(legacyIssues).toContain("createdAt ليس Timestamp");
  });

  it("resolves hidden state from shared hidden_students collection and legacy student flag", () => {
    const hiddenIds = new Set(["s_hidden"]);
    expect(isStudentHiddenBySources("s_hidden", hiddenIds, undefined)).toBe(true);
    expect(isStudentHiddenBySources("s_hidden", hiddenIds, false)).toBe(true);
    expect(isStudentHiddenBySources("s_legacy", hiddenIds, true)).toBe(true);
    expect(isStudentHiddenBySources("s_visible", hiddenIds, false)).toBe(false);
    expect(isStudentHiddenBySources("s_visible", null, undefined)).toBe(false);
  });
});
