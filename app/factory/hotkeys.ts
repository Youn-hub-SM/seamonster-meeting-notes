"use client";

// 파도소리 단축키(2026-12-17 대표: "엑셀에서 통용되는 단축키를 넣고, 단축키 설명도") — 이 창 전체가 한 곳(FactoryShell)에서 쓴다.
//  화면은 표시만 붙인다: 저장 버튼에 data-hotkey="save", 검색 칸에 data-hotkey="find".
//  · Ctrl+Enter / Ctrl+S  저장 — 맨 위에 떠 있는 창(없으면 화면)의 저장 버튼을 누른다
//  · Enter / Shift+Enter  다음 칸 / 이전 칸 — 기록 폼(.fac-txn-body)과 창 본문(.b2b-modal-body)의 입력 칸
//  · Ctrl+F               검색 칸으로(이미 검색 칸이면 브라우저의 찾기가 그대로 뜬다)
//  · Ctrl+D               윗줄 값 넣기 — 기록 폼이 직접 처리한다(TxnForm)
//  · Esc                  창 닫기 — 창마다 useEscClose
import { useEffect, useState } from "react";

// 단축키 설명 창에 보이는 목록 — 여기가 한 곳. keys = 같은 일을 하는 키 묶음들(묶음 안의 키는 함께 누른다)
export const HOTKEYS: { keys: string[][]; label: string }[] = [
  { keys: [["Ctrl", "Enter"], ["Ctrl", "S"]], label: "저장" },
  { keys: [["Enter"]], label: "다음 칸" },
  { keys: [["Shift", "Enter"]], label: "이전 칸" },
  { keys: [["Ctrl", "D"]], label: "윗줄 값 넣기" },
  { keys: [["Ctrl", "F"]], label: "검색" },
  { keys: [["↓"], ["↑"]], label: "목록에서 고르기" },
  { keys: [["Esc"]], label: "창 닫기" },
];

const NAV_BOX = ".fac-txn-body, .b2b-modal-body";
const SKIP_TYPES = new Set(["checkbox", "radio", "file", "hidden", "button", "submit"]);

// 맨 위에 떠 있는 창. 없으면 화면 본문
function scope(): ParentNode {
  const ms = document.querySelectorAll<HTMLElement>(".b2b-modal-backdrop");
  return ms.length ? ms[ms.length - 1] : document.querySelector(".fac-main") || document;
}
const shown = (el: HTMLElement) => el.offsetParent !== null;
function cells(box: Element): HTMLElement[] {
  return Array.from(box.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"))
    .filter((el) => !el.disabled && shown(el) && !(el instanceof HTMLInputElement && (SKIP_TYPES.has(el.type) || el.readOnly)));
}
export function focusCell(el: HTMLElement) {
  // 열려 있는 선택 목록(콤보박스)은 바깥을 눌러야 닫힌다 — 키보드로 옮길 때도 닫히게 바깥 누름을 흉내 낸다
  document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  el.focus();
  if (el instanceof HTMLInputElement) { try { el.select(); } catch { /* 날짜 칸 등 */ } }
}
// 다음(dir 1)·이전(dir -1) 칸으로. 기록 폼은 끝에서 품목 검색 칸으로 돌아간다(다음 품목을 바로 넣게)
function move(from: HTMLElement, dir: 1 | -1) {
  const box = from.closest(NAV_BOX);
  if (!box) return;
  const list = cells(box);
  const i = list.indexOf(from);
  if (i < 0) return;
  let next: HTMLElement | undefined = list[i + dir];
  if (!next && dir === 1) next = box.querySelector<HTMLElement>('[data-hotkey="find"]') || undefined;
  if (next && next !== from) focusCell(next);
}

const isCombo = (el: HTMLElement) => el.classList.contains("b2b-combo-input");
function navTarget(e: KeyboardEvent): HTMLElement | null {
  if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return null;
  const t = e.target as HTMLElement | null;
  if (!t || !(t instanceof HTMLInputElement || t instanceof HTMLSelectElement) || !t.closest(NAV_BOX)) return null;
  if (t instanceof HTMLInputElement && SKIP_TYPES.has(t.type)) return null;
  return t;
}

export function useFacHotkeys() {
  useEffect(() => {
    // 선택 목록 칸에서 글자를 치거나 ↑↓ 로 골랐는가 — 들어오자마자 누른 Enter 는 고르지 않고 지나간다
    const touched = new WeakSet<HTMLElement>();
    const onFocusIn = (e: FocusEvent) => { if (e.target instanceof HTMLElement) touched.delete(e.target); };
    const onInput = (e: Event) => { if (e.target instanceof HTMLElement) touched.add(e.target); };

    const isSave = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "Enter" || e.key.toLowerCase() === "s");
    const save = (e: KeyboardEvent) => {
      const btn = scope().querySelector<HTMLButtonElement>('[data-hotkey="save"]');
      if (e.key !== "Enter") e.preventDefault();   // Ctrl+S — 브라우저의 '페이지 저장' 창이 뜨지 않게
      if (btn && !btn.disabled && shown(btn)) { e.preventDefault(); btn.click(); }
    };

    // 먼저 받는다(capture) — 선택 목록 칸의 Enter 가 첫 항목을 골라 버리기 전에
    const onDownFirst = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && isCombo(t) && (e.key === "ArrowDown" || e.key === "ArrowUp")) { touched.add(t); return; }
      // 선택 목록이 열린 칸에서 Ctrl+Enter — 손대지 않은 칸이면 첫 항목이 골라지지 않게 여기서 바로 저장한다
      if (t && isCombo(t) && isSave(e) && e.key === "Enter") {
        if (!touched.has(t)) { e.stopPropagation(); save(e); }
        return;
      }
      const cell = navTarget(e);
      if (!cell || !isCombo(cell)) return;
      const dir = e.shiftKey ? -1 : 1;
      if (touched.has(cell)) { window.setTimeout(() => move(cell, dir), 0); return; }   // 고른 뒤(또는 적은 대로) 옮긴다
      e.preventDefault(); e.stopPropagation();
      move(cell, dir);
    };

    const onDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (isSave(e)) { save(e); return; }
      // 검색 칸
      if (mod && !e.altKey && !e.shiftKey && key === "f") {
        const box = Array.from(scope().querySelectorAll<HTMLInputElement>('[data-hotkey="find"]')).find(shown);
        if (!box || document.activeElement === box) return;
        e.preventDefault();
        focusCell(box);
        return;
      }
      // 다음 칸 · 이전 칸 — 칸이 Enter 를 스스로 쓴 경우(품목 검색에서 고르기 등)는 건드리지 않는다
      const cell = navTarget(e);
      if (!cell || isCombo(cell) || e.defaultPrevented) return;
      if (cell.dataset.hotkey === "find" && (cell as HTMLInputElement).value.trim()) return;
      e.preventDefault();
      move(cell, e.shiftKey ? -1 : 1);
    };

    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("input", onInput, true);
    window.addEventListener("keydown", onDownFirst, true);
    window.addEventListener("keydown", onDown);
    return () => {
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("input", onInput, true);
      window.removeEventListener("keydown", onDownFirst, true);
      window.removeEventListener("keydown", onDown);
    };
  }, []);
}

// 키보드를 쓰는 기기인가(마우스가 있는 화면) — 단축키 표시는 여기서만. 서버·첫 그림에서는 false
export function useKbd(): boolean {
  const [kbd, setKbd] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(hover: hover) and (pointer: fine)");
    const set = () => setKbd(m.matches);
    set();
    m.addEventListener("change", set);
    return () => m.removeEventListener("change", set);
  }, []);
  return kbd;
}
