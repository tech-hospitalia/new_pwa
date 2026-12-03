import { BlockList, isIP } from 'node:net';

/** One TRUSTED_PROXY_IPS entry: an address, or a CIDR range (`10.0.0.0/16`, `2001:db8::/48`). Null when malformed. */
export function parsePeerEntry(entry: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
  const [address = '', bits, ...rest] = entry.split('/');
  const v = isIP(address);
  if (!v || rest.length) return null;
  const max = v === 4 ? 32 : 128;
  if (bits !== undefined && !/^\d{1,3}$/.test(bits)) return null;
  const prefix = bits === undefined ? max : Number(bits);
  if (prefix > max) return null;
  return { address, prefix, family: v === 4 ? 'ipv4' : 'ipv6' };
}

/** `::ffff:10.0.0.1` → `10.0.0.1`, so IPv4 entries match IPv4-mapped peers. */
function unmap(ip: string): string {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  return m ? m[1]! : ip;
}

/**
 * Decision D-14: on AWS the web tasks' addresses change on every deployment, so trust is configured as private-subnet CIDR
 * ranges. Being in a trusted range only allows the forwarded headers to be considered; the R-14 HMAC is still required.
 */
const cache = new WeakMap<readonly string[], (peer: string | undefined) => boolean>();

export function trustedPeers(entries: readonly string[]): (peer: string | undefined) => boolean {
  const hit = cache.get(entries);
  if (hit) return hit;
  const list = new BlockList();
  for (const e of entries) {
    const p = parsePeerEntry(e);
    if (!p) throw new Error(`invalid TRUSTED_PROXY_IPS entry: ${e}`);
    const address = p.family === 'ipv6' ? p.address : unmap(p.address);
    list.addSubnet(address, p.prefix, p.family);
  }
  const check = (peer: string | undefined) => {
    if (!peer) return false;
    const ip = unmap(peer);
    const v = isIP(ip);
    return v !== 0 && list.check(ip, v === 4 ? 'ipv4' : 'ipv6');
  };
  cache.set(entries, check);
  return check;
}
