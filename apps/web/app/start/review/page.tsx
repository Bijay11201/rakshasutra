"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../../lib/api';

export default function ReviewPage() {
  const router = useRouter();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [improving, setImproving] = useState(false);
  const [overrideMissing, setOverrideMissing] = useState(false);
  const tokenRef = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;

  async function load() {
    const token = tokenRef;
    const id = localStorage.getItem('caseId');
    if (!token) return router.replace('/start/login');
    if (!id) return router.replace('/start/transcript');
    setCaseId(id);
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error || 'load_failed');
    setData(j);
  }

  async function computeStrict() {
    if (!caseId) return;
    setImproving(true);
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/improvements`, { method: 'POST', timeoutMs: 60000 });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      await load();
    } catch (e: any) {
      setError(e?.name === 'AbortError' ? 'Strict steps request timed out' : 'Strict steps generation failed');
    } finally {
      setImproving(false);
    }
  }

  useEffect(() => {
    (async () => {
      try {
        await load();
      } catch (e: any) {
        setError(e?.message || 'Failed to load');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit() {
    if (!caseId) return;
    setSubmitting(true);
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/submit`, { method: 'POST' });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'submit_failed');
      const sid = j?.submissionId;
      router.push(`/start/confirm?sid=${encodeURIComponent(sid || '')}`);
    } catch (e) {
      setError('Submit failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function analyze() {
    if (!caseId) return;
    setAnalyzing(true);
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/analyze`, { method: 'POST', timeoutMs: 60000 });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      await load();
    } catch (e: any) {
      setError(e?.name === 'AbortError' ? 'Analysis timed out' : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  }

  if (loading) return <main className="text-slate-300">Loading...</main>;

  const transcript = data?.case?.transcript || '';
  const draft = data?.case?.draft || '';
  const evidences = (data?.evidences || []) as Array<any>;
  const analysis = data?.case?.ai?.analysis || null;
  const strictSteps: string[] = Array.isArray(data?.case?.ai?.strictActionSteps) ? data.case.ai.strictActionSteps : [];
  const requiredDocs: string[] = analysis?.requiredDocuments || [];
  const providedTypes = new Set<string>((evidences || []).map((e: any) => (e.docType || '').toLowerCase()).filter(Boolean));
  const missingDocs = requiredDocs.filter((rd: string) => !providedTypes.has(String(rd).toLowerCase()));
  const details: Record<string, any> = data?.case?.details || {};
  const documents: Array<{ type: string; title: string; content: string }> = Array.isArray(data?.case?.documents) ? data.case.documents : [];

  return (
    <main className="space-y-6">
      <h1 className="text-3xl font-bold">Review & Submit</h1>
      {error && <div className="text-red-300">{error}</div>}

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Case Analysis</h2>
          {!analysis && <button disabled={analyzing} onClick={analyze} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 disabled:opacity-50">{analyzing ? 'Analyzing…' : 'Run Analysis'}</button>}
        </div>
        {analysis ? (
          <div className="mt-2 space-y-3">
            <div>
              <div className="text-slate-400 text-sm">Prescribed Solution</div>
              <div className="text-slate-200 whitespace-pre-wrap">{analysis.solutionSummary || '—'}</div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="font-semibold">Steps to Filing</div>
                <ul className="mt-1 list-decimal list-inside text-sm text-slate-300 space-y-1">
                  {(analysis.stepsToFiling || []).map((s: string, i: number) => <li key={i}>{s}</li>)}
                  {!analysis.stepsToFiling?.length && <li className="list-none text-slate-400">No steps listed.</li>}
                </ul>
              </div>
              <div>
                <div className="font-semibold">Required Documents</div>
                <ul className="mt-1 list-disc list-inside text-sm text-slate-300 space-y-1">
                  {requiredDocs.map((rd, i) => {
                    const ok = !missingDocs.includes(rd);
                    return (
                      <li key={i} className={ok ? 'text-emerald-300' : ''}>
                        {rd} {ok ? '✔' : ''}
                      </li>
                    );
                  })}
                  {!requiredDocs.length && <li className="list-none text-slate-400">No documents listed.</li>}
                </ul>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-2 text-slate-400">No analysis yet. Run Analysis to compute steps and required documents.</div>
        )}
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Strict Action Steps</h2>
          <button disabled={improving} onClick={computeStrict} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 disabled:opacity-50">{improving ? 'Computing…' : 'Compute'}</button>
        </div>
        <ul className="mt-2 list-decimal list-inside text-sm text-slate-300 space-y-1">
          {strictSteps.map((s, i) => <li key={i}>{s}</li>)}
          {!strictSteps.length && <li className="list-none text-slate-400">No strict steps yet. Click Compute to generate from Assistant context.</li>}
        </ul>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold mb-2">Transcript</h2>
        <p className="text-slate-300 whitespace-pre-wrap">{transcript || '—'}</p>
        <a className="mt-2 inline-block text-brand-300 hover:text-brand-200" href="/start/transcript">Edit transcript →</a>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold mb-2">Case Draft</h2>
        <p className="text-slate-300 whitespace-pre-wrap max-h-64 overflow-y-auto">{draft || '—'}</p>
        <a className="mt-2 inline-block text-brand-300 hover:text-brand-200" href="/start/draft">Edit draft →</a>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold mb-2">Case Details</h2>
        {Object.keys(details).length ? (
          <ul className="text-sm text-slate-300 grid grid-cols-1 md:grid-cols-2 gap-2">
            {Object.entries(details).map(([k, v]) => (
              <li key={k} className="rounded-md bg-slate-800/60 ring-1 ring-white/10 px-3 py-2">
                <div className="text-slate-400 text-xs">{k}</div>
                <div className="break-all">{String(v)}</div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-slate-400">No details captured. <a className="text-brand-300 hover:text-brand-200" href="/start/details">Add details →</a></div>
        )}
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold mb-2">Generated Documents</h2>
        <ul className="space-y-3">
          {documents.map((d, i) => (
            <li key={i} className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-300 text-sm">{d.type}</div>
              <div className="font-semibold">{d.title}</div>
              <pre className="mt-2 whitespace-pre-wrap text-sm text-slate-200 max-h-64 overflow-y-auto">{d.content}</pre>
            </li>
          ))}
          {!documents.length && <li className="text-slate-400 text-sm">No generated documents. <a className="text-brand-300 hover:text-brand-200" href="/start/draft">Generate documents →</a></li>}
        </ul>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold mb-2">Evidence</h2>
        <ul className="space-y-2 text-sm">
          {evidences.map((it) => (
            <li key={it.id} className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="font-medium break-all">{it.key}</div>
              <div className="text-slate-400">SHA-256: <span className="font-mono text-xs break-all">{it.sha256}</span></div>
            </li>
          ))}
          {!evidences.length && <li className="text-slate-400">No evidence attached.</li>}
        </ul>
        <a className="mt-2 inline-block text-brand-300 hover:text-brand-200" href="/start/evidence">Manage evidence →</a>
      </section>

      <div className="space-y-2">
        {analysis && missingDocs.length > 0 && (
          <div className="text-sm text-yellow-300">Missing required documents: {missingDocs.join(', ') || '—'}</div>
        )}
        {analysis && missingDocs.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-slate-300">
            <input type="checkbox" checked={overrideMissing} onChange={(e)=>setOverrideMissing(e.target.checked)} />
            I understand some required documents are missing and want to proceed.
          </label>
        )}
        <div className="flex gap-3">
          <button
            disabled={submitting || (analysis && missingDocs.length > 0 && !overrideMissing)}
            onClick={submit}
            className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400 disabled:opacity-50"
          >
            {submitting ? 'Submitting…' : 'Submit for Filing'}
          </button>
        </div>
      </div>
    </main>
  );
}
