"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fetchWithAuth } from '../../../lib/api';

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [roleChoice, setRoleChoice] = useState<'citizen' | 'lawyer' | 'ngo'>('citizen');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState<'en' | 'hi'>('en');
  const [consent, setConsent] = useState(false);
  const [citizenship, setCitizenship] = useState<string>('India');

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (roleChoice === 'citizen' && !consent) {
        throw new Error('Please accept the consent notice to continue');
      }
      const res = await fetch('http://localhost:3001/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name, email, password, roleType: roleChoice, phone, language, consentAccepted: consent, citizenship }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'signup_failed');
      localStorage.setItem('accessToken', data.accessToken);
      localStorage.setItem('user', JSON.stringify(data.user));
      // Check KYC status first; if not verified, go to /kyc
      try {
        const k = await fetchWithAuth('http://localhost:3001/api/kyc/status');
        const kj = await k.json();
        if (k.ok && kj?.kycVerified === false) {
          router.push('/kyc');
          return;
        }
      } catch {}
      const roles: string[] = data?.user?.roles || [];
      const isLawyer = roles.includes('advocate');
      const isNgo = roles.includes('ngo_agent');
      if (isLawyer) router.push('/lawyer/intake');
      else if (isNgo) router.push('/lawyer');
      else router.push('/start/intake');
    } catch (err: any) {
      setError(err?.message || 'Signup failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="space-y-6 max-w-md">
      <h1 className="text-3xl font-bold">Register</h1>
      <form className="space-y-4" onSubmit={onSubmit}>
        <input value={name} onChange={e=>setName(e.target.value)} type="text" placeholder="Full name" className="w-full rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500" />
        <input value={email} onChange={e=>setEmail(e.target.value)} type="email" placeholder="Email" className="w-full rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500" />
        <input value={password} onChange={e=>setPassword(e.target.value)} type="password" placeholder="Password" className="w-full rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500" />
        <div className="grid grid-cols-3 gap-2 text-sm">
          <button type="button" onClick={()=>setRoleChoice('citizen')} className={`px-3 py-2 rounded-lg ring-1 ring-white/10 ${roleChoice==='citizen'?'bg-brand-600':'bg-slate-800/80 hover:bg-slate-800'}`}>Citizen/Victim</button>
          <button type="button" onClick={()=>setRoleChoice('lawyer')} className={`px-3 py-2 rounded-lg ring-1 ring-white/10 ${roleChoice==='lawyer'?'bg-brand-600':'bg-slate-800/80 hover:bg-slate-800'}`}>Lawyer</button>
          <button type="button" onClick={()=>setRoleChoice('ngo')} className={`px-3 py-2 rounded-lg ring-1 ring-white/10 ${roleChoice==='ngo'?'bg-brand-600':'bg-slate-800/80 hover:bg-slate-800'}`}>NGO</button>
        </div>
        {roleChoice === 'citizen' && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input value={phone} onChange={e=>setPhone(e.target.value)} type="tel" placeholder="Phone (optional)" className="w-full rounded-lg bg-slate-800/80 px-4 py-3 placeholder-slate-400 outline-none ring-1 ring-white/10 focus:ring-brand-500" />
              <select value={language} onChange={e=>setLanguage(e.target.value as 'en' | 'hi')} className="w-full rounded-lg bg-slate-800/80 px-4 py-3 ring-1 ring-white/10">
                <option value="en">English</option>
                <option value="hi">हिंदी (Hindi)</option>
              </select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <select value={citizenship} onChange={e=>setCitizenship(e.target.value)} className="w-full rounded-lg bg-slate-800/80 px-4 py-3 ring-1 ring-white/10">
                <option value="India">India</option>
                <option value="USA">USA</option>
                <option value="UK">UK</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={consent} onChange={(e)=>setConsent(e.target.checked)} className="mt-1" />
              <span className="text-slate-300">
                I consent to data processing under DPDP for assisting my legal case, and understand my subject rights.
              </span>
            </label>
          </div>
        )}
        <button disabled={loading} type="submit" className="w-full rounded-lg bg-brand-500 hover:bg-brand-400 px-4 py-3 font-medium disabled:opacity-50">{loading ? 'Creating...' : 'Create account'}</button>
      </form>
      {error && <div className="text-sm text-red-300">{error}</div>}
      <div className="text-slate-400 text-sm">
        Already have an account? <Link className="text-brand-300 hover:text-brand-200" href="/start/login">Login</Link>
      </div>
      <div>
        <Link className="inline-flex items-center gap-2 text-brand-300 hover:text-brand-200" href="/start/intake">Skip to Intake →</Link>
      </div>
    </main>
  );
}
