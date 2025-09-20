"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../../lib/api';

export default function DraftPage() {
  const router = useRouter();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [aiStatus, setAiStatus] = useState('');
  const [improvements, setImprovements] = useState<string[]>([]);
  const [strictSteps, setStrictSteps] = useState<string[]>([]);
  const [documents, setDocuments] = useState<Array<{ type: string; title: string; content: string }>>([]);

  async function loadCase(id: string, token: string) {
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
    if (res.status === 401) {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('user');
      router.replace('/start/login');
      return;
    }
    if (res.status === 403) { router.replace('/kyc'); return; }
    const data = await res.json();
    if (res.ok) {
      setContent(data?.case?.draft || '');
      const ai = data?.case?.ai || {};
      setImprovements(Array.isArray(ai?.improvements) ? ai.improvements : []);
      setStrictSteps(Array.isArray(ai?.strictActionSteps) ? ai.strictActionSteps : []);
      setDocuments(Array.isArray(data?.case?.documents) ? data.case.documents : []);
    }
  }

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    const id = localStorage.getItem('caseId');
    if (!token) {
      router.replace('/start/login');
      return;
    }
    if (!id) {
      router.replace('/start/transcript');
      return;
    }
    setCaseId(id);
    (async () => {
      try {
        await loadCase(id, token);
      } catch {
        setStatus('Error loading case');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  async function save() {
    if (!caseId) return;
    setStatus('Saving...');
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/draft`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
    if (res.ok) setStatus('Saved ✔'); else setStatus('Save failed');
  }

  async function generateDraft() {
    if (!caseId) return;
    setAiStatus('Generating draft with Gemini...');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/generate-draft`, { method: 'POST', timeoutMs: 60000 });
      if (res.status === 401) { localStorage.removeItem('accessToken'); localStorage.removeItem('user'); router.replace('/start/login'); return; }
      if (res.status === 403) { setAiStatus('KYC required — complete Aadhaar verification.'); router.replace('/kyc'); return; }
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      setContent(j?.draft || '');
      setImprovements(Array.isArray(j?.improvements) ? j.improvements : []);
      setStrictSteps(Array.isArray(j?.strictActionSteps) ? j.strictActionSteps : []);
      setAiStatus('Draft generated ✔');
    } catch (e: any) {
      setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
    }
  }

  async function improveDraft() {
    if (!caseId) return;
    setAiStatus('Improving draft with Gemini...');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/improve-draft`, { method: 'POST', timeoutMs: 60000 });
      if (res.status === 401) { localStorage.removeItem('accessToken'); localStorage.removeItem('user'); router.replace('/start/login'); return; }
      if (res.status === 403) { setAiStatus('KYC required — complete Aadhaar verification.'); router.replace('/kyc'); return; }
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      setContent(j?.draft || content);
      setImprovements(Array.isArray(j?.improvements) ? j.improvements : improvements);
      setStrictSteps(Array.isArray(j?.strictActionSteps) ? j.strictActionSteps : strictSteps);
      setAiStatus('Draft improved ✔');
    } catch (e: any) {
      setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
    }
  }

  async function generateAllDocuments() {
    if (!caseId) return;
    setAiStatus('Generating filing documents with Gemini...');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/generate-docs`, { method: 'POST', timeoutMs: 60000 });
      if (res.status === 401) { localStorage.removeItem('accessToken'); localStorage.removeItem('user'); router.replace('/start/login'); return; }
      if (res.status === 403) { setAiStatus('KYC required — complete Aadhaar verification.'); router.replace('/kyc'); return; }
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      setDocuments(Array.isArray(j?.documents) ? j.documents : []);
      setAiStatus('Documents generated ✔');
    } catch (e: any) {
      setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
    }
  }

  if (loading) return <main className="text-slate-300">Loading...</main>;

  return (
    <main className="space-y-6 max-w-2xl">
      <h1 className="text-3xl font-bold">Case Draft</h1>
      <p className="text-slate-400">Draft your complaint. You can generate with Gemini, iterate, improve, and save as needed.</p>
      <div className="flex gap-3">
        <button onClick={generateDraft} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Generate with Gemini</button>
        <button onClick={improveDraft} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Ask for Improvements</button>
        <button onClick={generateAllDocuments} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500">Generate All Documents</button>
      </div>
      {aiStatus && <div className="text-sm text-slate-300">{aiStatus}</div>}
      <textarea value={content} onChange={e=>setContent(e.target.value)} rows={16} className="w-full rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 outline-none focus:ring-brand-500" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <h3 className="text-lg font-semibold">Suggested Improvements</h3>
          <ul className="mt-2 list-disc list-inside text-sm text-slate-300 space-y-1">
            {improvements.map((s, i) => <li key={i}>{s}</li>)}
            {!improvements.length && <li className="list-none text-slate-400">No suggestions yet.</li>}
          </ul>
        </div>
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <h3 className="text-lg font-semibold">Strict Action Steps</h3>
          <ul className="mt-2 list-decimal list-inside text-sm text-slate-300 space-y-1">
            {strictSteps.map((s, i) => <li key={i}>{s}</li>)}
            {!strictSteps.length && <li className="list-none text-slate-400">No steps yet.</li>}
          </ul>
        </div>
      </div>
      <div className="flex gap-3">
        <button onClick={save} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Save</button>
        <a href="/start/evidence" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Next: Evidence Upload →</a>
      </div>
      {status && <div className="text-sm text-slate-300">{status}</div>}

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 mt-2">
        <h3 className="text-lg font-semibold">Generated Documents</h3>
        <ul className="mt-2 space-y-3">
          {documents.map((d, i) => (
            <li key={i} className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-300 text-sm">{d.type}</div>
              <div className="font-semibold">{d.title}</div>
              <pre className="mt-2 whitespace-pre-wrap text-sm text-slate-200 max-h-64 overflow-y-auto">{d.content}</pre>
            </li>
          ))}
          {!documents.length && <li className="text-slate-400 text-sm">No documents yet. Click "Generate All Documents".</li>}
        </ul>
      </section>
    </main>
  );
}
