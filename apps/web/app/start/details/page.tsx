"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../../lib/api';

type Question = { key: string; label: string; type: 'text' | 'date' | 'number' | 'boolean'; required?: boolean };

export default function DetailsPage() {
  const router = useRouter();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [details, setDetails] = useState<Record<string, any>>({});
  const [aiStatus, setAiStatus] = useState('');
  const [strictSteps, setStrictSteps] = useState<string[]>([]);

  // Ensure we have a valid case on the backend. If the stored id is stale (server restarted),
  // create a new case and persist it.
  async function ensureCase(_token: string): Promise<string> {
    const existing = localStorage.getItem('caseId');
    if (existing) {
      try {
        const r = await fetchWithAuth(`http://localhost:3001/api/cases/${existing}`);
        if (r.ok) return existing;
        if (r.status !== 404) return existing; // for 401/403 callers handle upstream
      } catch {}
    }
    const res = await fetchWithAuth('http://localhost:3001/api/cases', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data?.case?.id) {
      localStorage.setItem('caseId', data.case.id);
      return data.case.id as string;
    }
    throw new Error('create_case_failed');
  }

  async function loadQuestions(id: string, token: string) {
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}/questions`, { method: 'POST' });
    if (res.status === 401) {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('user');
      router.replace('/start/login');
      return;
    }
    if (res.status === 403) { router.replace('/kyc'); return; }
    if (res.status === 404) {
      // Stale case id; create a new case and retry once
      try {
        const freshId = await ensureCase(token);
        if (freshId) return await loadQuestions(freshId, token);
      } catch {}
      return;
    }
    const j = await res.json();
    if (!res.ok) throw new Error(j?.error || 'questions_failed');
    const qs = Array.isArray(j?.questions) ? j.questions : [];
    setQuestions(qs);
  }

  async function loadCase(id: string) {
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
    const j = await res.json();
    if (res.status === 403) {
      router.replace('/kyc');
      return;
    }
    if (res.status === 404) {
      // case missing on backend; recreate and retry once
      try {
        const fresh = await ensureCase(localStorage.getItem('accessToken') || '');
        if (fresh) return await loadCase(fresh);
      } catch {}
      return;
    }
    if (res.ok) {
      const det = j?.case?.details || {};
      setDetails(det);
      // If no details yet, try extracting a structured summary from transcript
      if (Object.keys(det || {}).length === 0) {
        try {
          const sRes = await fetchWithAuth(`http://localhost:3001/api/cases/${id}/summary`, { method: 'POST', timeoutMs: 60000 });
          if (sRes.status === 404) {
            const freshId = await ensureCase(localStorage.getItem('accessToken') || '');
            if (freshId) {
              const r3 = await fetchWithAuth(`http://localhost:3001/api/cases/${freshId}/summary`, { method: 'POST', timeoutMs: 60000 });
              if (r3.ok) {
                const r4 = await fetchWithAuth(`http://localhost:3001/api/cases/${freshId}`);
                if (r4.ok) {
                  const j4 = await r4.json();
                  setDetails(j4?.case?.details || {});
                }
              }
            }
          } else if (sRes.ok) {
            // Backend merges summary into case.details; re-fetch case details quickly
            const r2 = await fetchWithAuth(`http://localhost:3001/api/cases/${id}`);
            if (r2.ok) {
              const j2 = await r2.json();
              setDetails(j2?.case?.details || {});
            }
          }
        } catch {}
      }
      const steps = Array.isArray(j?.case?.ai?.strictActionSteps) ? j.case.ai.strictActionSteps : [];
      setStrictSteps(steps);
      // Auto-compute strict steps if missing
      if (!steps.length) {
        try {
          setAiStatus('Computing strict steps...');
          const res2 = await fetchWithAuth(`http://localhost:3001/api/cases/${id}/improvements`, { method: 'POST', timeoutMs: 60000 });
          const j2 = await res2.json();
          if (res2.status === 401) {
            localStorage.removeItem('accessToken');
            localStorage.removeItem('user');
            router.replace('/start/login');
            return;
          }
          if (res2.status === 404) {
            // stale case id during auto-compute; recreate and retry once
            try {
              const freshId = await ensureCase(localStorage.getItem('accessToken') || '');
              setCaseId(freshId);
              const r3 = await fetchWithAuth(`http://localhost:3001/api/cases/${freshId}/improvements`, { method: 'POST', timeoutMs: 60000 });
              const j3 = await r3.json();
              if (r3.ok) {
                const s3 = Array.isArray(j3?.strictActionSteps) ? j3.strictActionSteps : [];
                setStrictSteps(s3);
                setAiStatus('Strict steps ready ✔');
              } else {
                setAiStatus(j3?.error || 'AI unavailable');
              }
            } catch (e: any) {
              setAiStatus(e?.message || 'AI unavailable');
            }
            return;
          }
          if (res2.status === 403) {
            setAiStatus('KYC required — complete Aadhaar verification to compute steps.');
          } else if (res2.ok) {
            const steps2 = Array.isArray(j2?.strictActionSteps) ? j2.strictActionSteps : [];
            setStrictSteps(steps2);
            setAiStatus('Strict steps ready ✔');
          } else {
            setAiStatus(j2?.error || 'AI unavailable');
          }
        } catch (e: any) {
          setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
        }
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
      // Guard by KYC
      try {
        const k = await fetchWithAuth('http://localhost:3001/api/kyc/status');
        if (k.status === 403) { router.replace('/kyc'); return; }
        const kj = await k.json();
        if (!k.ok || kj?.kycVerified !== true) { router.replace('/kyc'); return; }
      } catch {}

      // Ensure a valid case id exists (server may have restarted)
      let id: string | null = null;
      try {
        id = await ensureCase(token);
      } catch {
        // If creation failed, send user to transcript to create via intake
        router.replace('/start/transcript');
        return;
      }
      setCaseId(id);
      try {
        await Promise.all([
          loadCase(id),
          loadQuestions(id, token)
        ]);
      } catch {
        setStatus('Failed to prepare questions');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  function updateField(q: Question, val: any) {
    setDetails((d) => ({ ...d, [q.key]: val }));
  }

  async function save() {
    if (!caseId) return;
    const token = localStorage.getItem('accessToken')!;
    setStatus('Saving...');
    const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(details) });
    if (res.ok) setStatus('Saved ✔'); else setStatus('Save failed');
  }

  async function computeStrictSteps() {
    if (!caseId) return;
    setAiStatus('Computing strict steps...');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/improvements`, { method: 'POST', timeoutMs: 60000 });
      const j = await res.json();
      if (res.status === 401) { localStorage.removeItem('accessToken'); localStorage.removeItem('user'); router.replace('/start/login'); return; }
      if (res.status === 403) { setAiStatus('KYC required — complete Aadhaar verification to compute steps.'); return; }
      if (res.status === 404) {
        try {
          const freshId = await ensureCase(localStorage.getItem('accessToken') || '');
          setCaseId(freshId);
          const r2 = await fetchWithAuth(`http://localhost:3001/api/cases/${freshId}/improvements`, { method: 'POST', timeoutMs: 60000 });
          const j2 = await r2.json();
          if (!r2.ok) throw new Error(j2?.error || 'ai_failed');
          const steps2 = Array.isArray(j2?.strictActionSteps) ? j2.strictActionSteps : [];
          setStrictSteps(steps2);
          setAiStatus('Strict steps ready ✔');
          return;
        } catch (e: any) {
          setAiStatus(`AI error: ${e?.message || 'unavailable'}`);
          return;
        }
      }
      if (!res.ok) throw new Error(j?.error || 'ai_failed');
      const steps = Array.isArray(j?.strictActionSteps) ? j.strictActionSteps : [];
      setStrictSteps(steps);
      setAiStatus('Strict steps ready ✔');
    } catch (e: any) {
      setAiStatus(`AI error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || 'unavailable')}`);
    }
  }

  async function extractSummary() {
    if (!caseId) return;
    setStatus('Extracting structured summary…');
    try {
      const res = await fetchWithAuth(`http://localhost:3001/api/cases/${caseId}/summary`, { method: 'POST', timeoutMs: 60000 });
      if (res.status === 401) { localStorage.removeItem('accessToken'); localStorage.removeItem('user'); router.replace('/start/login'); return; }
      if (res.status === 403) { router.replace('/kyc'); return; }
      if (res.status === 404) {
        try {
          const freshId = await ensureCase(localStorage.getItem('accessToken') || '');
          setCaseId(freshId);
          const r2 = await fetchWithAuth(`http://localhost:3001/api/cases/${freshId}/summary`, { method: 'POST', timeoutMs: 60000 });
          if (!r2.ok) throw new Error((await r2.json())?.error || 'summary_failed');
          await Promise.all([
            loadCase(freshId),
            loadQuestions(freshId, localStorage.getItem('accessToken') || '')
          ]);
          setStatus('Summary extracted ✔');
          return;
        } catch (e: any) {
          setStatus(e?.name === 'AbortError' ? 'Summary timed out' : (e?.message || 'Summary failed'));
          return;
        }
      }
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'summary_failed');
      // The backend merges summary into case.details; reload details/questions
      await Promise.all([
        loadCase(caseId),
        loadQuestions(caseId, localStorage.getItem('accessToken') || '')
      ]);
      setStatus('Summary extracted ✔');
    } catch (e: any) {
      setStatus(e?.name === 'AbortError' ? 'Summary timed out' : (e?.message || 'Summary failed'));
    }
  }

  if (loading) return <main className="text-slate-300">Loading...</main>;

  async function refreshFromAssistant() {
    if (!caseId) return;
    setStatus('Refreshing from Assistant…');
    try {
      await Promise.all([
        loadCase(caseId),
        loadQuestions(caseId, localStorage.getItem('accessToken') || '')
      ]);
      setStatus('Refreshed ✔');
    } catch (e: any) {
      setStatus(e?.message || 'Refresh failed');
    }
  }

  return (
    <main className="space-y-6 max-w-2xl">
      <h1 className="text-3xl font-bold">Case Details</h1>
      <p className="text-slate-400">Answer these questions to complete your filing details.</p>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold">Existing Details (from Assistant)</h3>
          <button onClick={extractSummary} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Extract Summary</button>
        </div>
        {Object.keys(details || {}).length ? (
          <ul className="mt-2 text-sm text-slate-300 grid grid-cols-1 md:grid-cols-2 gap-2">
            {Object.entries(details).map(([k, v]) => (
              <li key={k} className="rounded-md bg-slate-800/60 ring-1 ring-white/10 px-3 py-2">
                <div className="text-slate-400 text-xs">{k}</div>
                <div className="break-all">
                  {Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-2 text-slate-400 text-sm">No details detected yet. Ask the Assistant about your incident in Intake, then click Refresh from Assistant below.</div>
        )}
      </section>

      <div className="space-y-4 rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm text-slate-400">Questions are auto-generated from your Assistant chat.</div>
          <button onClick={refreshFromAssistant} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Refresh from Assistant</button>
        </div>
        {questions.length === 0 && (
          <div className="text-slate-400 text-sm">No questions generated. You can continue, or return to Transcript and run Analyze first.</div>
        )}

        {questions.map((q) => (
          <div key={q.key} className="space-y-1">
            <label className="block text-sm text-slate-300">
              {q.label} {q.required ? <span className="text-yellow-300">*</span> : null}
            </label>
            {q.type === 'boolean' ? (
              <select value={String(details[q.key] ?? '')} onChange={(e)=>updateField(q, e.target.value === 'true')} className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10">
                <option value="">Select…</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : (
              <input
                type={q.type === 'date' ? 'date' : q.type === 'number' ? 'number' : 'text'}
                value={details[q.key] ?? ''}
                onChange={(e)=>updateField(q, e.target.value)}
                className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
              />
            )}
          </div>
        ))}

        <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">Strict Action Steps</h3>
            <button onClick={computeStrictSteps} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Compute</button>
          </div>
          {aiStatus && <div className="text-xs text-slate-400 mt-1">{aiStatus}</div>}
          <ul className="mt-2 list-decimal list-inside text-sm text-slate-300 space-y-1">
            {strictSteps.map((s, i) => <li key={i}>{s}</li>)}
            {!strictSteps.length && <li className="list-none text-slate-400">No steps yet. Click Compute to generate from Assistant context.</li>}
          </ul>
        </section>
      </div>

      <div className="flex gap-3">
        <button onClick={save} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400">Save</button>
        <a href="/start/draft" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Next: Generate Documents →</a>
      </div>
      {status && <div className="text-sm text-slate-300">{status}</div>}
    </main>
  );
}
