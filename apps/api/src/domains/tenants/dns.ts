import { promises as dns } from 'node:dns';

/** DNS TXT lookup used for domain-ownership checks. Injected so tests never touch real DNS. */
export const DNS_TXT = Symbol('DNS_TXT');
export type DnsTxt = (name: string) => Promise<string[][]>;

/** Runtime resolver: bounded time, and any failure means "no record" (verification simply does not pass). */
export const systemDnsTxt: DnsTxt = async (name) => {
  const timeout = new Promise<string[][]>((resolve) => setTimeout(() => resolve([]), 5000).unref());
  return Promise.race([dns.resolveTxt(name).catch(() => [] as string[][]), timeout]);
};
