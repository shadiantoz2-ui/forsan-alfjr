import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAllAssistantConversations,
  createAssistantConversation,
  createAssistantNote,
  listAssistantConversations,
  listAssistantNotes,
} from "@/lib/server/assistant-db.server";
import {
  clearSessionUserCache,
  createStaffAccount,
  deleteStaffAccount,
  setupPrimaryAdmin,
  signSessionToken,
} from "@/lib/server/auth.server";
import {
  addStudent,
  createMosque,
  deleteAttendanceAuthorized,
  deleteMosque,
  deleteStudent,
  listAllAttendance,
  listStudents,
  recordAttendance,
} from "@/lib/server/data.server";
import { getMemoryStore, resetMemoryStoreForTesting } from "@/lib/server/memory-db.server";
import type { StaffSessionUser } from "@/lib/types";
import { Route as AttendanceRoute } from "@/routes/api/attendance";
import { Route as MosquesRoute } from "@/routes/api/mosques";
import { Route as StaffRoute } from "@/routes/api/staff";
import { Route as StudentsRoute } from "@/routes/api/students";

function getDeleteHandler(route: unknown) {
  const handlers = (
    route as {
      options?: {
        server?: { handlers?: { DELETE?: (ctx: { request: Request }) => Promise<Response> } };
      };
    }
  ).options?.server?.handlers;
  if (!handlers?.DELETE) {
    throw new Error("Expected DELETE handler on route");
  }
  return handlers.DELETE;
}

