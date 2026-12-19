import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSessionUserCache,
  createStaffAccount,
  setupPrimaryAdmin,
  signSessionToken,
} from "@/lib/server/auth.server";
import {
  addStudent,
  createMosque,
  deleteStudent,
  getHiddenPublicStudentIds,
  getPublicLeaderboard,
  listStudents,
  recordAttendance,
  setResultsPublic,
  setStudentHiddenFromPublic,
} from "@/lib/server/data.server";
import { resetMemoryStoreForTesting } from "@/lib/server/memory-db.server";
import { Route as StudentsRoute } from "@/routes/api/students";

function getRouteHandler<T extends "GET" | "PATCH">(route: unknown, method: T) {
  const handlers = (
    route as {
      options?: {
        server?: { handlers?: Record<string, (ctx: { request: Request }) => Promise<Response>> };
      };
    }
  ).options?.server?.handlers;
  const handler = handlers?.[method];
  if (!handler) {
    throw new Error(`Expected ${method} handler on route`);
  }
  return handler;
}

describe("Hidden students from public leaderboard & admin RBAC", () => {
  beforeEach(() => {
    resetMemoryStoreForTesting();
    clearSessionUserCache();
  });

  it("hides marked students from getPublicLeaderboard while preserving them in listStudents and pruning on delete", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "main_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد النور" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    await setResultsPublic(mosque.id, true);

    const teacherRes = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم الحلقة",
      username: "teacher1",
      password: "Password123!",
      role: "teacher",
    });
    if (!teacherRes.ok) throw new Error("Expected teacher");

    const s1 = await addStudent(mosque.id, "أحمد الطالب", adminSetup.user.id);
    const s2 = await addStudent(mosque.id, "الأستاذ محمود المعلم", adminSetup.user.id);
    if (s1.status !== "created" || s2.status !== "created") throw new Error("Expected students");

    await recordAttendance(mosque.id, s1.student.id, "2026-11-15", adminSetup.user);
    await recordAttendance(mosque.id, s2.student.id, "2026-11-15", adminSetup.user);
    await recordAttendance(mosque.id, s2.student.id, "2026-11-16", adminSetup.user);

    // Initially both appear on leaderboard
    const initialLb = await getPublicLeaderboard(mosque.id);
    expect(initialLb?.rows.map((r) => r.full_name)).toEqual([
      "الأستاذ محمود المعلم",
      "أحمد الطالب",
    ]);

    // Teacher cannot toggle hidden_from_public via API
    const teacherToken = await signSessionToken(teacherRes.account.id);
    const patchHandler = getRouteHandler(StudentsRoute, "PATCH");
    const getHandler = getRouteHandler(StudentsRoute, "GET");

    const teacherPatchRes = await patchHandler({
      request: new Request("http://localhost:3000/api/students", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-requested-with": "rijal-client",
          cookie: `rijal_session=${teacherToken}`,
        },
        body: JSON.stringify({
          id: s2.student.id,
          mosqueId: mosque.id,
          hiddenFromPublic: true,
        }),
      }),
    });
    expect(teacherPatchRes.status).toBe(403);
    const teacherErr = (await teacherPatchRes.json()) as { error?: { message?: string } };
    expect(teacherErr.error?.message).toContain("للمدير فقط");

    // Primary admin toggles s2 hidden via API
    const adminToken = await signSessionToken(adminSetup.user.id);
    const adminPatchRes = await patchHandler({
      request: new Request("http://localhost:3000/api/students", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-requested-with": "rijal-client",
          cookie: `rijal_session=${adminToken}`,
        },
        body: JSON.stringify({
          id: s2.student.id,
          mosqueId: mosque.id,
          hiddenFromPublic: true,
        }),
      }),
    });
    expect(adminPatchRes.status).toBe(200);

    // Public leaderboard now excludes s2
    const hiddenLb = await getPublicLeaderboard(mosque.id);
    expect(hiddenLb?.rows).toEqual([{ full_name: "أحمد الطالب", days: 1 }]);

    // Staff listStudents & GET /api/students still show s2 with hidden_from_public: true
    const staffRoster = await listStudents(mosque.id);
    expect(staffRoster.find((x) => x.id === s2.student.id)?.hidden_from_public).toBe(true);
    expect(staffRoster.find((x) => x.id === s1.student.id)?.hidden_from_public).toBeUndefined();

    const getRes = await getHandler({
      request: new Request(
        `http://localhost:3000/api/students?mosqueId=${encodeURIComponent(mosque.id)}`,
        {
          headers: { cookie: `rijal_session=${adminToken}` },
        },
      ),
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { hiddenStudentIds: string[] };
    expect(getBody.hiddenStudentIds).toEqual([s2.student.id]);

    // Deleting s2 prunes the hidden ID
    await deleteStudent(mosque.id, s2.student.id);
    expect(Array.from(await getHiddenPublicStudentIds(mosque.id))).toEqual([]);

    // Re-hiding and unhiding s1 restores visibility
    await setStudentHiddenFromPublic(mosque.id, s1.student.id, true);
    expect((await getPublicLeaderboard(mosque.id))?.rows).toEqual([]);
    await setStudentHiddenFromPublic(mosque.id, s1.student.id, false);
    expect((await getPublicLeaderboard(mosque.id))?.rows).toEqual([
      { full_name: "أحمد الطالب", days: 1 },
    ]);
  });
});
