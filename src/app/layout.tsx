import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Onest } from 'next/font/google';
import './globals.css';

const onest = Onest({ subsets: ['latin', 'cyrillic'], variable: '--font-onest' });
const mono = JetBrains_Mono({ subsets: ['latin', 'cyrillic'], variable: '--font-mono-face' });

export const metadata: Metadata = {
  title: 'CiteSentry – reference checker',
  description: 'A multi-agent system that checks a bibliography: do the sources exist, are the metadata right, was the article retracted, does it support the claim.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${onest.variable} ${mono.variable}`}>
      <body className="font-sans text-base leading-normal antialiased">{children}</body>
    </html>
  );
}
