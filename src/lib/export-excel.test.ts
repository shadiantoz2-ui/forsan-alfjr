import { describe, expect, it } from "vitest";
import {
  buildAttendanceWorkbook,
  buildMultiMosqueAttendanceWorkbook,
  resolveStudentRoleLabel,
} from "./export-excel";
import type { AttendanceRow, Student } from "./types";

describe("Excel export with hidden teacher designation", () => {
  const students: Student[] = [
    { id: "s1", full_name: "أحمد الطالب", created_at: "2026-11-01T00:00:00Z" },
    {
      id: "t1",
      full_name: "الأستاذ خالد المعلم",
      created_at: "2026-11-01T00:00:00Z",
      hidden_from_public: true,
    },
  ];

  const attendance: AttendanceRow[] = [
    {
      id: "a1",
      student_id: "s1",
      attended_on: "2026-11-10",
      created_at: "2026-11-10T05:00:00Z",
    },
    {
      id: "a2",
      student_id: "t1",
      attended_on: "2026-11-10",
      created_at: "2026-11-10T05:01:00Z",
    },
    {
      id: "a3",
      student_id: "t1",
      attended_on: "2026-11-11",
      created_at: "2026-11-11T05:01:00Z",
    },
  ];

  it("maps hidden_from_public students to معلم and visible students to طالب", () => {
    expect(resolveStudentRoleLabel({ hidden_from_public: true })).toBe("معلم");
    expect(resolveStudentRoleLabel({ hidden_from_public: false })).toBe("طالب");
    expect(resolveStudentRoleLabel({})).toBe("طالب");
  });

  it("adds الصفة column with معلم/طالب and green date fills shifted by 1 column in single-mosque workbook", async () => {
    const wb = await buildAttendanceWorkbook(students, attendance);
    const grid = wb.getWorksheet("جدول الحضور");
    const list = wb.getWorksheet("أيام حضور كل طالب");
    expect(grid).toBeDefined();
    expect(list).toBeDefined();

    const headerRow = grid!.getRow(1);
    expect(headerRow.getCell(1).value).toBe("#");
    expect(headerRow.getCell(2).value).toBe("الاسم والكنية");
    expect(headerRow.getCell(3).value).toBe("الصفة");
    expect(headerRow.getCell(4).value).toBe("عدد أيام الحضور");
    expect(String(headerRow.getCell(5).value)).toContain("2026-11-10");

    const row1 = grid!.getRow(2);
    expect(row1.getCell(2).value).toBe("أحمد الطالب");
    expect(row1.getCell(3).value).toBe("طالب");
    expect(row1.getCell(4).value).toBe(1);
    expect(row1.getCell(5).value).toBe("✓");
    expect((row1.getCell(5).fill as { fgColor?: { argb?: string } })?.fgColor?.argb).toBe(
      "FFD8F0DF",
    );
    expect(row1.getCell(6).value).toBe("");

    const row2 = grid!.getRow(3);
    expect(row2.getCell(2).value).toBe("الأستاذ خالد المعلم");
    expect(row2.getCell(3).value).toBe("معلم");
    expect(row2.getCell(4).value).toBe(2);
    expect(row2.getCell(5).value).toBe("✓");
    expect(row2.getCell(6).value).toBe("✓");
    expect((row2.getCell(6).fill as { fgColor?: { argb?: string } })?.fgColor?.argb).toBe(
      "FFD8F0DF",
    );

    const listHeader = list!.getRow(1);
    expect(listHeader.getCell(3).value).toBe("الصفة");
    expect(list!.getRow(2).getCell(3).value).toBe("طالب");
    expect(list!.getRow(3).getCell(3).value).toBe("معلم");
  });

  it("adds الصفة column to multi-mosque workbooks", async () => {
    const wb = await buildMultiMosqueAttendanceWorkbook([
      {
        mosqueName: "مسجد الحسنين",
        students,
        attendance,
      },
    ]);
    const sheet = wb.getWorksheet("مسجد الحسنين");
    expect(sheet).toBeDefined();
    expect(sheet!.getRow(1).getCell(3).value).toBe("الصفة");
    expect(sheet!.getRow(2).getCell(3).value).toBe("طالب");
    expect(sheet!.getRow(3).getCell(3).value).toBe("معلم");
  });
});