describe("Database & Firebase synchronized deletions", () => {
  beforeEach(() => {
    resetMemoryStoreForTesting();
    clearSessionUserCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("deletes mosques by slug or normalized name and removes related records", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "main_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد الأنوار" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    await addStudent(mosque.id, "أحمد علي", adminSetup.user.id);
    await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم الأنوار",
      username: "anwar_teacher",
      password: "Password123!",
      role: "teacher",
    });

    const mem = getMemoryStore();
    mem.assistantToolLogs.push({
      id: "log-1",
      userId: adminSetup.user.id,
      mosqueId: mosque.id,
      toolName: "list_students",
      createdAt: new Date().toISOString(),
    });

    expect(
      await deleteMosque("firestore_mosque_999", {
        name: "مسجد الانوار",
      }),
    ).toBe(true);

    expect(mem.mosques.has(mosque.id)).toBe(false);
    expect(mem.mosqueDatabases.has(mosque.id)).toBe(false);
    expect(mem.assistantToolLogs.length).toBe(0);
    expect(Array.from(mem.staffAccounts.values()).some((a) => a.mosqueId === mosque.id)).toBe(
      false,
    );
  });

  it("matches staff accounts by uid, email, or username and cleans up assistant data", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "primary_root",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد الفرقان" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const teacherRes = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم الفرقان",
      username: "furqan_t1",
      password: "Password123!",
      role: "teacher",
      email: "furqan_t1@rijal-alfajr.app",
    });
    if (!teacherRes.ok) throw new Error("Expected teacher");

    const mem = getMemoryStore();
    const stored = mem.staffAccounts.get(teacherRes.account.id)!;
    mem.staffAccounts.set(stored.id, { ...stored, firebaseUid: "fb_uid_teacher_1" });

    await createAssistantNote(stored.id, { title: "ملاحظة", content: "محتوى" }, mosque.id);
    await createAssistantConversation(stored.id, "محادثة", mosque.id);

    // Simulate a sub-admin whose session originated from Firestore (different mosqueId, same mosqueName)
    const firestoreSubAdmin: StaffSessionUser = {
      id: "fb_sub_admin_uid",
      name: "مدير الفرقان",
      username: "sub_furqan",
      role: "admin",
      isPrimaryAdmin: false,
      mosqueId: "firestore_furqan_doc",
      mosqueName: "مسجد الفرقان",
    };

    const delRes = await deleteStaffAccount(firestoreSubAdmin, "emailDocKey_furqan_t1", {
      uid: "fb_uid_teacher_1",
      email: "furqan_t1@rijal-alfajr.app",
      username: "furqan_t1",
    });
    expect(delRes.ok).toBe(true);
    expect(mem.staffAccounts.has(stored.id)).toBe(false);
    expect(await listAssistantNotes(stored.id)).toEqual([]);
    expect(await listAssistantConversations(stored.id)).toEqual([]);
  });

  it("deletes students by normalizedName fallback and cascades attendance", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "student_del_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد بدر" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const added = await addStudent(mosque.id, "أحمد محمد علي", adminSetup.user.id);
    if (added.status !== "created") throw new Error("Expected student");
    await recordAttendance(mosque.id, added.student.id, "2026-12-01", adminSetup.user);

    // Non-existent mosque returns false cleanly instead of throwing
    expect(await deleteStudent("non_existent_mosque", "s-1")).toBe(false);

    // Different Firestore student ID matched by fullName + mosqueName
    expect(
      await deleteStudent("firestore_badr_id", "firestore_student_id", {
        fullName: "احمد محمد علي",
        mosqueName: "مسجد بدر",
      }),
    ).toBe(true);

    expect(await listStudents(mosque.id)).toEqual([]);
    expect(await listAllAttendance(mosque.id)).toEqual([]);
  });

  it("deletes attendance across ID shapes, normalized name hints, and teacher ownership checks", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "att_del_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد أحد" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const teacher1 = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم 1",
      username: "ohud_t1",
      password: "Password123!",
      role: "teacher",
    });
    const teacher2 = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم 2",
      username: "ohud_t2",
      password: "Password123!",
      role: "teacher",
    });
    if (!teacher1.ok || !teacher2.ok) throw new Error("Expected teachers");

    const st = await addStudent(mosque.id, "خالد عبد الله", adminSetup.user.id);
    if (st.status !== "created") throw new Error("Expected student");

    await recordAttendance(mosque.id, st.student.id, "2026-12-02", {
      id: teacher1.account.id,
      name: teacher1.account.name,
      username: teacher1.account.username,
      role: "teacher",
      isPrimaryAdmin: false,
      mosqueId: mosque.id,
    });

    // Another teacher cannot delete teacher1's record
    const blocked = await deleteAttendanceAuthorized(
      mosque.id,
      `2026-12-02_${st.student.id}`,
      undefined,
      { id: teacher2.account.id, username: teacher2.account.username },
    );
    expect(blocked).toEqual({ deleted: false, forbidden: true });

    // Owner teacher can delete using composite doc ID or normalized student name hint
    const allowed = await deleteAttendanceAuthorized(
      mosque.id,
      "2026-12-02_firestore_student_99",
      {
        studentName: "خالد عبدالله",
        attendedOn: "2026-12-02",
      },
      { id: teacher1.account.id, username: teacher1.account.username },
    );
    expect(allowed).toEqual({ deleted: true });
    expect(await listAllAttendance(mosque.id)).toEqual([]);
  });

  it("DELETE API handlers sync deletions between DB and Firestore depending on X-Skip-Firestore-Sync", async () => {
    const adminSetup = await setupPrimaryAdmin({
      name: "المدير الأساسي",
      username: "api_root_admin",
      password: "Password123!",
    });
    if (!adminSetup.ok) throw new Error("Expected primary admin");

    const mRes = await createMosque({ name: "مسجد القبلتين" }, adminSetup.user.id);
    if (!mRes.ok) throw new Error("Expected mosque");
    const mosque = mRes.mosque;

    const student = await addStudent(mosque.id, "سعيد حسن", adminSetup.user.id);
    if (student.status !== "created") throw new Error("Expected student");
    await recordAttendance(mosque.id, student.student.id, "2026-12-03", adminSetup.user);

    const staff = await createStaffAccount(adminSetup.user.id, {
      mosqueId: mosque.id,
      name: "معلم القبلتين",
      username: "qiblatayn_t",
      password: "Password123!",
      role: "teacher",
      email: "qiblatayn_t@rijal-alfajr.app",
    });
    if (!staff.ok) throw new Error("Expected staff");

    const sessionToken = await signSessionToken(adminSetup.user.id);

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    // 1) Client Firestore-first delete sets X-Skip-Firestore-Sync: 1 -> deletes DB via hints, does NOT call Firestore REST
    const deleteAttendanceHandler = getDeleteHandler(AttendanceRoute);
    const skipAttRes = await deleteAttendanceHandler({
      request: new Request("http://localhost:3000/api/attendance", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          id: "2026-12-03_firestore_stu",
          mosqueId: "firestore_mosque_alias",
          mosqueName: "مسجد القبلتين",
          studentName: "سعيد حسن",
          attendedOn: "2026-12-03",
        }),
      }),
    });
    expect(skipAttRes.status).toBe(200);
    expect(await skipAttRes.json()).toEqual({ ok: true, deleted: true });
    expect(await listAllAttendance(mosque.id)).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2) Client student delete with X-Skip-Firestore-Sync returns 200 even if student only existed in Firestore
    const deleteStudentsHandler = getDeleteHandler(StudentsRoute);
    const fsOnlyStudentRes = await deleteStudentsHandler({
      request: new Request("http://localhost:3000/api/students", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          id: "firestore_only_student",
          mosqueId: mosque.id,
          fullName: "طالب غير موجود محليا",
        }),
      }),
    });
    expect(fsOnlyStudentRes.status).toBe(200);
    expect(await fsOnlyStudentRes.json()).toEqual({ ok: true, deleted: false });

    // 3) Student deleted by fullName hint
    const skipStudentRes = await deleteStudentsHandler({
      request: new Request("http://localhost:3000/api/students", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          id: "firestore_s1",
          mosqueId: "firestore_mosque_alias",
          mosqueName: "مسجد القبلتين",
          fullName: "سعيد حسن",
        }),
      }),
    });
    expect(skipStudentRes.status).toBe(200);
    expect(await skipStudentRes.json()).toEqual({ ok: true, deleted: true });
    expect(await listStudents(mosque.id)).toEqual([]);

    // 4) Staff delete by username hint
    const deleteStaffHandler = getDeleteHandler(StaffRoute);
    const skipStaffRes = await deleteStaffHandler({
      request: new Request("http://localhost:3000/api/staff", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          id: "firestore_staff_key",
          username: "qiblatayn_t",
        }),
      }),
    });
    expect(skipStaffRes.status).toBe(200);
    expect(getMemoryStore().staffAccounts.has(staff.account.id)).toBe(false);

    // 5) Mosque delete by name hint
    const deleteMosquesHandler = getDeleteHandler(MosquesRoute);
    const skipMosqueRes = await deleteMosquesHandler({
      request: new Request("http://localhost:3000/api/mosques", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          "x-skip-firestore-sync": "1",
          authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          id: "firestore_mosque_alias",
          name: "مسجد القبلتين",
        }),
      }),
    });
    expect(skipMosqueRes.status).toBe(200);
    expect(getMemoryStore().mosques.has(mosque.id)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 6) Verify assistant-db clearAllAssistantConversations clears scoped notes/conversations cleanly
    const m2 = await createMosque({ name: "مسجد السلام" }, adminSetup.user.id);
    if (!m2.ok) throw new Error("Expected m2");
    await createAssistantConversation(adminSetup.user.id, "محادثة السلام", m2.mosque.id);
    expect((await listAssistantConversations(adminSetup.user.id)).length).toBe(1);
    await clearAllAssistantConversations(adminSetup.user.id, m2.mosque.id);
    expect((await listAssistantConversations(adminSetup.user.id)).length).toBe(0);

    // 7) Direct DELETE without X-Skip-Firestore-Sync deletes BOTH local DB and Firestore REST
    const restUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        restUrls.push(`${method} ${url}`);
        if (url.includes(":runQuery")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (method === "GET" && url.includes(`/documents/mosques/${m2.mosque.id}`)) {
          return new Response(
            JSON.stringify({
              name: `projects/p/databases/d/documents/mosques/${m2.mosque.id}`,
              fields: {
                name: { stringValue: "مسجد السلام" },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const dualDeleteRes = await deleteMosquesHandler({
      request: new Request("http://localhost:3000/api/mosques", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "rijal-client",
          cookie: `rijal_session=${encodeURIComponent(sessionToken)}`,
          authorization: "Bearer fbHeader.fbPayload.fbSignature",
        },
        body: JSON.stringify({ id: m2.mosque.id }),
      }),
    });
    expect(dualDeleteRes.status).toBe(200);
    expect(await dualDeleteRes.json()).toEqual({ ok: true, deleted: true });
    expect(getMemoryStore().mosques.has(m2.mosque.id)).toBe(false);
    expect(
      restUrls.some(
        (u) => u.startsWith("DELETE ") && u.includes(`/documents/mosques/${m2.mosque.id}`),
      ),
    ).toBe(true);
  });
});
