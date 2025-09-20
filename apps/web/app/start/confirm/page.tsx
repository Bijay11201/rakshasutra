"use client";

import { useSearchParams } from 'next/navigation';

export default function ConfirmPage() {
  const sp = useSearchParams();
  const sid = sp.get('sid');
  return (
    <main className="space-y-6 text-center">
      <h1 className="text-3xl font-bold">Submission Complete</h1>
      <p className="text-slate-300">Your case has been submitted for filing.</p>
      {sid && (
        <div className="mx-auto max-w-md rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <div className="text-slate-400 text-sm">Submission ID</div>
          <div className="font-mono break-all">{sid}</div>
        </div>
      )}
      <div className="flex justify-center gap-3">
        <a href="/dashboard" className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Go to Dashboard</a>
        <a href="/start" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Start New Case</a>
      </div>
    </main>
  );
}
