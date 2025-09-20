import './styles/globals.css';
import type { ReactNode } from 'react';
import Header from './components/Header';

export const metadata = {
  title: 'BAAP Legal',
  description: 'Assistant-first intake and evidence vault',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-white">
        <div className="mx-auto max-w-6xl px-4 py-8">
          <Header />
          {children}
        </div>
      </body>
    </html>
  );
}
