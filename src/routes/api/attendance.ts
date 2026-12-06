import { createFileRoute } from "@tanstack/react-router";
import { canRoleEnterData, TEACHER_ENTRY_BLOCKED_MESSAGE } from "@/lib/firebase/domain";
import {
  deleteAttendanceRest,
  extractBearerToken,
  getTeacherEntryEnabledRest,
} from "@/lib/firebase/rest.server";
import {
  mosqueExists,
  resolveScopedMosqueId,
  resolveSession,
  verifySameOriginMutation,
} from "@/lib/server/auth.server";
import {
  deleteAttendanceAuthorized,
  getTeacherEntryEnabled,
  importAttendanceFromExcel,
  listAllAttendance,
  listDayAttendance,
  listStudentAttendance,
  recordAttendance,
  recordAttendanceBulk,
  recordStudentPastDates,
} from "@/lib/server/data.server";

function jsonError(status: number, message: string) {
  return Response.json({ error: { message } }, { status });
}

export const Route = createFileRoute("/api/attendance")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");
          if (session.role !== "admin")
            return jsonError(403, "عرض السجلات الكاملة متاح للمدير فقط");

          const scoped = await resolveScopedMosqueId(request, session);
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          const url = new URL(request.url);
          const date = url.searchParams.get("date");
          if (date) {
            const rows = await listDayAttendance(scoped.mosqueId, date);
            return Response.json({ rows }, { headers: { "cache-control": "no-store" } });
          }

          const studentId = url.searchParams.get("studentId");
          if (studentId) {
            const rows = await listStudentAttendance(scoped.mosqueId, studentId);
            return Response.json({ rows }, { headers: { "cache-control": "no-store" } });
          }

          const from = url.searchParams.get("from") || undefined;
          const to = url.searchParams.get("to") || undefined;
          const rows = await listAllAttendance(scoped.mosqueId, from, to);
          return Response.json({ rows }, { headers: { "cache-control": "no-store" } });
        } catch (error) {
          console.error("GET /api/attendance error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر تحميل سجلات الحضور");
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
          const scoped = await resolveScopedMosqueId(request, session, bodyMosqueId);
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          if (!canRoleEnterData(session.role, await getTeacherEntryEnabled(scoped.mosqueId))) {
            return jsonError(403, TEACHER_ENTRY_BLOCKED_MESSAGE);
          }

          const mode = typeof body["mode"] === "string" ? body["mode"] : "single";

          if (mode === "past_dates") {
            if (session.role !== "admin") {
              return jsonError(403, "تسجيل الأيام السابقة متاح للمدير فقط");
            }
            const studentId = typeof body["studentId"] === "string" ? body["studentId"].trim() : "";
            const rawDates = Array.isArray(body["dates"])
              ? body["dates"].filter((d): d is string => typeof d === "string")
              : [];
            const maxDate =
              typeof body["maxDate"] === "string"
                ? body["maxDate"].trim()
                : new Date().toISOString().slice(0, 10);
            if (!studentId) return jsonError(400, "معرّف الطالب مطلوب");

            const result = await recordStudentPastDates(
              scoped.mosqueId,
              studentId,
              rawDates,
              maxDate,
              session,
            );
            return Response.json(result);
          }

          if (mode === "import_excel") {
            if (session.role !== "admin") {
              return jsonError(403, "استيراد ملفات الإكسل متاح للمدير فقط");
            }
            const rawEntries = Array.isArray(body["entries"]) ? body["entries"] : [];
            const sanitized = rawEntries
              .filter(
                (item): item is { fullName: string; dates: string[] } =>
                  Boolean(item) &&
                  typeof item === "object" &&
                  typeof (item as { fullName?: unknown }).fullName === "string" &&
                  Array.isArray((item as { dates?: unknown }).dates),
              )
              .map((item) => ({
                fullName: item.fullName,
                dates: item.dates.filter((d): d is string => typeof d === "string"),
              }));

            if (sanitized.length === 0) {
              return jsonError(400, "لا توجد بيانات صالحة للاستيراد");
            }

            const result = await importAttendanceFromExcel(scoped.mosqueId, sanitized, session);
            return Response.json(result);
          }

          if (mode === "bulk") {
            const studentIds = Array.isArray(body["studentIds"])
              ? body["studentIds"].filter((id): id is string => typeof id === "string")
              : [];
            const date = typeof body["date"] === "string" ? body["date"].trim() : "";
            const result = await recordAttendanceBulk(scoped.mosqueId, studentIds, date, session);
            return Response.json(result);
          }

          const studentId = typeof body["studentId"] === "string" ? body["studentId"].trim() : "";
          const date = typeof body["date"] === "string" ? body["date"].trim() : "";
          if (!studentId || !date) return jsonError(400, "بيانات الحضور ناقصة");

          const result = await recordAttendance(scoped.mosqueId, studentId, date, session);
          if (result.status === "not_found") return jsonError(404, "الطالب غير موجود");
          return Response.json({ status: result.status });
        } catch (error) {
          console.error("POST /api/attendance error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر تسجيل الحضور");
        }
      },

      DELETE: async ({ request }) => {
        if (!verifySameOriginMutation(request)) {
          return jsonError(403, "طلب غير مصرّح به");
        }
        try {
          const session = await resolveSession(request);
          if (!session) return jsonError(401, "انتهت الجلسة، سجّل الدخول أولاً");

          const url = new URL(request.url);
          let id = url.searchParams.get("id")?.trim() ?? "";
          let bodyMosqueId: string | null = null;
          let homeMosqueId = url.searchParams.get("homeMosqueId")?.trim() ?? "";
          let studentId = url.searchParams.get("studentId")?.trim() ?? "";
          let studentName = url.searchParams.get("studentName")?.trim() ?? "";
          let attendedOn = url.searchParams.get("attendedOn")?.trim() ?? "";
          let mosqueName = url.searchParams.get("mosqueName")?.trim() ?? "";
          let mosqueSlug = url.searchParams.get("mosqueSlug")?.trim() ?? "";
          try {
            const body = (await request.json()) as Record<string, unknown>;
            if (!id && typeof body["id"] === "string") id = body["id"].trim();
            if (typeof body["mosqueId"] === "string") bodyMosqueId = body["mosqueId"];
            if (!homeMosqueId && typeof body["homeMosqueId"] === "string") {
              homeMosqueId = body["homeMosqueId"].trim();
            }
            if (!studentId && typeof body["studentId"] === "string") {
              studentId = body["studentId"].trim();
            }
            if (!studentName && typeof body["studentName"] === "string") {
              studentName = body["studentName"].trim();
            }
            if (!attendedOn && typeof body["attendedOn"] === "string") {
              attendedOn = body["attendedOn"].trim();
            }
            if (!mosqueName && typeof body["mosqueName"] === "string") {
              mosqueName = body["mosqueName"].trim();
            }
            if (!mosqueSlug && typeof body["mosqueSlug"] === "string") {
              mosqueSlug = body["mosqueSlug"].trim();
            }
          } catch {
            /* ignore */
          }
          if (!id) return jsonError(400, "معرّف السجل مطلوب");

          const scoped = await resolveScopedMosqueId(request, session, bodyMosqueId, {
            mosqueName,
            mosqueSlug,
            allowFirestoreFallback: true,
          });
          if (!scoped.ok) return jsonError(scoped.status, scoped.error);

          const bearer = extractBearerToken(request);
          const skipFirestoreSync = request.headers.get("x-skip-firestore-sync") === "1";
          if (session.role !== "admin") {
            const localExists = await mosqueExists(scoped.mosqueId);
            const teacherEntryOpen =
              bearer && (skipFirestoreSync || !localExists)
                ? await getTeacherEntryEnabledRest(bearer, bodyMosqueId?.trim() || scoped.mosqueId)
                : localExists
                  ? await getTeacherEntryEnabled(scoped.mosqueId)
                  : true;
            if (!canRoleEnterData(session.role, teacherEntryOpen)) {
              return jsonError(403, TEACHER_ENTRY_BLOCKED_MESSAGE);
            }
          }

          const dbRes = await deleteAttendanceAuthorized(
            scoped.mosqueId,
            id,
            {
              homeMosqueId,
              studentId,
              studentName,
              attendedOn,
              mosqueName,
              mosqueSlug,
            },
            session.role === "admin" ? undefined : { id: session.id, username: session.username },
          );
          if (dbRes.forbidden) {
            return jsonError(403, "لا يمكنك إلغاء حضور سجّله شخص آخر");
          }

          const firestoreMosqueId = bodyMosqueId?.trim() || scoped.mosqueId;
          let deletedInFirestore = false;
          if (!skipFirestoreSync && bearer) {
            deletedInFirestore = await deleteAttendanceRest(bearer, firestoreMosqueId, id, {
              studentId,
              attendedOn,
            });
          }

          if (!skipFirestoreSync && !dbRes.deleted && !deletedInFirestore) {
            return jsonError(404, "السجل غير موجود");
          }
          return Response.json({ ok: true, deleted: dbRes.deleted || deletedInFirestore });
        } catch (error) {
          console.error("DELETE /api/attendance error:", error);
          return jsonError(500, error instanceof Error ? error.message : "تعذّر إلغاء الحضور");
        }
      },
    },
  },
});
