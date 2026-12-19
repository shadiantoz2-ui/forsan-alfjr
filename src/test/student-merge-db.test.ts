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
  listAllAttendance,
  listStudentAttendance,
  listStudents,
  mergeStudentsInDb,
  recordAttendance,
} from "@/lib/server/data.server";
import { resetMemoryStoreForTesting } from "@/lib/server/memory-db.server";
import { Route as StudentsRoute } from "@/routes/api/students";

function getPostHandler(route: unknown) {
  const handlers = (
    route as {
      options?: {
        server?: { handlers?: { POST?: (ctx: { request: Request }) => Promise<Response> } };
      };
    }
  ).options?.server?.handlers;
  if (!handlers?.POST) {
    throw new Error("Expected POST handler on route");
  }
  return handlers.POST;
}

describe("Primary admin student merge & attendance consolidation", () => {
  beforeEach(() => {
    resetMemoryStoreForTesting();
    clearSessionUserCache();
  });

  it("merges duplicate students, deduplicates attendance dates, and enforces primary admin RBAC", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "main_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد الحسنين" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const subAdminRes = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "مدير فرعي",
      username: "sub_admin",
      password: "Password123!",
      role: "admin",
    });
    if (!subAdminRes.ok) throw new Error("Expected sub admin");

    const s1 = await addStudent(mosque.id, "عبد الله القحطاني", adminSetup.user.id);
    const s2 = await addStudent(mosque.id, "عبدالله سعيد القحطاني", adminSetup.user.id);
    const s3 = await addStudent(mosque.id, "ع. القحطاني", adminSetup.user.id);
    if (s1.status !== "created" || s2.status !== "created" || s3.status !== "created") {
      throw new Error("Expected created students");
    }

    await recordAttendance(mosque.id, s1.student.id, "2026-12-01", adminSetup.user);
    await recordAttendance(mosque.id, s2.student.id, "2026-12-01", adminSetup.user);
    await recordAttendance(mosque.id, s2.student.id, "2026-12-02", adminSetup.user);
    await recordAttendance(mosque.id, s3.student.id, "2026-12-03", adminSetup.user);

    const subAdminActor = {
      id: subAdminRes.account.id,
      name: subAdminRes.account.name,
      username: subAdminRes.account.username,
      role: subAdminRes.account.role,
      isPrimaryAdmin: subAdminRes.account.isPrimaryAdmin,
      mosqueId: subAdminRes.account.mosqueId,
    };

    // Non-primary sub-admin must be blocked
    const blocked = await mergeStudentsInDb({
      targetMosqueId: mosque.id,
      targetStudentId: s1.student.id,
      targetName: "عبد الله سعيد القحطاني",
      sourceStudents: [{ id: s2.student.id }, { id: s3.student.id }],
      actor: subAdminActor,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.status).toBe(403);

    // POST /api/students mode=merge also rejects sub-admin
    const postStudents = getPostHandler(StudentsRoute);
    const subToken = await signSessionToken(subAdminRes.account.id);
    const forbiddenRes = await postStudents({
      request: new Request("http://localhost:3000/api/students", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `rijal_session=${subToken}`,
          "x-requested-with": "rijal-client",
        },
        body: JSON.stringify({
          mode: "merge",
          mosqueId: mosque.id,
          targetStudentId: s1.student.id,
          targetName: "عبد الله سعيد القحطاني",
          sourceStudents: [{ id: s2.student.id }],
        }),
      }),
    });
    expect(forbiddenRes.status).toBe(403);

    // Primary admin succeeds via HTTP endpoint
    const adminToken = await signSessionToken(adminSetup.user.id);
    const okRes = await postStudents({
      request: new Request("http://localhost:3000/api/students", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `rijal_session=${adminToken}`,
          "x-requested-with": "rijal-client",
        },
        body: JSON.stringify({
          mode: "merge",
          mosqueId: mosque.id,
          targetStudentId: s1.student.id,
          targetName: "عبد الله سعيد القحطاني",
          sourceStudents: [
            { id: s2.student.id, mosqueId: mosque.id },
            { id: s3.student.id, mosqueId: mosque.id },
          ],
        }),
      }),
    });
    expect(okRes.status).toBe(200);
    const payload = (await okRes.json()) as {
      ok: boolean;
      mergedCount: number;
      migratedAttendanceCount: number;
      targetStudent: { id: string; full_name: string };
    };
    expect(payload.ok).toBe(true);
    expect(payload.mergedCount).toBe(2);
    expect(payload.migratedAttendanceCount).toBe(2);
    expect(payload.targetStudent.full_name).toBe("عبد الله سعيد القحطاني");

    const remainingStudents = await listStudents(mosque.id);
    expect(remainingStudents).toHaveLength(1);
    expect(remainingStudents[0]?.full_name).toBe("عبد الله سعيد القحطاني");

    const targetAttendance = await listStudentAttendance(mosque.id, s1.student.id);
    expect(targetAttendance.map((r) => r.attended_on).sort()).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);

    const allAttendance = await listAllAttendance(mosque.id);
    expect(allAttendance).toHaveLength(3);
  });

  it("syncs merge via mosqueName hint and succeeds cleanly when mosque exists only in Firestore", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "main_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد النور" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const s1 = await addStudent(mosque.id, "جود سامر الحكيم", adminSetup.user.id);
    const s2 = await addStudent(mosque.id, "جود سامر حكيم", adminSetup.user.id);
    if (s1.status !== "created" || s2.status !== "created") {
      throw new Error("Expected created students");
    }
    await recordAttendance(mosque.id, s2.student.id, "2026-12-10", adminSetup.user);

    const postStudents = getPostHandler(StudentsRoute);
    const adminToken = await signSessionToken(adminSetup.user.id);

    // 1) Mosque ID is a Firestore alias ID, matched locally by mosqueName
    const aliasSyncRes = await postStudents({
      request: new Request("http://localhost:3000/api/students", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `rijal_session=${adminToken}`,
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
        },
        body: JSON.stringify({
          mode: "merge",
          mosqueId: "firestore_mosque_only_id",
          mosqueName: "مسجد النور",
          targetStudentId: s1.student.id,
          targetName: "جود سامر الحكيم",
          sourceStudents: [{ id: s2.student.id, mosqueId: "firestore_mosque_only_id" }],
        }),
      }),
    });
    expect(aliasSyncRes.status).toBe(200);
    expect(await listStudents(mosque.id)).toHaveLength(1);
    expect(
      (await listStudentAttendance(mosque.id, s1.student.id)).map((r) => r.attended_on),
    ).toEqual(["2026-12-10"]);

    // 2) Mosque exists ONLY in Firestore (not in local DB at all) -> returns 200 instead of 404 "المسجد غير موجود"
    const fsOnlyRes = await postStudents({
      request: new Request("http://localhost:3000/api/students", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `rijal_session=${adminToken}`,
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
        },
        body: JSON.stringify({
          mode: "merge",
          mosqueId: "unlinked_firestore_mosque",
          mosqueName: "مسجد آخر غير مزامن",
          targetStudentId: "fs_target_1",
          targetName: "جود سامر الحكيم",
          sourceStudents: [{ id: "fs_source_2", mosqueId: "unlinked_firestore_mosque" }],
        }),
      }),
    });
    expect(fsOnlyRes.status).toBe(200);
    expect(await fsOnlyRes.json()).toEqual({
      ok: true,
      mergedCount: 0,
      migratedAttendanceCount: 0,
      targetStudent: null,
    });
  });
});
