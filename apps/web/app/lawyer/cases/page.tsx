"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { fetchWithAuth } from '../../../lib/api';

export default function LawyerCasesPage() {
  const [items, setItems] = useState<Array<{ id: string; status: string; updatedAt: string; clientName?: string | null; createdByRole?: string }>>([]);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const url = new URL('http://localhost:3001/api/lawyer/cases');
      if (status) url.searchParams.set('status', status);
      if (q) url.searchParams.set('q', q);
      const res = await fetchWithAuth(url.toString());
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'load_failed');
      setItems(Array.isArray(j?.cases) ? j.cases : []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  return (
    <main className="space-y-6 max-w-4xl">
      <h1 className="text-3xl font-bold">Cases</h1>
      <div className="flex gap-2 items-end">
        <div className="flex flex-col">
          <label className="text-sm text-slate-400">Status</label>
          <select value={status} onChange={(e)=>setStatus(e.target.value)} className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10">
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
          </select>
        </div>
        <div className="flex flex-col flex-1">
          <label className="text-sm text-slate-400">Search</label>
          <input value={q} onChange={(e)=>setQ(e.target.value)} placeholder="Search id/transcript/draft" className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
        </div>
        <button onClick={load} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Filter</button>
      </div>

      {loading ? (
        <div className="text-slate-400">Loading…</div>
      ) : error ? (
        <div className="text-red-300">{error}</div>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-lg bg-slate-900/60 ring-1 ring-white/10 p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="font-semibold truncate">Case {c.id}</div>
                  <div className="text-sm text-slate-400">Status: {c.status} • Updated: {new Date(c.updatedAt).toLocaleString()}</div>
                  <div className="text-sm text-slate-300 mt-1">
                    Client: {c.clientName || '—'}
                    {c.createdByRole && (
                      <span className="ml-2 px-2 py-0.5 rounded-md text-xs bg-slate-800 ring-1 ring-white/10">{c.createdByRole}</span>
                    )}
                  </div>
                </div>
                <Link href={`/lawyer/cases/${encodeURIComponent(c.id)}`} className="shrink-0 px-3 py-1.5 rounded-md bg-brand-600 hover:bg-brand-500">Open</Link>
              </div>
            </li>
          ))}
          {!items.length && <li className="text-slate-400">No cases found.</li>}
        </ul>
      )}
    </main>
  );
}
