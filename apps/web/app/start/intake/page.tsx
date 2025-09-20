"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { fetchWithAuth } from "../../../lib/api";

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(hash);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// --- Minimal Markdown rendering for assistant replies (safe) ---
function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function mdToHtml(md: string) {
  let html = escapeHtml(md);
  // Code fences ```lang\ncode```
  html = html.replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, (_m, p1) => {
    return `<pre class="md-code"><code>${p1.replace(/\n/g, '\n')}</code></pre>`;
  });
  // Inline code `code`
  html = html.replace(/`([^`]+)`/g, '<code class="md-inline">$1</code>');
  // Bold **text**
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic *text*
  html = html.replace(/(^|\s)\*([^*]+)\*(?=\s|$)/g, '$1<em>$2</em>');
  // Linkify
  html = html.replace(/(https?:\/\/[^\s)]+)(?![^<]*>)/g, '<a href="$1" target="_blank" rel="noreferrer" class="md-link">$1</a>');
  // Newlines -> <br/>
  html = html.replace(/\n/g, '<br/>' );
  return html;
}
function renderAssistant(text: string) {
  const html = mdToHtml(text || '');
  return <div className="assistant-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

export default function IntakePage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string>("");
  const [chatInput, setChatInput] = useState("");
  const [chatLog, setChatLog] = useState<{ role: "user" | "assistant"; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; action: string; timestamp: string; meta?: any }>>([]);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const [transcriptLive, setTranscriptLive] = useState("");
  const recognitionRef = useRef<any>(null);
  const [asrSupported, setAsrSupported] = useState(false);
  const voiceChatRecRef = useRef<any>(null);
  const [isVoiceChat, setIsVoiceChat] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState("");
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [kycVerified, setKycVerified] = useState<boolean | null>(null);
  const [chatCountry, setChatCountry] = useState<string>('India');

  // Lawyer can use citizen/victim intake; detectable and toggleable
  const searchParams = useSearchParams();
  const lawyerParam = searchParams?.get('mode') === 'lawyer';
  const [isLawyerUser, setIsLawyerUser] = useState(false);
  const [lawyerModeEnabled, setLawyerModeEnabled] = useState<boolean>(!!lawyerParam);
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientAadhaarLast4, setClientAadhaarLast4] = useState("");
  const [clientStatus, setClientStatus] = useState("");

  const startCamera = useCallback(async (): Promise<boolean> => {
    setStreamError(null);
    try {
      // If an old stream exists, stop it first
      const v0 = videoRef.current as any;
      const oldStream: MediaStream | undefined = v0?.srcObject;
      oldStream?.getTracks().forEach((t) => t.stop());
      if (videoRef.current) (videoRef.current as any).srcObject = null;

      // Prefer environment camera but allow multiple fallbacks
      const tries: MediaStreamConstraints[] = [
        { video: { facingMode: { ideal: 'environment' } }, audio: true },
        { video: { facingMode: { ideal: 'environment' } }, audio: false },
        { video: { facingMode: { ideal: 'user' } }, audio: true },
        { video: { facingMode: { ideal: 'user' } }, audio: false },
        { video: true, audio: true },
        { video: true, audio: false },
      ];
      let stream: MediaStream | null = null;
      let lastErr: any = null;
      for (const c of tries) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(c);
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!stream) throw lastErr || new Error('Could not get user media');

      if (videoRef.current && stream) {
        const el = videoRef.current as HTMLVideoElement;
        el.muted = true; // ensure autoplay works
        (el as any).playsInline = true;
        (el as any).srcObject = stream as any;
        await new Promise<void>((resolve) => {
          if (el.readyState >= 1) resolve();
          else el.onloadedmetadata = () => resolve();
        });
        try { await el.play(); } catch {}
        // Ensure first frame paints
        await new Promise<void>((r) => requestAnimationFrame(() => r()))
        await new Promise<void>((r) => requestAnimationFrame(() => r()))
      }
      // Mark camera on and watch for track end (only flip off when ALL tracks end)
      const onTrackEnded = () => {
        if (!stream) { setIsCameraOn(false); return; }
        const anyLive = stream.getTracks().some(t => t.readyState === 'live');
        if (!anyLive) setIsCameraOn(false);
      };
      if (stream) {
        stream.getTracks().forEach((t) => t.addEventListener('ended', onTrackEnded));
      }
      setIsCameraOn(true);
      return true;
    } catch (e: any) {
      setStreamError(e?.message || "Unable to start camera");
      return false;
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    try {
      const v = videoRef.current as any;
      const stream: MediaStream | undefined = v?.srcObject;
      stream?.getTracks().forEach((t) => t.stop());
      if (videoRef.current) {
        try { (videoRef.current as HTMLVideoElement).pause(); } catch {}
        (videoRef.current as any).srcObject = null;
      }
    } catch {}
    setIsCameraOn(false);
  }, []);

  useEffect(() => {
    // Detect Web Speech API support
    try {
      const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      setAsrSupported(!!SR);
    } catch {
      setAsrSupported(false);
    }
    // Ensure case exists when authenticated
    async function ensureCase() {
      try {
        const token = localStorage.getItem('accessToken');
        const existing = localStorage.getItem('caseId');
        if (existing) {
          setCaseId(existing);
          return;
        }
        if (!token) return; // not logged in; allow capture without case
        // In lawyer mode, do NOT auto-create; let Save Client create with client payload
        if (lawyerModeEnabled) return;
        const res = await fetchWithAuth('http://localhost:3001/api/cases', { method: 'POST' });
        if (res.ok) {
          const data = await res.json();
          const id = data?.case?.id;
          if (id) {
            localStorage.setItem('caseId', id);
            setCaseId(id);
          }
        }
      } catch {}
    }
    ensureCase();
    // Load KYC status
    (async () => {
      try {
        const token = localStorage.getItem('accessToken');
        if (!token) return;
        const res = await fetchWithAuth('http://localhost:3001/api/kyc/status');
        const j = await res.json();
        if (res.ok) setKycVerified(!!j?.kycVerified);
      } catch {}
    })();
    // Load current user roles for lawyer detection
    (async () => {
      try {
        const token = localStorage.getItem('accessToken');
        if (!token) return;
        const res = await fetchWithAuth('http://localhost:3001/api/auth/me');
        const j = await res.json();
        if (res.ok) {
          const roles: string[] = Array.isArray(j?.user?.roles) ? j.user.roles : [];
          const isLaw = roles.includes('advocate');
          setIsLawyerUser(isLaw);
          // If explicitly linked with mode=lawyer, enable only for advocates
          if (isLaw && lawyerParam) setLawyerModeEnabled(true);
          if (!isLaw) setLawyerModeEnabled(false);
          const ctz = j?.user?.citizenship;
          if (ctz) setChatCountry(ctz);
        }
      } catch {}
    })();
    return () => {
      stopCameraStream();
    };
  }, [startCamera, stopCameraStream, lawyerModeEnabled, lawyerParam]);

  const capturePhoto = useCallback(async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const v = videoRef.current;
    const c = canvasRef.current;
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return;
    await handleUpload(blob, "image/jpeg");
  }, []);

  const handleFile = useCallback(async (file: File) => {
    await handleUpload(file, file.type);
  }, []);

  const handleUpload = useCallback(async (blob: Blob, mime: string) => {
    setBusy(true);
    setUploadStatus("Hashing...");
    try {
      const buffer = await blob.arrayBuffer();
      const digest = await sha256Hex(buffer);
      setHash(digest);
      setUploadStatus("Requesting presigned POST...");
      const res = await fetchWithAuth("http://localhost:3001/api/presign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sha256: digest, mime, size: blob.size }) });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`Presign failed: ${t}`);
      }
      const data = await res.json();
      // If this is a real presign to S3, perform the multipart/form-data POST
      if (data?.url && data?.fields && data?.url.includes('amazonaws.com')) {
        setUploadStatus("Uploading to S3...");
        const form = new FormData();
        Object.entries<string>(data.fields).forEach(([k, v]) => form.append(k, v));
        form.append('file', new Blob([buffer], { type: mime }), `evidence-${Date.now()}`);
        const up = await fetch(data.url, { method: 'POST', body: form });
        if (up.status === 204 || up.status === 201) {
          setUploadStatus("Upload complete ✔  Registering evidence...");
          const reg = await fetchWithAuth('http://localhost:3001/api/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, key: data.fields.key || data.fields['key'], mime, size: blob.size, caseId }) });
          const regData = await reg.json();
          if (!reg.ok) throw new Error(regData?.error || 'evidence_register_failed');
          setEvidenceId(regData.evidence.id);
          setEvents(regData.events || []);
          setUploadStatus("Evidence registered ✔");
        } else {
          const text = await up.text();
          throw new Error(`S3 upload failed: ${up.status} ${text}`);
        }
      } else {
        // Stub: just show ready status
        setUploadStatus("Presigned fields received (stub). Registering evidence...");
        const reg = await fetchWithAuth('http://localhost:3001/api/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: digest, key: data.key || 'uploads/stub', mime, size: blob.size, caseId }) });
        const regData = await reg.json();
        if (!reg.ok) throw new Error(regData?.error || 'evidence_register_failed');
        setEvidenceId(regData.evidence.id);
        setEvents(regData.events || []);
        setUploadStatus("Evidence registered (stub) ✔");
      }
    } catch (e: any) {
      setUploadStatus(`Error: ${e?.message || "upload failed"}`);
    } finally {
      setBusy(false);
    }
  }, []);

  // Ensure a case exists and return its id (for Assistant chat linkage)
  const ensureCaseId = useCallback(async (): Promise<string | null> => {
    try {
      const existing = localStorage.getItem('caseId');
      if (existing) return existing;
      const token = localStorage.getItem('accessToken');
      if (!token) return null; // unauthenticated chat is allowed but won't link case
      // In lawyer mode, do NOT auto-create; let Save Client create with payload
      if (lawyerModeEnabled) return null;
      const res = await fetchWithAuth('http://localhost:3001/api/cases', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data?.case?.id) {
        localStorage.setItem('caseId', data.case.id);
        setCaseId(data.case.id);
        return data.case.id as string;
      }
      return null;
    } catch {
      return null;
    }
  }, [lawyerModeEnabled]);

  const sendChat = useCallback(async () => {
    const content = chatInput.trim();
    if (!content) return;
    setChatLog((l) => [...l, { role: "user", text: content }]);
    setChatInput("");
    try {
      // Ensure we have a caseId so Assistant updates that case's transcript/details/questions
      let linkedId = caseId || localStorage.getItem('caseId') || null;
      if (!linkedId) {
        linkedId = await ensureCaseId();
      }
      if (linkedId) setCaseId(linkedId);
      const res = await fetch("http://localhost:3001/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: content, country: chatCountry, caseId: linkedId || undefined }),
      });
      const data = await res.json();
      setChatLog((l) => [...l, { role: "assistant", text: data?.reply || "" }]);
    } catch (e: any) {
      setChatLog((l) => [...l, { role: "assistant", text: `Error: ${e?.message || "chat failed"}` }]);
    }
  }, [chatInput, chatCountry, caseId, ensureCaseId]);

  // Video recording + live transcript via Web Speech API (if available)
  const startRecording = useCallback(() => {
    const v: any = videoRef.current;
    const stream: MediaStream | undefined = v?.srcObject;
    if (!stream) return;
    // Ensure an audio track exists; if not, try to add microphone
    try {
      const hasAudio = stream.getAudioTracks().length > 0;
      if (!hasAudio) {
        navigator.mediaDevices.getUserMedia({ audio: true }).then((a) => {
          const track = a.getAudioTracks()[0];
          if (track) stream.addTrack(track);
        }).catch(() => {/* ignore, continue video-only */});
      }
    } catch {/* ignore */}
    recordedChunksRef.current = [];
    try {
      const mr = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9,opus' });
      mediaRecorderRef.current = mr;
    } catch {
      const mr = new MediaRecorder(stream, { mimeType: 'video/webm' });
      mediaRecorderRef.current = mr;
    }
    const mr = mediaRecorderRef.current!;
    mr.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
    };
    mr.start();

    // Start ASR if supported
    if (asrSupported) {
      const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const rec = new SR();
      recognitionRef.current = rec;
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event: any) => {
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) finalText += res[0].transcript + ' ';
        }
        if (finalText) setTranscriptLive((t) => (t + ' ' + finalText).trim());
      };
      try { rec.start(); } catch {}
    }
    setIsRecording(true);
  }, [asrSupported]);

  const toggleCamera = useCallback(async () => {
    if (isRecording || cameraBusy) return; // guard while recording/busy
    setCameraBusy(true);
    try {
      if (!isCameraOn) {
        await startCamera();
        // isCameraOn is set inside startCamera on success
      } else {
        stopCameraStream();
      }
    } finally {
      setCameraBusy(false);
    }
  }, [isCameraOn, isRecording, cameraBusy, startCamera, stopCameraStream]);

  const stopRecording = useCallback(async () => {
    if (!isRecording) return;
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        mr.addEventListener('stop', () => resolve(), { once: true });
        try { mr.stop(); } catch {}
      });
    }
    mediaRecorderRef.current = null;
    // Stop ASR if running
    try { recognitionRef.current?.stop?.(); } catch {}
    setIsRecording(false);

    // Build video blob and upload
    const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
    if (blob.size > 0) {
      await handleUpload(blob, 'video/webm');
    }

    // If we captured a transcript, persist it to the case and insert into chat box
    try {
      const text = transcriptLive.trim();
      const id = localStorage.getItem('caseId');
      const token = localStorage.getItem('accessToken');
      if (text && id && token) {
        await fetchWithAuth(`http://localhost:3001/api/cases/${id}/transcript`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text }) });
        setUploadStatus((s) => (s ? s + ' • Transcript saved' : 'Transcript saved'));
        // Put transcript into Assistant input for immediate follow-up
        setChatInput(text);
        // Auto-run analysis to prescribe strict steps and required docs
        try {
          setAnalysisStatus('Analyzing...');
          const res = await fetchWithAuth(`http://localhost:3001/api/cases/${id}/analyze`, { method: 'POST' });
          if (res.ok) setAnalysisStatus('Analysis ready ✔'); else setAnalysisStatus('Analysis failed');
        } catch {
          setAnalysisStatus('Analysis failed');
        }
      }
    } catch {}
  }, [isRecording, transcriptLive, handleUpload]);

  // Voice-to-chat: dictate into the Assistant input
  const toggleVoiceToChat = useCallback(() => {
    if (!asrSupported) return;
    if (!isVoiceChat) {
      const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const rec = new SR();
      voiceChatRecRef.current = rec;
      rec.lang = 'en-IN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event: any) => {
        let finalText = '';
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          if (r.isFinal) finalText += r[0].transcript + ' ';
          else interimText += r[0].transcript;
        }
        if (finalText) setChatInput((t) => (t ? (t + ' ' + finalText).trim() : finalText.trim()));
        else if (interimText) setChatInput((t) => t || interimText);
      };
      try { rec.start(); setIsVoiceChat(true); } catch {}
    } else {
      try { voiceChatRecRef.current?.stop?.(); } catch {}
      setIsVoiceChat(false);
    }
  }, [asrSupported, isVoiceChat]);

  // Save client info to the case (for lawyer-mode). If case doesn't exist yet, create with client payload.
  const saveClientInfo = useCallback(async () => {
    setClientStatus('Saving...');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const client = {
        name: clientName || null,
        phone: clientPhone || null,
        email: clientEmail || null,
        aadhaarLast4: clientAadhaarLast4 || null,
      };
      if (!caseId) {
        const res = await fetch('http://localhost:3001/api/cases', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ client })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'create_failed');
        const id = data?.case?.id;
        if (id) {
          localStorage.setItem('caseId', id);
          setCaseId(id);
        }
      } else {
        const res = await fetch(`http://localhost:3001/api/cases/${caseId}/details`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ client })
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j?.error || 'update_failed');
      }
      setClientStatus('Saved ✔');
    } catch (e: any) {
      setClientStatus(e?.message || 'Failed to save');
    }
  }, [caseId, clientName, clientPhone, clientEmail, clientAadhaarLast4]);

  return (
    <main className="grid gap-6 md:grid-cols-2">
      <section className="space-y-4">
        {kycVerified === false && (
          <div className="rounded-lg bg-yellow-900/40 ring-1 ring-yellow-500/30 p-3 text-sm text-yellow-200">
            KYC pending: Please <a href="/kyc" className="underline">complete Aadhaar eKYC</a> to enable uploads and AI analysis.
          </div>
        )}
        {isLawyerUser && (
          <div className="rounded-lg bg-emerald-900/30 ring-1 ring-emerald-700/40 p-3 text-sm space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-semibold">Lawyer Mode: Client Intake</div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={lawyerModeEnabled} onChange={(e)=>setLawyerModeEnabled(e.target.checked)} />
                Assisting a client
              </label>
            </div>
            {lawyerModeEnabled && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input value={clientName} onChange={(e)=>setClientName(e.target.value)} placeholder="Client name" className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
                  <input value={clientPhone} onChange={(e)=>setClientPhone(e.target.value)} placeholder="Client phone" className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
                  <input value={clientEmail} onChange={(e)=>setClientEmail(e.target.value)} placeholder="Client email" className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
                  <input value={clientAadhaarLast4} onChange={(e)=>setClientAadhaarLast4(e.target.value.replace(/[^0-9]/g, '').slice(0,4))} placeholder="Aadhaar last 4" className="rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10" />
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={saveClientInfo} className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Save Client</button>
                  {clientStatus && <span className="text-slate-300">{clientStatus}</span>}
                </div>
              </>
            )}
          </div>
        )}
        <h1 className="text-3xl font-bold">Camera Intake</h1>
        {streamError ? (
          <div className="text-red-300">{streamError}</div>
        ) : isCameraOn ? (
          <div className="rounded-xl overflow-hidden ring-1 ring-white/10 bg-black/40">
            <video ref={videoRef} className="w-full aspect-video object-cover" playsInline muted autoPlay />
          </div>
        ) : (
          <div className="rounded-xl ring-1 ring-white/10 bg-slate-900/60 h-[240px] flex items-center justify-center text-slate-400">
            Camera is off
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            onClick={toggleCamera}
            disabled={isRecording || cameraBusy}
            className={`px-4 py-2 rounded-lg ring-1 ring-white/10 ${isRecording || cameraBusy ? 'opacity-50 cursor-not-allowed bg-slate-800' : 'bg-slate-800 hover:bg-slate-700'}`}
            title={isRecording ? 'Stop recording first' : (cameraBusy ? 'Working…' : (isCameraOn ? 'Stop Camera' : 'Start Camera'))}
          >
            {isCameraOn ? '📷 Stop Camera' : '📷 Start Camera'}
          </button>
          <button onClick={capturePhoto} disabled={busy || !isCameraOn} className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400 disabled:opacity-50">Capture & Hash</button>
          <label className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer">
            <input onChange={(e) => e.target.files && handleFile(e.target.files[0])} type="file" className="hidden" />
            Upload File
          </label>
          {!isRecording ? (
            <button onClick={startRecording} disabled={!isCameraOn || cameraBusy} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50">Start Recording</button>
          ) : (
            <button onClick={stopRecording} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500">Stop Recording</button>
          )}
        </div>
        <canvas ref={canvasRef} className="hidden" />
        <div className="text-sm text-slate-300 space-y-1">
          {hash && <div>SHA-256: <span className="break-all font-mono text-xs">{hash}</span></div>}
          {uploadStatus && <div>Status: {uploadStatus}</div>}
        </div>

        
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold">Assistant</h2>
          <div className="text-xs text-slate-400">{(caseId || localStorage.getItem('caseId')) ? `Linked Case: ${caseId || localStorage.getItem('caseId')}` : 'No case linked yet'}</div>
        </div>
        <div className="h-[420px] rounded-xl ring-1 ring-white/10 bg-slate-900/50 p-4 overflow-y-auto">
          {chatLog.length === 0 && (
            <div className="text-slate-400">Ask about your case. The assistant will guide filing and evidence steps.</div>
          )}
          <div className="space-y-3">
            {chatLog.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'text-right' : 'text-left'}>
                <div className={`inline-block max-w-[85%] px-3 py-2 rounded-2xl ${m.role === 'user' ? 'bg-brand-600' : 'bg-slate-800/80'}`}>
                  {m.role === 'assistant' ? renderAssistant(m.text) : m.text}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <select
            value={chatCountry}
            onChange={(e)=>setChatCountry(e.target.value)}
            className="rounded-lg bg-slate-800/80 px-3 py-3 ring-1 ring-white/10 text-sm"
            title="Country context for assistance"
          >
            <option value="India">India</option>
            <option value="USA">USA</option>
            <option value="UK">UK</option>
            <option value="Other">Other</option>
          </select>
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && sendChat()}
            placeholder="Type your message"
            className="flex-1 rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500"
          />
          {asrSupported && (
            <button
              onClick={toggleVoiceToChat}
              title={isVoiceChat ? 'Stop voice input' : 'Start voice input'}
              aria-label={isVoiceChat ? 'Stop voice input' : 'Start voice input'}
              className={`px-3 py-3 rounded-lg ring-1 ring-white/10 ${isVoiceChat ? 'bg-red-600 hover:bg-red-500' : 'bg-slate-800 hover:bg-slate-700'}`}
            >
              {isVoiceChat ? '🎙️' : '🎤'}
            </button>
          )}
          <button
            onClick={toggleCamera}
            disabled={isRecording || cameraBusy}
            title={isRecording ? 'Stop recording first' : (cameraBusy ? 'Working…' : (isCameraOn ? 'Stop camera' : 'Start camera'))}
            aria-label={isRecording ? 'Stop recording first' : (isCameraOn ? 'Stop camera' : 'Start camera')}
            className={`px-3 py-3 rounded-lg ring-1 ring-white/10 ${isRecording || cameraBusy ? 'opacity-50 cursor-not-allowed bg-slate-800' : (isCameraOn ? 'bg-indigo-600 hover:bg-indigo-500' : 'bg-slate-800 hover:bg-slate-700')}`}
          >
            📷
          </button>
          <button onClick={sendChat} title="Send" aria-label="Send" className="px-4 py-3 rounded-lg bg-brand-500 hover:bg-brand-400">➤</button>
        </div>
        {analysisStatus && (
          <div className="text-xs text-slate-400">{analysisStatus}</div>
        )}

        <div className="pt-2">
          <a href="/start/details" className="inline-flex items-center px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10">Next: Details →</a>
        </div>

        {evidenceId && (
          <div className="mt-4">
            <h3 className="text-lg font-semibold">Chain of custody</h3>
            <ul className="mt-2 space-y-2 text-sm">
              {events.map((e) => (
                <li key={e.id} className="rounded-lg bg-slate-800/60 px-3 py-2 ring-1 ring-white/10">
                  <div className="font-medium">{e.action}</div>
                  <div className="text-slate-400">{new Date(e.timestamp).toLocaleString()}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </main>
  );
}
