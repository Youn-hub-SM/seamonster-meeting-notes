"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="b2b-loading">불러오는 중...</div>}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const redirect = params.get("redirect") || "/b2b";
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) {
      setError("비밀번호를 입력하세요");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/b2b/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error || "로그인하지 못했습니다. 비밀번호를 확인하세요");
      // 인증 성공 → redirect 로 이동. router.refresh 로 서버 컴포넌트 다시 로드.
      router.push(redirect);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그인하지 못했습니다. 비밀번호를 확인하세요");
      setLoading(false);
    }
  }

  return (
    // 로그인은 셸(왼쪽 메뉴) 없이 그린다. 모양은 globals.css .sm-login — 급여 창 로그인과 같은 카드(2026-12-18)
    <div className="sm-login">
      <div className="sm-login-card">
        <h1 className="sm-login-title">씨몬스터 업무 도우미</h1>
        <form onSubmit={handleSubmit}>
          <label className="b2b-field">
            <span className="b2b-field-label">비밀번호</span>
            <input
              type="password"
              className="b2b-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error === "비밀번호를 입력하세요" ? "true" : undefined}
              autoComplete="current-password"
              autoFocus
              disabled={loading}
            />
          </label>
          {error && <div className="b2b-error" role="alert">{error}</div>}
          <button type="submit" className="b2b-btn-primary" disabled={loading}>
            {loading ? "확인 중..." : "들어가기"}
          </button>
        </form>
      </div>
      <p className="sm-login-copy">© 2026 seamonster corp. All rights reserved.</p>
    </div>
  );
}
