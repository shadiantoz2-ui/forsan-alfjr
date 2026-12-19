import { createFileRoute } from "@tanstack/react-router";
import { canRoleEnterData, TEACHER_ENTRY_BLOCKED_MESSAGE } from "@/lib/firebase/domain";
import { deleteStudentRest, extractBearerToken } from "@/lib/firebase/rest.server";
import {
  mosqueExists,
  resolveScopedMosqueId,
  resolveSession,
  verifySameOriginMutation,
} from "@/lib/server/auth.server";
import {
  addStudent,
  addStudentsBulk,
  deleteStudent,
  getHiddenPublicStudentIds,
  getTeacherEntryEnabled,
  listStudents,
  mergeStudentsInDb,
  renameStudent,
  setStudentHiddenFromPublic,
} from "@/lib/server/data.server";

function jsonError(status: number, message: string) {
  return Response.json({ error: { message } }, { status });
}

export const Route = createFileRoute("/api/students")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");
          const scoped = await resolveScopedMosqueId(request, session, undefined, {
            allowFirestoreFallback: true,
          });
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          const hasLocalMosque = await mosqueExists(scoped.mosqueId);
          const [students, hiddenIds] = await Promise.all([
            hasLocalMosque ? listStudents(scoped.mosqueId) : Promise.resolve([]),
            getHiddenPublicStudentIds(scoped.mosqueId),
          ]);
          return Response.json(
            { students, hiddenStudentIds: Array.from(hiddenIds) },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          console.error("GET /api/students error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر تحميل قائمة الطلاب");
        }
      },

      POST: async ({ request }) => {
        if (!verifySameOriginMutation(request)) {
          return jsonError(403, "طلب غير مصرّح به");
        }
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");

          let body: Record<string, unknown>;
          try {
            body = (await request.json()) as Record<string, unknown>;
          } catch {
            return jsonError(400, "بيانات الطلب غير صالحة");
          }

          const bodyMosqueId = typeof body["mosqueId"] === "string" ? body["mosqueId"] : null;
          const mosqueName =
            typeof body["mosqueName"] === "string" ? body["mosqueName"].trim() : "";
          const mosqueSlug =
            typeof body["mosqueSlug"] === "string" ? body["mosqueSlug"].trim() : "";
          const mode = typeof body["mode"] === "string" ? body["mode"] : "";
          const skipFirestoreSync = request.headers.get("x-skip-firestore-sync") === "1";

          const scoped = await resolveScopedMosqueId(request, session, bodyMosqueId, {
            mosqueName,
            mosqueSlug,
            allowFirestoreFallback: true,
          });
          if (!scoped.ok) {
            if (
              mode === "merge" &&
              skipFirestoreSync &&
              session.isPrimaryAdmin &&
              scoped.status === 404
            ) {
              return Response.json({
                ok: true,
                mergedCount: 0,
                migratedAttendanceCount: 0,
                targetStudent: null,
              });
            }
            return jsonError(scoped.status, scoped.error);
          }

          if (
            session.role !== "admin" &&
            !canRoleEnterData(session.role, await getTeacherEntryEnabled(scoped.mosqueId))
          ) {
            return jsonError(403, TEACHER_ENTRY_BLOCKED_MESSAGE);
          }

          if (mode === "merge") {
            if (!session.isPrimaryAdmin) {
              return jsonError(403, "دمج أسماء الطلاب متاح للمدير الأساسي فقط");
            }
            const targetStudentId =
              typeof body["targetStudentId"] === "string" ? body["targetStudentId"].trim() : "";
            const targetName = typeof body["targetName"] === "string" ? body["targetName"] : "";
            const rawSources = Array.isArray(body["sourceStudents"]) ? body["sourceStudents"] : [];
            const sourceStudents = rawSources
              .filter(
                (item): item is { id: string; mosqueId?: string } =>
                  Boolean(item) &&
                  typeof item === "object" &&
                  typeof (item as { id?: unknown }).id === "string",
              )
              .map((item) => ({
                id: item.id,
                ...(typeof item.mosqueId === "string" ? { mosqueId: item.mosqueId } : {}),
              }));
            const rawMigrated = Array.isArray(body["migratedAttendance"])
              ? body["migratedAttendance"]
              : [];
            const migratedAttendance = rawMigrated.filter(
              (
                item,
              ): item is {
                attendedOn: string;
                recordedMosqueId?: string;
                recordedById?: string;
                recordedByName?: string;
                recordedByUsername?: string;
                createdAt?: string;
              } =>
                Boolean(item) &&
                typeof item === "object" &&
                typeof (item as { attendedOn?: unknown }).attendedOn === "string",
            );

            const mergeRes = await mergeStudentsInDb({
              targetMosqueId: scoped.mosqueId,
              ...(mosqueName ? { targetMosqueName: mosqueName } : {}),
              ...(mosqueSlug ? { targetMosqueSlug: mosqueSlug } : {}),
              targetStudentId,
              targetName,
              sourceStudents,
              migratedAttendance,
              actor: session,
              allowMissingLocal: skipFirestoreSync,
            });
            if (!mergeRes.ok) {
              return jsonError(mergeRes.status, mergeRes.error);
            }
            return Response.json(mergeRes);
          }

          if (mode === "bulk") {
            const rawNames = Array.isArray(body["names"])
              ? body["names"].filter((n): n is string => typeof n === "string").slice(0, 1000)
              : [];
            const result = await addStudentsBulk(scoped.mosqueId, rawNames, session.id);
            return Response.json(result, { status: result.created.length > 0 ? 201 : 200 });
          }

          const fullName = typeof body["fullName"] === "string" ? body["fullName"] : "";
          const result = await addStudent(scoped.mosqueId, fullName, session.id);
          return Response.json(result, { status: result.status === "created" ? 201 : 200 });
        } catch (error) {
          console.error("POST /api/students error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر إضافة الطالب");
        }
      },

      PATCH: async ({ request }) => {
        if (!verifySameOriginMutation(request)) {
          return jsonError(403, "طلب غير مصرّح به");
        }
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");

          let body: Record<string, unknown>;
          try {
            body = (await request.json()) as Record<string, unknown>;
          } catch {
            return jsonError(400, "بيانات الطلب غير صالحة");
          }

          const bodyMosqueId = typeof body["mosqueId"] === "string" ? body["mosqueId"] : null;
          const mosqueName =
            typeof body["mosqueName"] === "string" ? body["mosqueName"].trim() : "";
          const mosqueSlug =
            typeof body["mosqueSlug"] === "string" ? body["mosqueSlug"].trim() : "";
          const scoped = await resolveScopedMosqueId(request, session, bodyMosqueId, {
            mosqueName,
            mosqueSlug,
            allowFirestoreFallback: true,
          });
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          if (
            session.role !== "admin" &&
            !canRoleEnterData(session.role, await getTeacherEntryEnabled(scoped.mosqueId))
          ) {
            return jsonError(403, TEACHER_ENTRY_BLOCKED_MESSAGE);
          }

          const id = typeof body["id"] === "string" ? body["id"].trim() : "";
          if (!id) return jsonError(400, "معرّف الطالب مطلوب");

          if (typeof body["hiddenFromPublic"] === "boolean") {
            if (session.role !== "admin") {
              return jsonError(403, "إخفاء وإظهار الطلاب للعامة متاح للمدير فقط");
            }
            const hiddenFromPublic = body["hiddenFromPublic"];
            await setStudentHiddenFromPublic(scoped.mosqueId, id, hiddenFromPublic);
            return Response.json({ ok: true, id, hidden_from_public: hiddenFromPublic });
          }

          const fullName = typeof body["fullName"] === "string" ? body["fullName"] : "";
          const result = await renameStudent(scoped.mosqueId, id, fullName);
          return Response.json(result);
        } catch (error) {
          console.error("PATCH /api/students error:", error);
          return jsonError(
            500,
            error instanceof Error ? error.message : "تعذّر تعديل بيانات الطالب",
          );
        }
      },

      DELETE: async ({ request }) => {
        if (!verifySameOriginMutation(request)) {
          return jsonError(403, "طلب غير مصرّح به");
        }
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");
          if (session.role !== "admin") return jsonError(403, "هذه العملية متاحة للمدير فقط");

          const url = new URL(request.url);
          let id = url.searchParams.get("id")?.trim() ?? "";
          let bodyMosqueId: string | null = null;
          let fullName = url.searchParams.get("fullName")?.trim() ?? "";
          let mosqueName = url.searchParams.get("mosqueName")?.trim() ?? "";
          let mosqueSlug = url.searchParams.get("mosqueSlug")?.trim() ?? "";
          try {
            const body = (await request.json()) as Record<string, unknown>;
            if (!id && typeof body["id"] === "string") id = body["id"].trim();
            if (typeof body["mosqueId"] === "string") bodyMosqueId = body["mosqueId"];
            if (!fullName && typeof body["fullName"] === "string")
              fullName = body["fullName"].trim();
            if (!mosqueName && typeof body["mosqueName"] === "string") {
              mosqueName = body["mosqueName"].trim();
            }
            if (!mosqueSlug && typeof body["mosqueSlug"] === "string") {
              mosqueSlug = body["mosqueSlug"].trim();
            }
          } catch {
            /* ignore */
          }
          if (!id) return jsonError(400, "معرّف الطالب مطلوب");

          const scoped = await resolveScopedMosqueId(request, session, bodyMosqueId, {
            mosqueName,
            mosqueSlug,
            allowFirestoreFallback: true,
          });
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          const deletedInDb = await deleteStudent(scoped.mosqueId, id, {
            fullName,
            mosqueName,
            mosqueSlug,
          });

          const skipFirestoreSync = request.headers.get("x-skip-firestore-sync") === "1";
          const bearer = extractBearerToken(request);
          const firestoreMosqueId = bodyMosqueId?.trim() || scoped.mosqueId;
          let deletedInFirestore = false;
          if (!skipFirestoreSync && bearer) {
            deletedInFirestore = await deleteStudentRest(bearer, firestoreMosqueId, id);
          }

          if (!skipFirestoreSync && !deletedInDb && !deletedInFirestore) {
            return jsonError(404, "الطالب غير موجود");
          }
          return Response.json({ ok: true, deleted: deletedInDb || deletedInFirestore });
        } catch (error) {
          console.error("DELETE /api/students error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر حذف الطالب");
        }
      },
    },
  },
});
