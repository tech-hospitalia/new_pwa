import { SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiError } from './errors.js';

export type SurfaceName = 'patient' | 'provider' | 'admin';
const SURFACE_KEY = 'hl:surface';

/** Declares the only surface (verified host type) on which a controller exists. Undecorated = shared route. */
export const Surface = (s: SurfaceName) => SetMetadata(SURFACE_KEY, s);

/**
 * Global guard: compares the controller's declared surface with the surface of the verified host.
 * Mismatch → 404 (the API area does not exist there). Independent of URL spelling (security review, HIGH).
 */
export class SurfaceGuard implements CanActivate {
  constructor(private readonly reflector: Reflector = new Reflector()) {}
  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<SurfaceName | undefined>(SURFACE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.tenant || req.tenant.surface !== required) throw new ApiError('NOT_FOUND');
    return true;
  }
}

/** Only canonical API paths are routed: lower-case, no empty or dot segments, no trailing slash. */
export function isCanonicalApiPath(path: string): boolean {
  if (!path.toLowerCase().startsWith('/api')) return true;
  if (path !== path.toLowerCase()) return false;
  if (path.length > 1 && path.endsWith('/')) return false;
  return !path.split('/').slice(1).some((seg) => seg === '' || seg === '.' || seg === '..');
}
