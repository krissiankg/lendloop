"use client";

import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { Header } from "@/components/Header";
import { categoryLabel } from "@/lib/labels";

/** Public landing page: read-only list of available tools (name + category only). */
export default function HomePage() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12">
        <section className="mb-10 max-w-2xl">
          <h1 className="text-4xl font-semibold tracking-tight">Borrow what you need. Lend what you don&apos;t.</h1>
          <p className="mt-3 text-stone-600">
            LendLoop is a tool-lending board for neighbors. List the drill that sits in your garage, borrow a ladder for
            the weekend, and get reminders when it is time to give things back.
          </p>
          <div className="mt-6">
            <Unauthenticated>
              <SignInButton mode="modal" forceRedirectUrl="/board">
                <button className="btn-primary px-4 py-2 text-base">Sign in to lend or borrow</button>
              </SignInButton>
            </Unauthenticated>
            <Authenticated>
              <Link href="/board" className="btn-primary px-4 py-2 text-base">
                Go to the board
              </Link>
            </Authenticated>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Available right now</h2>
          {tools === undefined ? (
            <p className="text-stone-500">Loading…</p>
          ) : tools.length === 0 ? (
            <p className="text-stone-500">No tools listed yet. Be the first to lend one.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {tools.map((tool, i) => (
                <li key={`${tool.name}-${i}`} className="card flex items-center justify-between">
                  <span className="font-medium">{tool.name}</span>
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">
                    {categoryLabel(tool.category)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
