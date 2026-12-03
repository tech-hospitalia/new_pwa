/**
 * @hl/patient-flow — platform-neutral presentation contract for the patient discover → detail → book → confirmed flow.
 * Renderer-agnostic TypeScript only (tsconfig lib has no DOM; ESLint forbids React, Next and web-bff imports).
 * See README.md for the native integration boundary.
 */
export * from './booking.js';
export * from './slots.js';
export * from './price.js';
