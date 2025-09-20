"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '../../lib/api';

export default function KycPage() {
  const router = useRouter();
  const [aadhaar, setAadhaar] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [otp, setOtp] = useState('');
  const [status, setStatus] = useState('');
  const [kyc, setKyc] = useState<boolean | null>(null);
  const [devOtp, setDevOtp] = useState('');
  const [citizenship, setCitizenship] = useState<string>('India');
  const isIndian = (citizenship || 'India') === 'India';

  // Passport flow state (for non-Indian citizens)
  const [passportNumber, setPassportNumber] = useState('');
  const [passportCountry, setPassportCountry] = useState('');
  const [ppSessionId, setPpSessionId] = useState('');
  const [ppOtp, setPpOtp] = useState('');
  const [ppDevOtp, setPpDevOtp] = useState('');

  async function loadStatus() {
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) return;
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/status');
      const j = await res.json();
      if (res.ok) setKyc(!!j?.kycVerified);
    } catch {}
  }

  useEffect(() => {
    loadStatus();
    (async () => {
      try {
        const token = localStorage.getItem('accessToken');
        if (!token) return;
        const res = await fetchWithAuth('http://localhost:3001/api/auth/me');
        const j = await res.json();
        if (res.ok) {
          const ctz = j?.user?.citizenship || 'India';
          setCitizenship(ctz);
          setPassportCountry(ctz);
        }
      } catch {}
    })();
  }, []);

  async function initiate() {
    setStatus('Initiating…');
    setDevOtp('');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/aadhaar/initiate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aadhaar: aadhaar.replace(/\s+/g, '') }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'init_failed');
      setSessionId(j?.sessionId || '');
      setStatus('OTP sent to registered mobile (dev stub)');
      if (j?.devOtp) setDevOtp(j.devOtp);
    } catch (e: any) {
      setStatus(e?.message || 'Initiation failed');
    }
  }

  async function verify() {
    setStatus('Verifying…');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/aadhaar/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, otp }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'verify_failed');
      setKyc(true);
      setStatus('KYC verified ✔');
      // Redirect to intake after short delay
      const target = (() => {
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}');
          const roles = Array.isArray(u?.roles) ? u.roles : [];
          if (roles.includes('advocate')) return '/lawyer/intake';
          return '/start/intake';
        } catch {
          return '/start/intake';
        }
      })();
      setTimeout(() => router.replace(target), 600);
    } catch (e: any) {
      setStatus(e?.message || 'Verification failed');
    }
  }

  async function ppInitiate() {
    setStatus('Initiating passport verification…');
    setPpDevOtp('');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/passport/initiate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passportNumber: passportNumber.trim(), country: passportCountry || citizenship }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'init_failed');
      setPpSessionId(j?.sessionId || '');
      setStatus('Verification code sent (dev stub)');
      if (j?.devOtp) setPpDevOtp(j.devOtp);
    } catch (e: any) {
      setStatus(e?.message || 'Initiation failed');
    }
  }

  async function ppVerify() {
    setStatus('Verifying passport…');
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) throw new Error('login_required');
      const res = await fetchWithAuth('http://localhost:3001/api/kyc/passport/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: ppSessionId, otp: ppOtp }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'verify_failed');
      setKyc(true);
      setStatus('KYC verified ✔');
      const target = (() => {
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}');
          const roles = Array.isArray(u?.roles) ? u.roles : [];
          if (roles.includes('advocate')) return '/lawyer/intake';
          return '/start/intake';
        } catch {
          return '/start/intake';
        }
      })();
      setTimeout(() => router.replace(target), 600);
    } catch (e: any) {
      setStatus(e?.message || 'Verification failed');
    }
  }

  const aadhaarValid = /^\d{12}$/.test(aadhaar.replace(/\s+/g, ''));
  const otpValid = /^\d{6}$/.test(otp);
  const ppValid = /^[A-Za-z0-9]{6,9}$/.test(passportNumber.trim());
  const ppOtpValid = /^\d{6}$/.test(ppOtp);

  return (
    <main className="space-y-6 max-w-md">
      <h1 className="text-3xl font-bold">Aadhaar eKYC</h1>
      <p className="text-slate-300">Complete your KYC to access protected features (uploads, AI analysis, filing).</p>

      <section className="rounded-xl bg-slate-900/60 ring-1 ring-white/10 p-4 space-y-3">
        <div>
          <div className="text-sm text-slate-400">Status</div>
          <div>{kyc === null ? '—' : kyc ? 'Verified ✔' : 'Pending'}</div>
        </div>
        <div>
          <div className="text-sm text-slate-400">Citizenship</div>
          <div>{citizenship || '—'}</div>
        </div>

        {isIndian ? (
          <>
            <div>
              <label className="block text-sm text-slate-400">Aadhaar Number</label>
              <input
                value={aadhaar}
                onChange={(e)=>setAadhaar(e.target.value)}
                placeholder="1234 1234 1234"
                className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
                inputMode="numeric"
                maxLength={14}
              />
              <button onClick={initiate} disabled={!aadhaarValid} className="mt-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 disabled:opacity-50">Send OTP</button>
            </div>

            {sessionId && (
              <div className="space-y-2">
                <div>
                  <label className="block text-sm text-slate-400">OTP</label>
                  <input
                    value={otp}
                    onChange={(e)=>setOtp(e.target.value)}
                    placeholder="6-digit OTP"
                    className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
                    inputMode="numeric"
                    maxLength={6}
                  />
                </div>
                {devOtp && (
                  <div className="text-xs text-slate-400">Dev OTP: {devOtp}</div>
                )}
                <button onClick={verify} disabled={!otpValid} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50">Verify</button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="text-slate-300">Passport verification is required for non-Indian citizens.</div>
            <div className="grid grid-cols-1 gap-2">
              <div>
                <label className="block text-sm text-slate-400">Passport Number</label>
                <input
                  value={passportNumber}
                  onChange={(e)=>setPassportNumber(e.target.value)}
                  placeholder="e.g., A1234567"
                  className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-400">Country</label>
                <input
                  value={passportCountry}
                  onChange={(e)=>setPassportCountry(e.target.value)}
                  placeholder="Country of citizenship"
                  className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
                />
              </div>
              <button onClick={ppInitiate} disabled={!ppValid} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 ring-1 ring-white/10 disabled:opacity-50">Send Code</button>
            </div>

            {ppSessionId && (
              <div className="space-y-2">
                <div>
                  <label className="block text-sm text-slate-400">Verification Code</label>
                  <input
                    value={ppOtp}
                    onChange={(e)=>setPpOtp(e.target.value)}
                    placeholder="6-digit code"
                    className="w-full rounded-md bg-slate-800/80 px-3 py-2 ring-1 ring-white/10"
                    inputMode="numeric"
                    maxLength={6}
                  />
                </div>
                {ppDevOtp && (
                  <div className="text-xs text-slate-400">Dev Code: {ppDevOtp}</div>
                )}
                <button onClick={ppVerify} disabled={!ppOtpValid} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50">Verify</button>
              </div>
            )}
          </>
        )}

        {status && <div className="text-sm text-slate-400">{status}</div>}
      </section>
    </main>
  );
}
