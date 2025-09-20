"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { fetchWithAuth } from '../../lib/api';

type User = { id: string; name: string; email?: string; roles: string[]; kycVerified?: boolean };

export default function Header() {
  const [user, setUser] = useState<User | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    if (!token) return;
    (async () => {
      try {
        const res = await fetchWithAuth('http://localhost:3001/api/auth/me');
        if (res.ok) {
          const j = await res.json();
          if (j?.user) setUser(j.user);
        }
      } catch {}
    })();
  }, [pathname]);

  return (
    <header className="mb-6 sticky top-0 z-40 backdrop-blur bg-slate-950/60 border-b border-white/10">
      <div className="flex items-center justify-between px-4 py-3">
        <Link href="/" className="text-xl font-bold">BAAP Legal</Link>
        <nav className="hidden sm:flex flex-wrap items-center gap-1 sm:gap-2 text-sm">
          <Link href="/start/intake" className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Start</Link>
          <Link href="/start/evidence" className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Evidence</Link>
          {user && (
            <Link href="/emergency" className="px-3 py-1.5 rounded-md bg-red-900/50 hover:bg-red-900/70 ring-1 ring-white/10">Emergency</Link>
          )}
          {user && (
            <Link href={user?.roles?.includes('advocate') ? '/lawyer' : '/dashboard'} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Dashboard</Link>
          )}
          {user && (
            <Link href="/notifications" className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Notifications</Link>
          )}
          {user?.roles?.includes('advocate') && (
            <>
              <Link href="/lawyer" className="px-3 py-1.5 rounded-md bg-blue-900/50 hover:bg-blue-900/70 ring-1 ring-white/10">Lawyer</Link>
              <Link href="/lawyer/intake" className="px-3 py-1.5 rounded-md bg-emerald-900/50 hover:bg-emerald-900/70 ring-1 ring-white/10">Victim Intake</Link>
            </>
          )}
          {user ? (
            user.kycVerified ? (
              <span title="KYC Verified" className="px-3 py-1.5 rounded-md bg-emerald-700/60 ring-1 ring-white/10">KYC ✔</span>
            ) : (
              <Link href="/kyc" className="px-3 py-1.5 rounded-md bg-yellow-700/50 hover:bg-yellow-700/60 ring-1 ring-white/10" title="Complete KYC">KYC Pending</Link>
            )
          ) : null}
        </nav>
      </div>

      {/* Mobile tab bar */}
      <div className="sm:hidden px-2 pb-2">
        <nav className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <Link href="/start/intake" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 text-sm">Start</Link>
          <Link href="/start/evidence" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 text-sm">Evidence</Link>
          {user && (
            <Link href="/emergency" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-red-900/50 hover:bg-red-900/70 ring-1 ring-white/10 text-sm">Emergency</Link>
          )}
          {user && (
            <Link href={user?.roles?.includes('advocate') ? '/lawyer' : '/dashboard'} className="whitespace-nowrap px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 text-sm">Dashboard</Link>
          )}
          {user && (
            <Link href="/notifications" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 text-sm">Notifications</Link>
          )}
          {user?.roles?.includes('advocate') && (
            <>
              <Link href="/lawyer" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-blue-900/50 hover:bg-blue-900/70 ring-1 ring-white/10 text-sm">Lawyer</Link>
              <Link href="/lawyer/intake" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-emerald-900/50 hover:bg-emerald-900/70 ring-1 ring-white/10 text-sm">Victim Intake</Link>
            </>
          )}
          {user ? (
            user.kycVerified ? (
              <span title="KYC Verified" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-emerald-700/60 ring-1 ring-white/10 text-sm">KYC ✔</span>
            ) : (
              <Link href="/kyc" className="whitespace-nowrap px-3 py-1.5 rounded-md bg-yellow-700/50 hover:bg-yellow-700/60 ring-1 ring-white/10 text-sm" title="Complete KYC">KYC</Link>
            )
          ) : null}
        </nav>
      </div>
    </header>
  );
}
