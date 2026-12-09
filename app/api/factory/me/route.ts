import { NextRequest, NextResponse } from "next/server";
import { factoryWho } from "@/app/lib/factory-db";

export const dynamic = "force-dynamic";

// GET — 지금 로그인한 사람의 이름과 관리자 여부. 왼쪽 메뉴가 쓴다(로그아웃 옆 이름, 관리자 메뉴 표시).
//  DB 를 읽지 않는다 — 메뉴를 옮길 때마다 부르므로 가볍게.
export async function GET(req: NextRequest) {
  try {
    const u = await factoryWho(req);
    if (!u.name) return NextResponse.json({ ok: false }, { status: 401 });
    return NextResponse.json({ ok: true, name: u.name, admin: u.admin });
  } catch {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
}
