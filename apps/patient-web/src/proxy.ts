import { cspProxy } from '@hl/web-bff/proxy-edge';

// Per-request CSP nonce (R-13). The matcher must be a literal for Next.js static analysis.
export const proxy = cspProxy;
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
