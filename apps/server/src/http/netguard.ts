import net from 'node:net';

/** Allow-list of networks (LAN only). Uses Node's built-in BlockList as a CIDR matcher. */
export class NetGuard {
  private list = new net.BlockList();
  constructor(cidrs: string[]) {
    for (const c of cidrs) {
      const [addr, prefix] = c.split('/');
      if (!addr || !prefix) throw new Error(`bad CIDR ${c}`);
      this.list.addSubnet(addr, Number(prefix), net.isIPv6(addr) ? 'ipv6' : 'ipv4');
    }
  }
  static normalize(ip: string | undefined): string {
    if (!ip) return '';
    return ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
  }
  allowed(rawIp: string | undefined): boolean {
    const ip = NetGuard.normalize(rawIp);
    if (net.isIPv4(ip)) return this.list.check(ip, 'ipv4');
    if (net.isIPv6(ip)) return this.list.check(ip, 'ipv6');
    return false;
  }
}

/** Fixed-window rate limiter keyed by string (IP). */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  constructor(private max: number, private windowMs: number) {}
  take(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    if (!h || h.reset < now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return true; }
    if (this.hits.size > 10_000) this.hits.clear();
    return ++h.n <= this.max;
  }
}
