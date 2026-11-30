"use client";

// 맵 — "우리가 어떤 CRM 을 보내고 있는가"(2026-11-30 대표 개편). 고객 생애 순서(가로) × 판매 채널(세로 줄)에 메시지 카드를 자동 배치한다.
//  확대·축소(휠·버튼)·끌어서 이동·[화면에 맞추기]. 카드를 누르면 그 메시지의 분석 화면으로 간다.
//  위치는 데이터(트리거·D+n·판매 채널)로만 정한다 — 손으로 옮긴 위치를 저장하지 않는다(대표 결정 4).
//  같은 줄·같은 트리거·같은 D+n 에 2통 이상이면 붉은 테두리(옛 '여정'의 겹침 표시를 이어받음).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CRM_TRIGGER_LABEL, statusKey, type CrmMessage, type CrmOption } from "@/app/lib/crm";
import { qty } from "@/app/lib/format";
import type { Labels } from "./types";

// 고객 생애 순서 — 가입 → (장바구니 이탈) → 첫 구매 → 결제·출고·배송·구매 확정 → 재구매 → 정기배송 → 마지막 구매 후 경과.
//  그 뒤는 시점이 없는 것: 행사·상시·트리거 없음.
const FLOW = ["signup", "cart", "first_order", "paid", "shipped", "delivered", "confirmed", "reorder", "subscription", "inactive"];
const LOOSE = ["event", "always", ""];
const COL_LABEL = (k: string) => (k === "" ? "시점 미지정" : CRM_TRIGGER_LABEL[k] || k);

const CARD_W = 216, CARD_H = 58, GAP_Y = 10, COL_GAP = 44, LANE_PAD = 18, LANE_LABEL_W = 92, HEAD_H = 44, LOOSE_GAP = 56;
const MIN_K = 0.25, MAX_K = 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const dayLabel = (d: number | null) => (d == null ? "" : `D${d >= 0 ? "+" : "-"}${Math.abs(d)}`);

type Card = { m: CrmMessage; x: number; y: number; crowded: boolean };
type Col = { key: string; x: number; count: number; loose: boolean };
type Lane = { key: string; label: string; y: number; h: number; count: number };

