import { z } from 'zod';
import { ApiError, fromPg } from '../http/errors.js';

export const uuid = z.string().uuid();

/** Parses request input; any schema violation becomes the stable VALIDATION_FAILED error. */
export function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new ApiError('VALIDATION_FAILED');
  return r.data;
}

/** Maps PostgreSQL constraint/RLS/definer errors to stable API errors. */
export async function guarded<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    throw fromPg(e) ?? e;
  }
}

/** Tax in minor units from basis points (half-up rounding). */
export const taxOf = (priceMinor: number, bp: number) => Math.round((priceMinor * bp) / 10_000);
