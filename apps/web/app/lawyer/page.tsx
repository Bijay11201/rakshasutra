"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../lib/api';

export default function LawyerPage() {
  const router = useRouter();
  const [kyc, setKyc] = useState<boolean | null>(null);
  const [status, setStatus] = useState('');
  const [isAdvocate, setIsAdvocate] = useState<boolean | null>(null);

  async function loadKyc() {
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) return;
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/status');
      const j = await res.json();
      if (res.ok) setKyc(!!j?.kycVerified);
    } catch {}
  }

  async function verifyKyc() {
    setStatus('Verifying…');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/verify', { method: 'POST' });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'kyc_failed');
      setKyc(true);
      setStatus('KYC verified ✔');
    } catch (e: any) {
      setStatus(e?.message || 'KYC failed');
    }
  }

  useEffect(() => { loadKyc(); }, []);

  // Guard: redirect non-advocates to citizen intake
  useEffect(() => {
    (async () => {
      try {
        const token = localStorage.getItem('accessToken');
        if (!token) { setIsAdvocate(false); router.replace('/start/login'); return; }
        const res = await fetchWithAuth('http://localhost:3001/api/auth/me');
        const j = await res.json();
        const roles: string[] = Array.isArray(j?.user?.roles) ? j.user.roles : [];
        const adv = roles.includes('advocate');
        setIsAdvocate(adv);
        if (!adv) router.replace('/start/intake');
      } catch {
        router.replace('/start/login');
      }
    })();
  }, [router]);

  if (isAdvocate === false) {
    return (
      <main className="space-y-6 max-w-3xl">
        <h1 className="text-3xl font-bold">Lawyer Dashboard</h1>
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 text-slate-300">
          Redirecting… This area requires an advocate account.
        </div>
      </main>
    );
  }
  return (
    <main className="space-y-6 max-w-3xl">
      <h1 className="text-3xl font-bold">Lawyer Dashboard</h1>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold">User Login / KYC</h2>
        <div className="mt-2 flex items-center gap-3">
          <span className={`px-2 py-1 rounded-md text-sm ${kyc ? 'bg-emerald-700/60 text-emerald-200' : 'bg-yellow-700/40 text-yellow-200'}`}>
            {kyc ? 'KYC Verified' : 'KYC Pending'}
          </span>
          {!kyc && (
            <button onClick={verifyKyc} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Verify Now</button>
          )}
          {status && <span className="text-slate-400 text-sm">{status}</span>}
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Link href="/lawyer/cases" className="rounded-xl bg-blue-900/40 ring-1 ring-white/10 p-4 hover:bg-blue-900/60">
          <div className="text-xl font-semibold">Case List / Filter</div>
          <div className="text-slate-300 text-sm">Browse and filter cases</div>
        </Link>
        <Link href="/start/intake?mode=lawyer" className="rounded-xl bg-emerald-900/40 ring-1 ring-white/10 p-4 hover:bg-emerald-900/60">
          <div className="text-xl font-semibold">New Intake (Citizen Flow)</div>
          <div className="text-slate-300 text-sm">Use camera/voice intake on behalf of a client</div>
        </Link>
        <Link href="/lawyer/chat" className="rounded-xl bg-orange-900/40 ring-1 ring-white/10 p-4 hover:bg-orange-900/60">
          <div className="text-xl font-semibold">Research Chat</div>
          <div className="text-slate-300 text-sm">Chat with attachments & case context</div>
        </Link>
        <Link href="/lawyer/notifications" className="rounded-xl bg-blue-900/40 ring-1 ring-white/10 p-4 hover:bg-blue-900/60">
          <div className="text-xl font-semibold">Notifications / Alerts</div>
          <div className="text-slate-300 text-sm">See system alerts</div>
        </Link>
      </section>
    </main>
  );
}
