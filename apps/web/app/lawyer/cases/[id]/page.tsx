"use client";

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { fetchWithAuth } from '../../../../lib/api';

export default function LawyerCaseDetailPage() {
  const params = useParams();
  const caseId = Array.isArray(params?.id) ? params?.id[0] : (params?.id as string);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<any>(null);

  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState('');
  const [researchBusy, setResearchBusy] = useState(false);

  const [docType, setDocType] = useState('');
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth(`http://localhost:3001/api/lawyer/cases/${encodeURIComponent(caseId)}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'load_failed');
      setData(j);
      // default docType from first available document
      const docs = Array.isArray(j?.case?.documents) ? j.case.documents : [];
      if (!docType && docs.length) setDocType(docs[0].type || docs[0].title || 'Document');
    } catch (e: any) {
      setError(e?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (caseId) load(); /* eslint-disable-next-line */ }, [caseId]);

  async function runResearch() {
    if (!query.trim()) return;
    setResearchBusy(true);
    setAnswer('');
    try {
      const res = await fetchWithAuth('http://localhost:3001/api/lawyer/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId, query }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'llm_failed');
      setAnswer(j?.answer || '');
    } catch (e: any) {
      setAnswer(`Error: ${e?.message || 'unavailable'}`);
    } finally {
      setResearchBusy(false);
    }
  }

  async function generatePdf() {
    setPdfBusy(true);
    setPdfUrl('');
    try {
      const res = await fetchWithAuth('http://localhost:3001/api/lawyer/generate-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseId, docType }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'pdf_failed');
      setPdfUrl(j?.url || '');
    } catch (e: any) {
      setPdfUrl('');
    } finally {
      setPdfBusy(false);
    }
  }

  if (loading) return <main className="text-slate-300">Loading…</main>;
  if (error) return <main className="text-red-300">{error}</main>;

  const c = data?.case || {};
  const evs = Array.isArray(data?.evidences) ? data.evidences : [];
  const docs = Array.isArray(c?.documents) ? c.documents : [];
  const analysis = c?.ai?.analysis || null;

  return (
    <main className="space-y-6 max-w-5xl">
      <h1 className="text-3xl font-bold">Case {c.id}</h1>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <h2 className="text-xl font-semibold">Case Details / Review</h2>
          <div className="mt-2 text-sm text-slate-300 space-y-2">
            {c?.client && (
              <div className="rounded-md bg-slate-800/60 ring-1 ring-white/10 p-3">
                <div className="text-slate-400 text-xs">Client</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div><span className="text-slate-400">Name: </span>{c.client.name || '—'}</div>
                  <div><span className="text-slate-400">Phone: </span>{c.client.phone || '—'}</div>
                  <div><span className="text-slate-400">Email: </span>{c.client.email || '—'}</div>
                  <div><span className="text-slate-400">Aadhaar last 4: </span>{c.client.aadhaarLast4 || '—'}</div>
                </div>
              </div>
            )}
            <div>
              <div className="text-slate-400 text-xs">Status</div>
              <div>{c.status || '—'}</div>
            </div>
            <div>
              <div className="text-slate-400 text-xs">Transcript</div>
              <div className="whitespace-pre-wrap max-h-40 overflow-y-auto">{c.transcript || '—'}</div>
            </div>
            <div>
              <div className="text-slate-400 text-xs">Details</div>
              {Object.keys(c.details || {}).length ? (
                <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {Object.entries(c.details || {}).map(([k, v]) => (
                    <li key={k} className="rounded-md bg-slate-800/60 ring-1 ring-white/10 px-3 py-2">
                      <div className="text-slate-400 text-xs">{k}</div>
                      <div className="break-all">{String(v)}</div>
                    </li>
                  ))}
                </ul>
              ) : <div>—</div>}
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
          <h2 className="text-xl font-semibold">LLM Research Query</h2>
          <div className="mt-2 flex gap-2">
            <input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Ask case-law, sections, or strategy" className="flex-1 rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
            <button onClick={runResearch} disabled={researchBusy} className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-50">{researchBusy ? 'Asking…' : 'Ask'}</button>
          </div>
          {answer && (
            <pre className="mt-2 whitespace-pre-wrap text-sm text-slate-200 max-h-64 overflow-y-auto">{answer}</pre>
          )}
        </div>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold">Generate Filing / PDF</h2>
        <div className="mt-2 flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-sm text-slate-400">Document Type</label>
            <select value={docType} onChange={(e)=>setDocType(e.target.value)} className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10">
              {[...new Set([...(docs.map((d:any)=>d.type).filter(Boolean)), 'Complaint', 'FIR Draft', 'Affidavit'])].map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <button onClick={generatePdf} disabled={pdfBusy} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50">{pdfBusy ? 'Generating…' : 'Generate PDF'}</button>
          {pdfUrl && <a href={pdfUrl} target="_blank" className="px-3 py-2 rounded-md ring-1 ring-white/10 bg-slate-800 hover:bg-slate-700">Open PDF</a>}
        </div>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold">Required Documents & Evidence</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
          <div>
            <div className="font-semibold">Required Documents</div>
            <ul className="mt-1 list-disc list-inside text-sm text-slate-300 space-y-1">
              {(analysis?.requiredDocuments || []).map((rd: string, i: number) => (
                <li key={i}>{rd}</li>
              ))}
              {!analysis?.requiredDocuments?.length && <li className="list-none text-slate-400">No required documents in analysis.</li>}
            </ul>
          </div>
          <div>
            <div className="font-semibold">Evidence</div>
            <ul className="mt-1 space-y-2 text-sm">
              {evs.map((it: any) => (
                <li key={it.id} className="rounded-lg bg-slate-800/60 p-3 ring-1 ring-white/10">
                  <div className="font-medium break-all">{it.key}</div>
                  <div className="text-slate-400">SHA-256: <span className="font-mono text-xs break-all">{it.sha256}</span></div>
                  {it.docType && <div className="text-slate-400">Type: {it.docType}</div>}
                </li>
              ))}
              {!evs.length && <li className="text-slate-400">No evidence attached.</li>}
            </ul>
          </div>
        </div>
      </section>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4">
        <h2 className="text-xl font-semibold">Generated Documents</h2>
        <ul className="mt-2 space-y-3">
          {docs.map((d: any, i: number) => (
            <li key={i} className="rounded-lg bg-slate-800/60 ring-1 ring-white/10 p-3">
              <div className="text-slate-300 text-sm">{d.type}</div>
              <div className="font-semibold">{d.title}</div>
              <pre className="mt-2 whitespace-pre-wrap text-sm text-slate-200 max-h-64 overflow-y-auto">{d.content}</pre>
            </li>
          ))}
          {!docs.length && <li className="text-slate-400 text-sm">No generated documents.</li>}
        </ul>
      </section>
    </main>
  );
}
