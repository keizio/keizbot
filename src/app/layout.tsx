import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import { ContextMenuProvider } from '@/components/ui/context-menu';

export const metadata: Metadata = {
  title: 'keizbot — local AI agents',
  description:
    'A local-first desktop workspace for persistent AI teammates with workspaces, queues, files and NEAR-native sign-in.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#1a1a1a' },
    { media: '(prefers-color-scheme: light)', color: '#f5f5f6' },
  ],
  colorScheme: 'dark light',
};

const THEME_SCRIPT = `(function(){
  try {
    var saved = localStorage.getItem('keiz-theme');
    var mode = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'dark';
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themeMode = mode;
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (error) {
    document.documentElement.dataset.theme = 'dark';
  }
})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ContextMenuProvider>{children}</ContextMenuProvider>
      </body>
    </html>
  );
}
