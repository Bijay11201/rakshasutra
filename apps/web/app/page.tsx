import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="py-24">
      <section className="text-center mb-12">
        <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-brand-400 to-brand-200">
          BAAP Legal
        </h1>
        <p className="mt-4 text-slate-300 max-w-2xl mx-auto">
          Assistant-first intake. Secure evidence vault. Built for speed and trust.
        </p>
      </section>

      <div className="grid gap-6 md:grid-cols-3">
        <Link href="/start" className="group block rounded-2xl bg-slate-900/50 ring-1 ring-white/10 p-6 hover:bg-slate-900/70 transition">
          <h3 className="text-2xl font-bold mb-2">Start Case</h3>
          <p className="text-slate-400">Login/Registration → Camera + Chat Intake</p>
          <div className="mt-4 text-brand-300 group-hover:text-brand-200">Continue →</div>
        </Link>
        <Link href="/lawyer" className="group block rounded-2xl bg-slate-900/50 ring-1 ring-white/10 p-6 hover:bg-slate-900/70 transition">
          <h3 className="text-2xl font-bold mb-2">Lawyer Login / Dashboard</h3>
          <p className="text-slate-400">KYC → Dashboard</p>
          <div className="mt-4 text-brand-300 group-hover:text-brand-200">Enter →</div>
        </Link>
        <Link href="/emergency" className="group block rounded-2xl bg-slate-900/50 ring-1 ring-white/10 p-6 hover:bg-slate-900/70 transition">
          <h3 className="text-2xl font-bold mb-2">Emergency Intake</h3>
          <p className="text-slate-400">Emergency KYC → Evidence Vault</p>
          <div className="mt-4 text-brand-300 group-hover:text-brand-200">Open →</div>
        </Link>
      </div>
    </main>
  );
}
