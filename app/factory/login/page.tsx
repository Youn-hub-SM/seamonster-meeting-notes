"use client";

// 파도소리 전용 로그인 — 씨몬스터 로그인(/b2b/login)과 완전히 분리된 화면.
// 검증은 같은 /api/b2b/auth 를 쓴다(비밀번호가 신원, 역할은 서버가 판단).

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import "../factory.css";

export default function FactoryLoginPage() {
  return (
    <Suspense fallback={<div className="b2b-loading">불러오는 중...</div>}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get("redirect") || "/factory";
  const redirect = raw.startsWith("/") ? raw : "/factory"; // 외부 주소로의 이탈 방지
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => { document.title = "파도소리 재고관리"; }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) { setError("비밀번호를 입력하세요"); return; }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/b2b/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error || "로그인 실패");
      router.push(redirect);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "로그인 중 오류");
      setLoading(false);
    }
  }

  return (
    <div className="fac-login">
      <div className="fac-login-card">
        <h1 className="fac-login-title">파도소리 재고관리</h1>
        <form onSubmit={handleSubmit}>
          <label className="b2b-field">
            <span className="b2b-field-label">비밀번호</span>
            <input
              type="password"
              className="b2b-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              disabled={loading}
              aria-invalid={error ? "true" : undefined}
            />
          </label>
          {error && <div className="b2b-error" role="alert">{error}</div>}
          <button type="submit" className="b2b-btn-primary" disabled={loading}>
            {loading ? "확인 중..." : "들어가기"}
          </button>
        </form>
      </div>
    </div>
  );
}
