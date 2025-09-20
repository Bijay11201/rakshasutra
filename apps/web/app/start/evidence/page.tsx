"use client";

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../../lib/api';

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default function EvidencePage() {
  const router = useRouter();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<Array<{ id: string; sha256: string; key: string; mime: string | null; size: number | null; docType?: string | null }>>([]);
  const [uploading, setUploading] = useState(false);
  const [requiredDocs, setRequiredDocs] = useState<string[]>([]);
  const [docType, setDocType] = useState<string>('');
  const [customDocType, setCustomDocType] = useState<string>('');
  const token = useMemo(() => (typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null), []);

  async function loadCase() {
    if (!token) return;
    const id = localStorage.getItem('caseId');
    if (!id) return router.replace('/start/transcript');
    setCaseId(id);
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
    const data = await res.json();
    if (res.ok) {
      setItems((data?.evidences || []) as any);
      const docs = data?.case?.ai?.analysis?.requiredDocuments || [];
      if (Array.isArray(docs)) setRequiredDocs(docs);
      if (!docType && Array.isArray(docs) && docs.length) setDocType(docs[0]);
    }
  }

  useEffect(() => {
    if (!token) {
      router.replace('/start/login');
      return;
    }
    loadCase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function onFileSelected(file: File) {
    setUploading(true);
    setStatus('Hashing...');
    try {
      const buffer = await file.arrayBuffer();
      const digest = await sha256Hex(buffer);
      setStatus('Requesting presign...');
      const pres = await fetchWithAuth('http://localhost:3001/api/presign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, mime: file.type, size: file.size }) });
      if (!pres.ok) {
        const t = await pres.text();
        throw new Error(t);
      }
      const pjson = await pres.json();
      if (pjson?.url && pjson?.fields && pjson.url.includes('amazonaws.com')) {
        setStatus('Uploading to S3...');
        const form = new FormData();
        Object.entries<string>(pjson.fields).forEach(([k, v]) => form.append(k, v));
        form.append('file', new Blob([buffer], { type: file.type }), file.name);
        const up = await fetch(pjson.url, { method: 'POST', body: form });
        if (!(up.status === 204 || up.status === 201)) {
          const txt = await up.text();
          throw new Error(`S3 upload failed: ${up.status} ${txt}`);
        }
      }
      setStatus('Registering evidence...');
      const selectedType = docType === '__other__' ? (customDocType || '') : docType;
      const reg = await fetchWithAuth('http://localhost:3001/api/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, key: pjson.fields?.key || pjson.key || 'uploads/stub', mime: file.type, size: file.size, caseId, docType: selectedType }) });
      const regData = await reg.json();
      if (!reg.ok) throw new Error(regData?.error || 'register_failed');
      setStatus('Evidence registered ✔');
      await loadCase();
    } catch (e: any) {
      setStatus(`Error: ${e?.message || 'upload failed'}`);
    } finally {
      setUploading(false);
    }
  }

  async function updateDocType(evidenceId: string, newType: string) {
    if (!token) return;
    const res = await fetchWithAuth(`http://localhost:3001/api/evidence/${evidenceId}/doc-type`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docType: newType }) });
    if (res.ok) await loadCase();
  }

  async function appendLatestToVault() {
    if (!items.length) return;
    setStatus('Appending to vault...');
    const last = items[items.length - 1];
    const res = await fetchWithAuth('http://localhost:3001/api/vault/append', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ evidenceId: last.id }) });
    if (res.ok) setStatus('Vault attestation recorded ✔'); else setStatus('Vault append failed');
  }

  return (
    <main className="space-y-6">
      <h1 className="text-3xl font-bold">Evidence Upload</h1>
      <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
          <input type="file" onChange={(e)=> e.target.files && onFileSelected(e.target.files[0])} />
          <div className="flex items-center gap-2 text-sm">
            <label className="text-slate-300">Document type:</label>
            <select value={docType} onChange={(e)=>setDocType(e.target.value)} className="rounded-md bg-slate-800/80 px-2 py-1 ring-1 ring-white/10">
              {requiredDocs.map((rd, i) => <option key={i} value={rd}>{rd}</option>)}
              <option value="__other__">Other…</option>
            </select>
            {docType==='__other__' && (
              <input value={customDocType} onChange={(e)=>setCustomDocType(e.target.value)} placeholder="Enter type" className="rounded-md bg-slate-800/80 px-2 py-1 ring-1 ring-white/10" />
            )}
          </div>
        </div>
        <div className="text-sm text-slate-300 mt-2">{status}</div>
        <div className="mt-3 flex gap-3">
          <button disabled={!items.length || uploading} onClick={appendLatestToVault} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 disabled:opacity-50">Append Latest to Vault</button>
          <a href="/start/review" className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Next: Review & Submit →</a>
        </div>
      </div>

      <div>
        <h2 className="text-xl font-semibold mb-2">Attached Evidence</h2>
        <ul className="space-y-2 text-sm">
          {items.map(it => {
            const currentType = it.docType || '';
            return (
              <li key={it.id} className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
                <div className="font-medium break-all">{it.key}</div>
                <div className="text-slate-400">SHA-256: <span className="font-mono text-xs break-all">{it.sha256}</span></div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-slate-300 text-sm">Type:</span>
                  <select value={currentType || ''} onChange={(e)=>updateDocType(it.id, e.target.value)} className="rounded-md bg-slate-800/80 px-2 py-1 ring-1 ring-white/10">
                    <option value="">(unset)</option>
                    {requiredDocs.map((rd, i) => <option key={i} value={rd}>{rd}</option>)}
                  </select>
                </div>
              </li>
            );
          })}
          {!items.length && <li className="text-slate-400">No files yet.</li>}
        </ul>
      </div>

      <div>
        <h2 className="text-xl font-semibold mb-2">Required Documents</h2>
        <ul className="space-y-2 text-sm">
          {requiredDocs.map((rd, i) => {
            const done = items.some(it => (it.docType || '').toLowerCase() === rd.toLowerCase());
            return (
              <li key={i} className={`rounded-lg p-3 ring-1 ${done ? 'bg-emerald-900/40 ring-emerald-500/40' : 'bg-slate-800/60 ring-white/10'}`}>
                <div className="flex items-center justify-between">
                  <span className="font-medium">{rd}</span>
                  <span className={`text-xs ${done ? 'text-emerald-300' : 'text-slate-400'}`}>{done ? 'Provided' : 'Missing'}</span>
                </div>
              </li>
            );
          })}
          {!requiredDocs.length && <li className="text-slate-400">No specific documents required yet. Analyze the case from the Transcript page.</li>}
        </ul>
      </div>
    </main>
  );
}
