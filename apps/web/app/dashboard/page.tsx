"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../lib/api';

type User = { id: string; name: string; email: string; roles: string[]; kycVerified?: boolean; phone?: string | null; language?: string | null; citizenship?: string | null; consentAt?: string | null };

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function fetchMeWithRefresh() {
    const token = localStorage.getItem('accessToken');
    if (!token) {
      router.replace('/start/login');
      return;
    }
    try {
      const res = await fetchWithAuth('http://localhost:3001/api/auth/me');
      if (res.status === 401) {
        // Still unauthorized after refresh: clear and redirect
        localStorage.removeItem('accessToken');
        localStorage.removeItem('user');
        router.replace('/start/login');
        return;
      }
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      setUser(data.user);
    } catch (e: any) {
      setError(e?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchMeWithRefresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onLogout() {
    await fetch('http://localhost:3001/api/auth/logout', { method: 'POST', credentials: 'include' });
    localStorage.removeItem('accessToken');
    localStorage.removeItem('user');
    router.replace('/start/login');
  }

  return (
    <main className="space-y-6">
      <h1 className="text-3xl font-bold">Dashboard</h1>
      {loading && <div className="text-slate-300">Loading...</div>}
      {error && <div className="text-red-300">{error}</div>}
      {user && (
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-6 space-y-3">
          <div>
            <div className="text-slate-300">Welcome</div>
            <div className="text-xl font-semibold">{user.name}</div>
            <div className="text-slate-400">{user.email}</div>
            <div className="mt-2 text-slate-400 text-sm">Roles: {user.roles.join(', ')}</div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-400">KYC</div>
              <div className={user.kycVerified ? 'text-emerald-300' : 'text-yellow-300'}>{user.kycVerified ? 'Verified' : 'Pending'}</div>
            </div>
            <div className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-400">Citizenship</div>
              <div>{user.citizenship || '—'}</div>
            </div>
            <div className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-400">Phone</div>
              <div>{user.phone || '—'}</div>
            </div>
            <div className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-400">Language</div>
              <div>{user.language || '—'}</div>
            </div>
            <div className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3 md:col-span-2">
              <div className="text-slate-400">Consent Timestamp</div>
              <div>{user.consentAt ? new Date(user.consentAt).toLocaleString() : '—'}</div>
            </div>
          </div>

          {!user.kycVerified && (
            <div className="rounded-lg bg-yellow-900/30 ring-1 ring-yellow-500/30 p-3 text-sm text-yellow-200">
              KYC pending — <button onClick={() => router.push('/kyc')} className="underline">Complete KYC</button>
            </div>
          )}

          <div className="mt-2 flex gap-3">
            <button onClick={() => router.push('/start/intake')} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Open Intake</button>
            <button onClick={onLogout} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700">Logout</button>
          </div>
        </div>
      )}
    </main>
  );
}
