"use client";

import { AuthLoading, Authenticated, useMutation } from "convex/react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { Header } from "@/components/Header";

/** Layout of the signed-in area: syncs the Convex user row once per session. */
export default function MemberLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <AuthLoading>
          <p className="text-stone-500">Loading…</p>
        </AuthLoading>
        <Authenticated>
          <EnsureUser>{children}</EnsureUser>
        </Authenticated>
      </main>
    </>
  );
}

function EnsureUser({ children }: { children: ReactNode }) {
  const store = useMutation(api.users.store);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    store({}).then(() => setReady(true));
  }, [store]);
  return ready ? <>{children}</> : <p className="text-stone-500">Setting up your account…</p>;
}
