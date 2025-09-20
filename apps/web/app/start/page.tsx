import Link from 'next/link';

export default function StartPage() {
  return (
    <main className="space-y-6">
      <h1 className="text-3xl font-bold">Start Case</h1>
      <p className="text-slate-300">Login / Registration → Camera + Chat Intake</p>
      <div className="flex gap-3">
        <Link href="/start/login" className="px-4 py-2 rounded-lg bg-brand-500 hover:bg-brand-400 text-white">Login</Link>
        <Link href="/start/register" className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white">Register</Link>
      </div>
    </main>
  );
}
