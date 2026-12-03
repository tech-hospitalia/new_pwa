import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { staticSecurityHeaders } from './security.js';

/** Shared Next.js config for all web surfaces. The CSP itself is per-request (see proxy.edge.ts). */
export function createWebConfig(): NextConfig {
  return {
    // D-68 container images: a self-contained server (`.next/standalone`) traced from the monorepo root. Opt-in for the image build only,
    // so local runs and the CI browser tests keep using `next start` unchanged.
    ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: resolve(process.cwd(), '../..') } : {}),
    poweredByHeader: false,
    reactStrictMode: true,
    async headers() {
      return [{ source: '/:path*', headers: staticSecurityHeaders(process.env) }];
    },
  };
}
