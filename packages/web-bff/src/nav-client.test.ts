import { describe, expect, it } from 'vitest';
import { isCurrent } from './nav-client.js';

describe('isCurrent', () => {
  it('marks exact pages and their sections; home only itself', () => {
    expect(isCurrent('/appointments/123', '/appointments')).toBe(true);
    expect(isCurrent('/appointments', '/appointments')).toBe(true);
    expect(isCurrent('/appointmentsx', '/appointments')).toBe(false);
    expect(isCurrent('/services', '/')).toBe(false);
    expect(isCurrent('/', '/')).toBe(true);
  });
});
