import { NextRequest } from "next/server";
import { clientIp, hrAudit, hrDb, hrError, hrJson, requireHr } from "@/app/lib/hr-db";
import { HR_PENDING_010, PunchPendingError, fetchPunchSettings, saveNames, savePunchSettings } from "@/app/lib/hr-punch-db";
import { OVERTIME_UNIT_MAX, cleanSettings } from "@/app/lib/hr-punch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f-]{36}$/i;

// GET /api/hr/attendance/setup — 보정 기준
export async function GET(req: NextRequest) {
  const who = await requireHr(req);
  if (who.res) return who.res;
  try {
    return hrJson({ ok: true, settings: await fetchPunchSettings() });
  } catch (err) {
    return hrError(err, "보정 기준을 불러오지 못했습니다.", HR_PENDING_010);
  }
}

// PUT /api/hr/attendance/setup — 세콤 이름 짝과 보정 기준
//   { names: [{ source_name, employee_id | null, skip }] }   짝을 넣거나 고친다(둘 다 비우면 그 이름의 짝을 지운다)
//   { settings: { grace_min, overtime_min, overtime_unit? } } 지각·조퇴로 보지 않는 분 · 연장을 확인하는 분 · 연장을 끊는 단위(분, 보내지 않으면 지금 값 그대로)
export async function PUT(req: NextRequest) {
  const who = await requireHr(req);
  if (who.res) return who.res;
  try {
    const body = (await req.json()) as { names?: unknown; settings?: Record<string, unknown> };
    if (Array.isArray(body.names)) {
      const items: { source_name: string; employee_id: string | null; skip: boolean }[] = [];
      for (const raw of (body.names as Record<string, unknown>[]).slice(0, 500)) {
        const source_name = String(raw?.source_name ?? "").trim().slice(0, 100);
        const employee_id = raw?.employee_id ? String(raw.employee_id) : null;
        if (!source_name || (employee_id && !UUID.test(employee_id))) return hrJson({ ok: false, error: "이름 짝이 올바르지 않습니다." }, 400);
        items.push({ source_name, employee_id, skip: raw?.skip === true });
      }
      const ids = [...new Set(items.map((i) => i.employee_id).filter((v): v is string => !!v))];
      if (ids.length > 0) {
        const found = await hrDb().from("employees").select("id").in("id", ids);
        if (found.error) throw found.error;
        if (((found.data || []) as unknown[]).length !== ids.length) return hrJson({ ok: false, error: "없는 직원이 들어 있습니다. 화면을 새로 열어 다시 고르세요." }, 400);
      }
      await saveNames(items, who.name);
      await hrAudit({ actor: who.name, action: "punch_names", ip: clientIp(req), targetType: "work", targetName: "세콤 이름 짝", detail: { count: items.length, skip: items.filter((i) => i.skip).length } });
    }
    if (body.settings && typeof body.settings === "object") {
      const g = Number(body.settings.grace_min), o = Number(body.settings.overtime_min);
      if (!Number.isInteger(g) || g < 0 || g > 60) return hrJson({ ok: false, error: "입력을 확인하세요.", fields: { grace_min: "0~60분" } }, 400);
      if (!Number.isInteger(o) || o < 0 || o > 240) return hrJson({ ok: false, error: "입력을 확인하세요.", fields: { overtime_min: "0~240분" } }, 400);
      const sent = body.settings.overtime_unit;
      const u = sent == null || sent === "" ? (await fetchPunchSettings()).overtime_unit : Number(sent);
      if (!Number.isInteger(u) || u < 1 || u > OVERTIME_UNIT_MAX) return hrJson({ ok: false, error: "입력을 확인하세요.", fields: { overtime_unit: `1~${OVERTIME_UNIT_MAX}분` } }, 400);
      const s = cleanSettings({ grace_min: g, overtime_min: o, overtime_unit: u });
      await savePunchSettings(s, who.name);
      await hrAudit({ actor: who.name, action: "punch_settings", ip: clientIp(req), targetType: "work", targetName: "세콤 보정 기준", detail: s });
    }
    return hrJson({ ok: true, settings: await fetchPunchSettings() });
  } catch (err) {
    if (err instanceof PunchPendingError) return hrJson({ ok: false, pending: true, error: err.message }, 503);
    return hrError(err, "저장하지 못했습니다.", HR_PENDING_010);
  }
}
