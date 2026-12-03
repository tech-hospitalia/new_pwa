import { createApiProxy } from '@hl/web-bff/proxy';

// Same-origin BFF proxy with header allowlists (ADR-0006).
const proxy = createApiProxy();
export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const dynamic = 'force-dynamic';
