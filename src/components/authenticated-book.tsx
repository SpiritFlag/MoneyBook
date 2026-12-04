"use client";

import { SignIn, UserButton, useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { SWRConfig } from "swr";
import { BookAccountContext, getAndroidBookAccount, useAndroidBook } from "@/lib/android-book";

// 계정이 바뀌면 조회 캐시와 입력 화면을 함께 새로 만듭니다.
const accountCache = { provider: () => new Map() };

function BookSession({ userId, children }: { userId: string; children: React.ReactNode }) {
  return <BookAccountContext.Provider value={userId}><SWRConfig key={userId} value={accountCache}>
    {children}
  </SWRConfig></BookAccountContext.Provider>;
}

function BookLoading() {
  return <p role="status" className="py-16 text-center text-muted-foreground">장부 열쇠를 확인하고 있어요…</p>;
}

function BrowserBook({ children }: { children: React.ReactNode }) {
  const { isLoaded, userId } = useAuth();
  if (!isLoaded) return <BookLoading />;
  if (!userId) return (
    <section className="flex min-h-[70vh] flex-col items-center justify-center gap-6 px-4">
      <div className="text-center"><h1 className="text-2xl font-bold">나의 머니북 열기</h1><p className="mt-2 text-sm text-muted-foreground">유니버스 계정으로 로그인해 주세요.</p></div>
      <SignIn routing="hash" fallbackRedirectUrl="/" />
    </section>
  );
  return <BookSession userId={userId}>
    <div className="book-account-bar">
      <span>나의 머니북</span><UserButton />
    </div>
    {children}
  </BookSession>;
}

function AndroidBook({ children }: { children: React.ReactNode }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    const request = new AbortController();
    void getAndroidBookAccount(request.signal).then(setUserId).catch(error => {
      if (!request.signal.aborted) setFailure(error instanceof Error ? error.message : "머니북 앱 계정을 확인하지 못했어요.");
    });
    return () => request.abort();
  }, []);

  if (failure) return <section className="rounded-3xl bg-card p-6 text-center">
    <p role="alert">{failure}</p>
    <button type="button" className="mt-4 text-primary underline" onClick={() => window.location.reload()}>다시 연결</button>
  </section>;
  if (!userId) return <BookLoading />;
  return <BookSession userId={userId}>{children}</BookSession>;
}

export function AuthenticatedBook({ children }: { children: React.ReactNode }) {
  return useAndroidBook() ? <AndroidBook>{children}</AndroidBook> : <BrowserBook>{children}</BrowserBook>;
}
