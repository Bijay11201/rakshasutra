"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../../lib/api';

export default function TranscriptPage() {
  const router = useRouter();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [aiStatus, setAiStatus] = useState('');
  const [solutionSummary, setSolutionSummary] = useState('');
  const [stepsToFiling, setStepsToFiling] = useState<string[]>([]);
  const [requiredDocuments, setRequiredDocuments] = useState<string[]>([]);

  async function ensureCase(token: string) {
    const existing = localStorage.getItem('caseId');
    if (existing) return existing;
    const res = await fetchWithAuth('http://localhost:3001/api/cases', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data?.case?.id) {
      localStorage.setItem('caseId', data.case.id);
      return data.case.id as string;
    }
    throw new Error('create_case_failed');
  }

  async function loadCase(id: string, token: string) {
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
    const data = await res.json();
    if (res.ok) {
      setContent(data?.case?.transcript || '');
      const a = data?.case?.ai?.analysis;
      if (a) {
        setSolutionSummary(String(a.solutionSummary || ''));
        setStepsToFiling(Array.isArray(a.stepsToFiling) ? a.stepsToFiling : []);
        setRequiredDocuments(Array.isArray(a.requiredDocuments) ? a.requiredDocuments : []);
      }
    }
  }

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    if (!token) {
      router.replace('/start/login');
      return;
    }
    (async () => {
      try {
        const id = await ensureCase(token);
        setCaseId(id);
        await loadCase(id, token);
      } catch (e) {
        setStatus('Error preparing case');
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  async function save() {
    if (!caseId) return;
    setStatus('Saving...');
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/transcript`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) });
    if (res.ok) setStatus('Saved ✔'); else setStatus('Save failed');
  }

  async function analyze() {
    if (!caseId) return;
    setAiStatus('Analyzing case with Gemini...');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/analyze`, { method: 'POST', timeoutMs: 60000 });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      const a = j?.analysis || {};
      setSolutionSummary(String(a.solutionSummary || ''));
      setStepsToFiling(Array.isArray(a.stepsToFiling) ? a.stepsToFiling : []);
      setRequiredDocuments(Array.isArray(a.requiredDocuments) ? a.requiredDocuments : []);
      setAiStatus('Analysis ready ✔');
    } catch (e: any) {
      setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
    }
  }

  if (loading) return <main className="text-slate-300">Loading...</main>;

  return (
    <main className="space-y-6 max-w-2xl">
      <h1 className="text-3xl font-bold">Transcript</h1>
      <p className="text-slate-400">Summarize your intake conversation in your own words. You can paste or edit below.</p>
      <textarea value={content} onChange={e=>setContent(e.target.value)} rows={12} className="w-full rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 outline-none focus:ring-brand-500" />
      <div className="flex gap-3">
        <button onClick={save} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Save</button>
        <button onClick={analyze} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Analyze Case</button>
        <a href="/start/details" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Next: Details →</a>
        <a href="/start/draft" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Next: Case Draft →</a>
      </div>
      {(status || aiStatus) && <div className="text-sm text-slate-300">{[status, aiStatus].filter(Boolean).join(' • ')}</div>}

      {(solutionSummary || stepsToFiling.length || requiredDocuments.length) && (
        <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Prescribed Solution</h2>
            <p className="text-slate-300 whitespace-pre-wrap mt-1">{solutionSummary || '—'}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h3 className="font-semibold">Steps to Filing</h3>
              <ul className="mt-2 list-decimal list-inside text-sm text-slate-300 space-y-1">
                {stepsToFiling.map((s, i) => <li key={i}>{s}</li>)}
                {!stepsToFiling.length && <li className="list-none text-slate-400">No steps yet.</li>}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold">Required Documents</h3>
              <ul className="mt-2 list-disc list-inside text-sm text-slate-300 space-y-1">
                {requiredDocuments.map((s, i) => <li key={i}>{s}</li>)}
                {!requiredDocuments.length && <li className="list-none text-slate-400">No documents listed yet.</li>}
              </ul>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