export default function MapView({ msgs, customers, labels, starred, onPick }: { msgs: CrmMessage[]; customers: CrmOption[]; labels: Labels; starred: Set<string>; onPick: (m: CrmMessage) => void }) {
  const model = useMemo(() => {
    const trigOf = (m: CrmMessage) => (FLOW.includes(m.trigger) || LOOSE.includes(m.trigger) ? m.trigger : "");
    const colKeys = [...FLOW, ...LOOSE].filter((k) => msgs.some((m) => trigOf(m) === k));
    const laneKeys = [...customers.map((c) => c.key), ""].filter((k) => msgs.some((m) => (m.customer || "") === k));
    // 선택지에서 지워진 고객군도 줄을 잃지 않게
    for (const m of msgs) { const k = m.customer || ""; if (!laneKeys.includes(k)) laneKeys.push(k); }

    const cols: Col[] = [];
    let x = LANE_LABEL_W;
    colKeys.forEach((k, i) => {
      const loose = LOOSE.includes(k);
      if (i > 0) x += loose && !LOOSE.includes(colKeys[i - 1]) ? LOOSE_GAP : COL_GAP;
      cols.push({ key: k, x, count: msgs.filter((m) => trigOf(m) === k).length, loose });
      x += CARD_W;
    });
    const width = x + 24;

    const cards: Card[] = [];
    const lanes: Lane[] = [];
    let y = HEAD_H;
    for (const lk of laneKeys) {
      const inLane = msgs.filter((m) => (m.customer || "") === lk);
      let rows = 1;
      for (const c of cols) {
        const cell = inLane.filter((m) => trigOf(m) === c.key)
          .sort((a, b) => (a.offset_days ?? 1e9) - (b.offset_days ?? 1e9) || a.sort_order - b.sort_order || a.title.localeCompare(b.title, "ko"));
        rows = Math.max(rows, cell.length);
        const perDay = new Map<number, number>();
        for (const m of cell) if (m.offset_days != null && statusKey(m.status) === "active") perDay.set(m.offset_days, (perDay.get(m.offset_days) || 0) + 1);
        cell.forEach((m, i) => cards.push({
          m, x: c.x, y: y + LANE_PAD + i * (CARD_H + GAP_Y),
          crowded: !c.loose && m.offset_days != null && statusKey(m.status) === "active" && (perDay.get(m.offset_days) || 0) >= 2,
        }));
      }
      const h = LANE_PAD * 2 + rows * CARD_H + (rows - 1) * GAP_Y;
      lanes.push({ key: lk, label: lk ? labels.cust(lk) : "채널 미지정", y, h, count: inLane.length });
      y += h;
    }
    return { cols, lanes, cards, width, height: y + 8, crowded: cards.filter((c) => c.crowded).length };
  }, [msgs, customers, labels]);

  const boxRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view); viewRef.current = view;

  const fit = useCallback(() => {
    const el = boxRef.current; if (!el) return;
    const cw = el.clientWidth, ch = el.clientHeight;
    const k = clamp(Math.min((cw - 24) / model.width, (ch - 24) / model.height, 1), MIN_K, MAX_K);
    setView({ k, x: Math.max(12, (cw - model.width * k) / 2), y: 12 });
  }, [model.width, model.height]);
  // 처음과, 보이는 메시지 묶음의 크기가 바뀔 때(채널·수단·검색): 글자가 읽히는 크기(65% 이상)로 왼쪽 위부터 보여 준다.
  //  맵이 커서 전체를 넣으면 글자가 안 읽힌다 — 전체는 [화면에 맞추기]로 본다.
  useLayoutEffect(() => {
    const el = boxRef.current; if (!el) return;
    const k = clamp(Math.min((el.clientWidth - 24) / model.width, (el.clientHeight - 24) / model.height, 1), 0.65, 1);
    setView({ k, x: 12, y: 12 });
  }, [model.width, model.height]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = boxRef.current; if (!el) return;
    const v = viewRef.current;
    const px = cx ?? el.clientWidth / 2, py = cy ?? el.clientHeight / 2;
    const k = clamp(v.k * factor, MIN_K, MAX_K);
    setView({ k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k });
  }, []);
  // 휠 = 확대·축소(마우스 위치 기준). 페이지 스크롤을 막아야 해서 passive 가 아닌 리스너로 건다
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // 끌어서 이동 — 4px 넘게 움직였으면 끌기로 보고, 그 뒤의 카드 클릭은 무시한다
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const draggedRef = useRef(false);
  const [grabbing, setGrabbing] = useState(false);
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
    draggedRef.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) { d.moved = true; draggedRef.current = true; setGrabbing(true); try { boxRef.current?.setPointerCapture(e.pointerId); } catch { /* 무시 */ } }
    setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || d.id !== e.pointerId) return;
    drag.current = null; setGrabbing(false);
    try { boxRef.current?.releasePointerCapture(e.pointerId); } catch { /* 무시 */ }
  };

  if (msgs.length === 0) return <div className="b2b-empty">메시지가 없습니다.</div>;
  return (
    <div className="crm-map-wrap">
      <div className="crm-map-tools">
        <span className="crm-map-count">메시지 {qty(msgs.length)}건{model.crowded > 0 && <span className="crm-map-warn"> · 같은 날 겹침 {qty(model.crowded)}건</span>}</span>
        <span className="crm-bar-spacer" />
        <div className="sm-tabs" role="group" aria-label="확대·축소">
          <button type="button" className="sm-tab" onClick={() => zoomAt(1 / 1.25)} aria-label="축소">−</button>
          <span className="crm-map-zoom">{Math.round(view.k * 100)}%</span>
          <button type="button" className="sm-tab" onClick={() => zoomAt(1.25)} aria-label="확대">+</button>
        </div>
        <button type="button" className="b2b-btn-secondary" onClick={fit}>화면에 맞추기</button>
      </div>
      <div ref={boxRef} className={`crm-map${grabbing ? " is-grabbing" : ""}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="crm-map-inner" style={{ width: model.width, height: model.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {model.lanes.map((l, i) => (
            <div key={l.key || "_none"} className={`crm-map-lane${i % 2 ? " is-alt" : ""}`} style={{ top: l.y, height: l.h, width: model.width }}>
              <div className="crm-map-lane-label" style={{ width: LANE_LABEL_W - 12 }}>{l.label}<span>{qty(l.count)}</span></div>
            </div>
          ))}
          {model.cols.map((c, i) => (
            <div key={c.key || "_none"} className={`crm-map-col${c.loose ? " is-loose" : ""}`} style={{ left: c.x, width: CARD_W, height: HEAD_H - 10 }}>
              {i > 0 && !c.loose && <span className="crm-map-arrow" style={{ left: -(COL_GAP - 8), width: COL_GAP - 16 }} aria-hidden />}
              <span className="crm-map-col-name">{COL_LABEL(c.key)}</span><span className="crm-map-col-count">{qty(c.count)}</span>
            </div>
          ))}
          {model.cards.map(({ m, x, y, crowded }) => {
            const inactive = statusKey(m.status) === "inactive";
            const meta = [dayLabel(m.offset_days) || m.offset_note || m.timing, m.channel ? labels.ch(m.channel) : ""].filter(Boolean).join(" · ");
            return (
              <button key={m.id} type="button" className={`crm-map-card${inactive ? " is-inactive" : ""}${crowded ? " is-crowded" : ""}`}
                style={{ left: x, top: y, width: CARD_W, height: CARD_H }} title={`${m.title}${meta ? `\n${meta}` : ""}${crowded ? "\n같은 날 2통 이상" : ""}`}
                onClick={() => { if (draggedRef.current) { draggedRef.current = false; return; } onPick(m); }}>
                <span className="crm-map-card-title">{starred.has(m.id) && <span className="crm-map-star" aria-label="즐겨찾기">★</span>}{m.title || "(제목 없음)"}</span>
                <span className="crm-map-card-meta">{meta || " "}{inactive ? " · 비활성" : ""}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
