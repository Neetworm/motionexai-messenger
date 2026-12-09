import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import './premium.css';
import { AuthProvider } from '@/lib/auth-provider';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: 'MotionexAI Messenger',
  description: 'Arctic Blue collaboration workspace for MotionexAI teams.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
