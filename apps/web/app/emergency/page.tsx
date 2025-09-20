"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../lib/api';

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default function EmergencyPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [immutable, setImmutable] = useState<null | { immutableId: string; ipfsCid: string; chainTxId: string; anchoredAt: string; sha256: string; mime: string | null; size: number | null; evidenceId: string }>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    if (!token) router.replace('/start/login');
  }, [router]);

  async function onFileChange(file: File | null) {
    if (!file) return;
    setBusy(true);
    setStatus('Hashing file (SHA-256)…');
    setError('');
    setImmutable(null);
    try {
      const buffer = await file.arrayBuffer();
      const digest = await sha256Hex(buffer);
      setStatus('Anchoring with Vault…');
      const res = await fetchWithAuth('http://localhost:3001/api/vault/anchor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, mime: file.type || 'application/octet-stream', size: file.size }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'anchor_failed');
      setImmutable({ immutableId: j.immutableId, ipfsCid: j.ipfsCid, chainTxId: j.chainTxId, anchoredAt: j.anchoredAt, sha256: String(j?.metadata?.sha256 || digest), mime: j?.metadata?.mime || null, size: j?.metadata?.size || null, evidenceId: String(j?.evidenceId || '') });
      setStatus('Anchored ✔');
    } catch (e: any) {
      setError(e?.message || 'Failed to anchor');
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-6 max-w-3xl">
      <h1 className="text-3xl font-bold">Emergency Upload</h1>
      <p className="text-slate-300">Anchor critical evidence immediately. This will compute a SHA-256 hash in your browser and anchor it to an immutable record (IPFS/Filecoin + blockchain). No KYC required for emergency anchoring.</p>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <label className="inline-flex items-center gap-2 px-4 py-3 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer ring-1 ring-white/10">
          <input type="file" className="hidden" onChange={(e)=>onFileChange(e.target.files?.[0] || null)} />
          <span>Choose a file to anchor</span>
        </label>
        {status && <div className="mt-2 text-sm text-slate-400">{status}</div>}
        {error && <div className="mt-2 text-sm text-red-300">{error}</div>}
      </section>

      {immutable && (
        <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 space-y-2">
          <h2 className="text-xl font-semibold">Immutable Evidence</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
            <div className="rounded-md bg-slate-800/60 p-3 ring-1 ring-white/10">
              <div className="text-slate-400">Immutable ID</div>
              <div className="font-mono break-all">{immutable.immutableId}</div>
            </div>
            <div className="rounded-md bg-slate-800/60 p-3 ring-1 ring-white/10">
              <div className="text-slate-400">IPFS CID</div>
              <div className="font-mono break-all">{immutable.ipfsCid}</div>
            </div>
            <div className="rounded-md bg-slate-800/60 p-3 ring-1 ring-white/10">
              <div className="text-slate-400">Blockchain Tx</div>
              <div className="font-mono break-all">{immutable.chainTxId}</div>
            </div>
            <div className="rounded-md bg-slate-800/60 p-3 ring-1 ring-white/10">
              <div className="text-slate-400">Anchored At</div>
              <div>{new Date(immutable.anchoredAt).toLocaleString()}</div>
            </div>
            <div className="rounded-md bg-slate-800/60 p-3 ring-1 ring-white/10 md:col-span-2">
              <div className="text-slate-400">SHA-256</div>
              <div className="font-mono break-all text-xs">{immutable.sha256}</div>
            </div>
          </div>
          <div className="flex gap-2 mt-2">
            <button
              onClick={() => navigator.clipboard.writeText(`ImmutableID: ${immutable.immutableId}\nCID: ${immutable.ipfsCid}\nTx: ${immutable.chainTxId}\nSHA-256: ${immutable.sha256}`)}
              className="px-3 py-2 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10"
            >Copy Details</button>
            <button onClick={() => router.push('/notifications')} className="px-3 py-2 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">View Notifications</button>
          </div>
        </section>
      )}

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold">What happens behind the scenes (simulated)</h2>
        <ul className="mt-2 list-disc list-inside text-slate-300 text-sm space-y-1">
          <li>Encrypt client file and store on IPFS/Filecoin</li>
          <li>Compute SHA-256 hash in-browser</li>
          <li>Anchor hash to blockchain</li>
          <li>Return immutable evidence ID + metadata</li>
          <li>Create chain-of-custody event and notification</li>
        </ul>
      </section>
    </main>
  );
}
