"use client";

import { useEffect, useState } from 'react';
import { fetchWithAuth } from '../../../lib/api';

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Msg = { role: 'user' | 'assistant'; text: string };

type CaseItem = { id: string; status: string; createdAt: string; updatedAt: string };

type Attached = { evidenceId: string; key: string; sha256: string };

export default function LawyerChatPage() {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [caseId, setCaseId] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Attached[]>([]);
  const [uploadStatus, setUploadStatus] = useState('');

  async function loadCases() {
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) return;
      const url = new URL('http://localhost:3001/api/lawyer/cases');
      const res = await fetchWithAuth(url.toString());
      const j = await res.json();
      if (res.ok) {
        const list = Array.isArray(j?.cases) ? j.cases : [];
        setCases(list);
        if (!caseId && list.length) setCaseId(list[0].id);
      }
    } catch {}
  }

  useEffect(() => { loadCases(); /* eslint-disable-next-line */ }, []);

  async function handleFiles(files: FileList | null) {
    if (!files || !files.length) return;
    const file = files[0];
    setUploadStatus('Hashing…');
    try {
      const token = localStorage.getItem('accessToken');
      const buffer = await file.arrayBuffer();
      const digest = await sha256Hex(buffer);
      setUploadStatus('Requesting presigned POST…');
      const pres = await fetchWithAuth('http://localhost:3001/api/presign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, mime: file.type || 'application/octet-stream', size: file.size }) });
      const pdata = await pres.json();
      if (!pres.ok) throw new Error(pdata?.error || 'presign_failed');

      // If real S3, upload
      if (pdata?.url && pdata?.fields && String(pdata.url).includes('amazonaws.com')) {
        setUploadStatus('Uploading to S3…');
        const form = new FormData();
        Object.entries<string>(pdata.fields).forEach(([k, v]) => form.append(k, v));
        form.append('file', new Blob([buffer], { type: file.type || 'application/octet-stream' }), file.name);
        const up = await fetch(pdata.url, { method: 'POST', body: form });
        if (!(up.status === 204 || up.status === 201)) {
          const text = await up.text();
          throw new Error(`S3 upload failed: ${up.status} ${text}`);
        }
      }

      setUploadStatus('Registering evidence…');
      const reg = await fetchWithAuth('http://localhost:3001/api/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, key: pdata.key || pdata.fields?.key || 'uploads/stub', mime: file.type, size: file.size, caseId: caseId || null }) });
      const r = await reg.json();
      if (!reg.ok) throw new Error(r?.error || 'evidence_register_failed');

      const ev = r?.evidence;
      setPending((xs) => [...xs, { evidenceId: ev.id, key: ev.key, sha256: ev.sha256 }]);
      setUploadStatus('Attached ✔');
    } catch (e: any) {
      setUploadStatus(`Upload error: ${e?.message || 'failed'}`);
    }
  }

  async function send() {
    const text = input.trim();
    if (!text && pending.length === 0) return;
    setBusy(true);
    setMessages((xs) => [...xs, { role: 'user', text }]);
    setInput('');
    try {
      const res = await fetchWithAuth('http://localhost:3001/api/lawyer/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId: caseId || null, messages, attachments: pending, jurisdiction }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'chat_failed');
      setMessages((xs) => [...xs, { role: 'assistant', text: j?.reply || 'Okay.' }]);
      setPending([]);
    } catch (e: any) {
      setMessages((xs) => [...xs, { role: 'assistant', text: `Error: ${e?.message || 'failed'}` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-6 max-w-4xl">
      <h1 className="text-3xl font-bold">Research Chat</h1>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className="text-sm text-slate-400">Case</label>
            <select value={caseId} onChange={(e)=>setCaseId(e.target.value)} className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10">
              {cases.map((c) => (
                <option key={c.id} value={c.id}>{c.id} • {c.status}</option>
              ))}
              {!cases.length && <option value="">No cases</option>}
            </select>
          </div>

          <div>
            <label className="block text-sm text-slate-400">Jurisdiction</label>
            <select value={jurisdiction} onChange={(e)=>setJurisdiction(e.target.value)} className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10">
              <option>India</option>
              <option>USA</option>
              <option>UK</option>
              <option>Cross-border</option>
            </select>
          </div>

          <label className="px-3 py-2 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 cursor-pointer">
            <input type="file" className="hidden" onChange={(e)=>handleFiles(e.target.files)} />
            Attach File
          </label>

          {uploadStatus && <div className="text-sm text-slate-400">{uploadStatus}</div>}
        </div>

        {pending.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {pending.map((p) => (
              <span key={p.evidenceId} className="text-xs px-2 py-1 rounded-md bg-slate-800 ring-1 ring-white/10">
                {p.key.split('/').pop()} • {p.sha256.slice(0,8)}
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 h-[480px] overflow-y-auto">
        {messages.length === 0 ? (
          <div className="text-slate-400">Start the conversation — attach files and ask a research question. Citations to IPC/CrPC/IT Act will be included when applicable.</div>
        ) : (
          <div className="space-y-3">
            {messages.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'text-right' : 'text-left'}>
                <div className={`inline-block max-w-[85%] px-3 py-2 rounded-2xl ${m.role === 'user' ? 'bg-brand-600' : 'bg-slate-800/80'}`}>
                  {m.text}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex gap-2">
        <input
          value={input}
          onChange={(e)=>setInput(e.target.value)}
          onKeyDown={(e)=> e.key === 'Enter' && send()}
          placeholder="Ask about law, case strategy, sections…"
          className="flex-1 rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500"
        />
        <button onClick={send} disabled={busy} className="px-4 py-3 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
      </section>
    </main>
  );
}
