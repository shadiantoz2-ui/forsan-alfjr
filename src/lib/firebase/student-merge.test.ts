import { describe, expect, it } from "vitest";
import { planStudentMerge } from "./student-merge";

describe("planStudentMerge", () => {
  const s1 = { id: "s1", mosqueId: "m1", full_name: "محمد أحمد العتيبي" };
  const s2 = { id: "s2", mosqueId: "m1", full_name: "محمد احمد العتيبي" };
  const s3 = { id: "s3", mosqueId: "m2", full_name: "محمد العتيبي" };
  const other = { id: "s4", mosqueId: "m1", full_name: "خالد سعيد القحطاني" };

  it("rejects fewer than two selected students", () => {
    const res = planStudentMerge({
      targetStudent: s1,
      allSelectedStudents: [s1],
      desiredName: "محمد أحمد العتيبي",
      knownStudents: [s1, s2, other],
      attendanceRecords: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("invalid_selection");
  });

  it("rejects an invalid or single-word unified name", () => {
    const res = planStudentMerge({
      targetStudent: s1,
      allSelectedStudents: [s1, s2],
      desiredName: "محمد",
      knownStudents: [s1, s2],
      attendanceRecords: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("invalid_name");
  });

  it("rejects unifying into a name already held by a non-selected student", () => {
    const res = planStudentMerge({
      targetStudent: s1,
      allSelectedStudents: [s1, s2],
      desiredName: "خالد سعيد القحطاني",
      knownStudents: [s1, s2, other],
      attendanceRecords: [],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("duplicate_name");
  });

  it("allows adopting one of the merged students' names and consolidates unique dates", () => {
    const res = planStudentMerge({
      targetStudent: s1,
      allSelectedStudents: [s1, s2, s3],
      desiredName: "محمد العتيبي",
      knownStudents: [s1, s2, s3, other],
      attendanceRecords: [
        // Target already has 2026-12-01
        {
          docId: "2026-12-01_s1",
          studentId: "s1",
          attendedOn: "2026-12-01",
          recordedMosqueId: "m1",
          storage: "global",
        },
        // s2 also has 2026-12-01 (overlap -> skip create, still delete) and 2026-12-02 (new)
        {
          docId: "2026-12-01_s2",
          studentId: "s2",
          attendedOn: "2026-12-01",
          recordedMosqueId: "m1",
          storage: "global",
        },
        {
          docId: "2026-12-02_s2",
          studentId: "s2",
          attendedOn: "2026-12-02",
          recordedMosqueId: "m1",
          storage: "legacy",
          legacyMosqueId: "m1",
        },
        // s3 has both global and legacy for 2026-12-03 -> create ONCE with global metadata, delete BOTH
        {
          docId: "2026-12-03_s3",
          studentId: "s3",
          attendedOn: "2026-12-03",
          recordedMosqueId: "m2",
          recordedMosqueName: "مسجد الخنساء",
          storage: "global",
        },
        {
          docId: "2026-12-03_s3",
          studentId: "s3",
          attendedOn: "2026-12-03",
          recordedMosqueId: "m2",
          storage: "legacy",
          legacyMosqueId: "m2",
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.targetStudentId).toBe("s1");
    expect(res.targetMosqueId).toBe("m1");
    expect(res.targetFullName).toBe("محمد العتيبي");
    expect(res.needsRename).toBe(true);
    expect(res.sourceStudents.map((s) => s.id)).toEqual(["s2", "s3"]);
    expect(res.totalUniqueDates).toBe(3);

    expect(res.attendanceToCreate).toEqual([
      {
        docId: "2026-12-02_s1",
        attendedOn: "2026-12-02",
        recordedMosqueId: "m1",
      },
      {
        docId: "2026-12-03_s1",
        attendedOn: "2026-12-03",
        recordedMosqueId: "m2",
        recordedMosqueName: "مسجد الخنساء",
      },
    ]);

    expect(res.docsToDelete).toHaveLength(4);
  });
});
