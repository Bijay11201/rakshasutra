"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LawyerIntakeRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/start/intake?mode=lawyer');
  }, [router]);
  return (
    <main className="max-w-xl">
      <h1 className="text-2xl font-bold">Redirecting to Intake…</h1>
      <p className="text-slate-400">Opening the citizen/victim intake flow in lawyer mode.</p>
    </main>
  );
}
