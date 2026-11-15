/**
 * Build notes (verified by the analyst-view spike, Next.js 16.4.6 with Turbopack):
 *  - The engine package exports TypeScript source, so `transpilePackages` is required.
 *  - `fixtures/haunted-houses/*\/plan.json` lives outside this app. Importing it through the
 *    `@fixtures/*` tsconfig path works once `turbopack.root` is the repository root; no
 *    `experimental.externalDir` and no copy of the fixtures is needed.
 *  - `outputFileTracingRoot` is also the repository root so the workspace packages are traced.
 *  - On Vercel, set Root Directory to `apps/web` and keep "Include files outside the root
 *    directory in the Build Step" on (see README).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const nextConfig: NextConfig = {
  // The Playwright suite builds a second copy (with the test hook) into its own folder.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  transpilePackages: ['@hauntedcloud/engine'],
  outputFileTracingRoot: repoRoot,
  turbopack: {
    root: repoRoot,
    // main.tf of the built-in houses is bundled as text (see tf-loader.cjs).
    rules: { '*.tf': { loaders: ['./tf-loader.cjs'], as: '*.js' } },
  },
};

export default nextConfig;
