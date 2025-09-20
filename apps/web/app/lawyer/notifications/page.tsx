"use client";

import { useEffect, useState } from 'react';
import { fetchWithAuth } from '../../../lib/api';

type Note = { id: string; type: string; message: string; read: boolean; createdAt: string };

export default function LawyerNotificationsPage() {
  const [items, setItems] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/lawyer/notifications');
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'load_failed');
      setItems(Array.isArray(j?.notifications) ? j.notifications : []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  async function markRead(id: string) {
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/lawyer/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
      if (res.ok) setItems((xs) => xs.map((n) => (n.id === id ? { ...n, read: true } : n)));
    } catch {}
  }

  useEffect(() => { load(); }, []);

  return (
    <main className="space-y-6 max-w-3xl">
      <h1 className="text-3xl font-bold">Notifications / Alerts</h1>
      {loading ? (
        <div className="text-slate-400">Loading…</div>
      ) : error ? (
        <div className="text-red-300">{error}</div>
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n.id} className={`rounded-lg ring-1 ring-white/10 p-4 ${n.read ? 'bg-slate-900/40' : 'bg-slate-900/70'}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="uppercase text-xs tracking-wide text-slate-400">{n.type}</div>
                  <div>{n.message}</div>
                  <div className="text-xs text-slate-500">{new Date(n.createdAt).toLocaleString()}</div>
                </div>
                {!n.read && (
                  <button onClick={() => markRead(n.id)} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Mark Read</button>
                )}
              </div>
            </li>
          ))}
          {!items.length && <li className="text-slate-400">No notifications.</li>}
        </ul>
      )}
    </main>
  );
}
