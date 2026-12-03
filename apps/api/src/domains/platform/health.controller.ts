import { Controller, Get, Inject, Res, type BeforeApplicationShutdown } from '@nestjs/common';
import type { Response } from 'express';
import { Database } from '../../db/database.js';

/** Tenant-less routes (ADR-0014 §10): the load balancer sends the target's IP as Host. Nothing here reveals tenant or detail. */
export const HEALTH_PATHS: ReadonlySet<string> = new Set(['/api/v1/health', '/api/v1/health/live', '/api/v1/health/ready']);

@Controller('api/v1/health')
export class HealthController implements BeforeApplicationShutdown {
  private draining = false;
  constructor(@Inject(Database) private readonly db: Database) {}

  /** Unchanged (local stack and CI wait on it): checks the database. */
  @Get()
  async health() {
    await this.db.withoutTenant((tx) => tx.query('SELECT 1'));
    return { status: 'ok' };
  }

  /** Liveness: the process answers. Never touches the database, so a database outage does not restart healthy tasks. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: the database answers and shutdown has not started. 503 takes the target out of rotation. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    if (!this.draining) {
      try {
        await this.db.withoutTenant((tx) => tx.query('SELECT 1'));
        return { status: 'ok' };
      } catch {
        /* reported as unavailable below, without detail */
      }
    }
    res.status(503);
    return { status: 'unavailable' };
  }

  /** On SIGTERM (enableShutdownHooks): stop reporting ready so the load balancer drains this target while requests finish. */
  beforeApplicationShutdown() {
    this.draining = true;
  }
}
