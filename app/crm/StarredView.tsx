"use client";

// 주목 메시지 — 즐겨찾기한 메시지만 모아 "어떤 타깃에게, 어떤 주기로, 어떤 내용이 가고, 성과는 어떤가"를 한 줄씩 본다(2026-11-30 대표 개편 2단계).
//  성과 = 지난주(끝난 주) 발송·클릭·클릭률·구매·매출 + 그 앞 주 대비 + 12주 클릭률 추이. 클릭 = GA 에서 그 UTM 캠페인으로 들어온 세션.
//  줄을 누르면 그 메시지의 분석으로 간다. 별을 누르면 목록에서 빠진다(팀 공용).
import { useEffect, useMemo, useState } from "react";
import { Sparkline } from "@/app/components/charts";
import { isTracked, statusKey, triggerText, type CrmMessage } from "@/app/lib/crm";
import { qty, wonText } from "@/app/lib/format";
import type { Labels } from "./types";

type Row = { id: string; sentBasis: "solapi" | "datarize" | "manual" | "estimate" | "none"; targetCtr: number | null; sent: (number | null)[]; sessions: (number | null)[]; purchases: (number | null)[]; revenue: (number | null)[]; ctr: (number | null)[] };
type Resp = { ok: boolean; error?: string; weeks: string[]; rows: Row[]; note: string };
const fmtDate = (iso: string) => iso.slice(5).replace("-", "/");
const num = (n: number | null | undefined) => (n == null ? "-" : qty(n));

export default function StarredView({ msgs, starred, labels, onPick, onToggle }: { msgs: CrmMessage[]; starred: Set<string>; labels: Labels; onPick: (m: CrmMessage) => void; onToggle: (id: string) => void }) {
  const list = useMemo(() => msgs.filter((m) => starred.has(m.id)), [msgs, starred]);
  const key = list.map((m) => m.id).sort().join(",");
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!key) { setData(null); return; }
    let alive = true;
    setLoading(true); setErr("");
    fetch("/api/crm/starred?stats=1", { cache: "no-store" }).then((r) => r.json()).then((j: Resp) => {
      if (!alive) return;
      if (!j.ok) throw new Error(j.error || "성과를 불러오지 못했습니다. 잠시 뒤 다시 시도하세요");
      setData(j);
    }).catch((e) => { if (alive) { setData(null); setErr(e instanceof Error ? e.message : "성과를 불러오지 못했습니다"); } }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [key]);

  if (list.length === 0) return <div className="b2b-empty">즐겨찾기한 메시지가 없습니다.</div>;
  const n = data?.weeks.length ?? 0;
  const L = n - 2, P = n - 3; // 지난주(끝난 주)와 그 앞 주 — 맨 끝 칸은 진행 중인 이번 주라 견주지 않는다
  const rowOf = (id: string) => data?.rows.find((r) => r.id === id);
  return (
    <div>
      {err && <div className="b2b-error">{err}</div>}
      <section className="b2b-card crm-perf-sec">
        <div className="b2b-card-head">
          <span className="b2b-card-title">주목 메시지 <span className="crm-group-count">{qty(list.length)}</span></span>
          <span className="b2b-field-hint">{L >= 0 && data ? `지난주 ${fmtDate(data.weeks[L])} 시작 · 클릭 = GA 유입 세션` : loading ? "불러오는 중..." : ""}</span>
        </div>
        <div className="b2b-table-wrap">
          <table className="b2b-table sm-list crm-star-table">
            <thead><tr>
              <th className="mid" aria-label="즐겨찾기" />
              <th>메시지</th><th>누구에게 · 언제</th>
              <th className="num">발송</th><th className="num">클릭</th><th className="num">클릭률</th><th className="num">구매</th><th className="num">매출</th><th>클릭률 12주</th>
            </tr></thead>
            <tbody>
              {list.map((m) => {
                const r = rowOf(m.id);
                const ctr = r && L >= 0 ? r.ctr[L] : null, prev = r && P >= 0 ? r.ctr[P] : null;
                const diff = ctr != null && prev != null ? Math.round((ctr - prev) * 10) / 10 : null;
                const tone = ctr != null && r?.targetCtr != null ? (ctr >= r.targetCtr ? "var(--sm-success)" : "var(--sm-danger)") : undefined;
                const who = [m.customer ? labels.cust(m.customer) : "", m.channel ? labels.ch(m.channel) : ""].filter(Boolean).join(" · ");
                const when = triggerText({ trigger: m.trigger, offset_days: m.offset_days }) || m.timing;
                return (
                  <tr key={m.id} className="crm-star-row" onClick={() => onPick(m)}>
                    <td className="crm-star-cell mid"><button type="button" className="crm-star is-on" aria-label="즐겨찾기 해제" title="즐겨찾기 해제" onClick={(e) => { e.stopPropagation(); onToggle(m.id); }}>★</button></td>
                    <td className="crm-title-cell">
                      <strong>{m.title || "(제목 없음)"}</strong>{statusKey(m.status) === "inactive" && <span className="crm-tag">비활성</span>}
                      {m.msg && <span className="crm-sub crm-star-msg">{m.msg.replace(/\s+/g, " ").trim()}</span>}
                    </td>
                    <td>{who || "-"}{when && <span className="crm-sub">{when}{m.offset_note ? ` · ${m.offset_note}` : ""}</span>}</td>
                    {!isTracked(m) ? <td colSpan={6} className="sm-faint">UTM 캠페인이 없어 성과를 셀 수 없습니다</td> : !r ? <td colSpan={6} className="sm-faint">{loading ? "불러오는 중..." : "성과 없음"}</td> : (
                      <>
                        <td className="num">{num(r.sent[L])}{r.sentBasis === "estimate" && <span className="crm-sub">추정</span>}</td>
                        <td className="num">{num(r.sessions[L])}</td>
                        <td className="num" style={{ color: tone, fontWeight: tone ? 600 : undefined }}>{ctr == null ? "-" : `${ctr}%`}{diff != null && <span className="crm-sub">{diff >= 0 ? "+" : ""}{diff.toFixed(1)}%p</span>}</td>
                        <td className="num">{num(r.purchases[L])}</td>
                        <td className="num">{r.revenue[L] == null ? "-" : wonText(r.revenue[L])}</td>
                        <td className="crm-star-spark"><Sparkline values={r.ctr.slice(0, n - 1)} height={28} smooth labels={data!.weeks.slice(0, n - 1).map(fmtDate)} fmt={(v) => `${v}%`} /></td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {data?.note && <p className="b2b-field-hint is-below">{data.note}</p>}
    </div>
  );
}
