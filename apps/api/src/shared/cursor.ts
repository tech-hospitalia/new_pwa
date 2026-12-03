import { z } from 'zod';
import { ApiError } from '../http/errors.js';

const cursorSchema = z.object({ t: z.string().datetime({ offset: true }), id: z.string().uuid() }).strict();

/** Opaque keyset cursor (starts_at, id). Malformed cursors are rejected, never interpolated. */
export function encodeCursor(t: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: t.toISOString(), id })).toString('base64url');
}

export function decodeCursor(c: unknown): { t: string; id: string } | null {
  if (c === undefined || c === '') return null;
  if (typeof c !== 'string' || c.length > 200) throw new ApiError('VALIDATION_FAILED');
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(c, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError('VALIDATION_FAILED');
  }
}

const keyCursorSchema = z.object({ k: z.string().max(200).nullable(), id: z.string().uuid() }).strict();

/** Opaque keyset cursor on a nullable text sort key plus id (D-7 members list: family name NULLS LAST, then user id). */
export function encodeKeyCursor(k: string | null, id: string): string {
  return Buffer.from(JSON.stringify({ k, id })).toString('base64url');
}

export function decodeKeyCursor(c: unknown): { k: string | null; id: string } | null {
  if (c === undefined || c === '') return null;
  if (typeof c !== 'string' || c.length > 400) throw new ApiError('VALIDATION_FAILED');
  try {
    return keyCursorSchema.parse(JSON.parse(Buffer.from(c, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError('VALIDATION_FAILED');
  }
}
