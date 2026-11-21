import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { MotionVars } from '../game/ui/MotionVars';
import './globals.css';

export const metadata: Metadata = {
  title: 'HauntedCloud analyst view',
  description: 'Cloud attack-path analysis. Load a sample cloud or your own Terraform plan; everything runs in your browser.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'dark',
  themeColor: '#0B0A10',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MotionVars />
        {children}
      </body>
    </html>
  );
}
