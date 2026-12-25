import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/noto-sans-jp/wght.css';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// 書体は JobNavi・DocuNavi と同じ可変フォント。欧文の Inter は、ビルド時に取得して自前の配信にする（実行時に Google へは接続しない）。日本語の Noto Sans JP は npm の依存（globals.css の --font）
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'オアシス珈琲', template: '%s｜オアシス珈琲' },
  description: '惑星ザーハード、アルカ市のオアシス珈琲。商品の注文と宅配（架空）。',
  other: { 'color-scheme': 'light dark' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
