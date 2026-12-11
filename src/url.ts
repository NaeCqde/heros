// The list pages are outside our control, so every URL that comes from them is checked before it is fetched.
// Only public http(s) URLs are followed: a link to localhost, a private network or the cloud metadata service
// would otherwise let an outside page make the Worker request an address it should not reach (SSRF).

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

export function parsePublicUrl(value: unknown): URL | null {
    if (typeof value !== 'string' || !value) return null;

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;

    // URL normalizes an IPv6 host to its compressed lowercase form and keeps the brackets.
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (isBlockedHostname(hostname)) return null;

    return url;
}

export function isTwimgVideoUrl(value: string): boolean {
    const url = parsePublicUrl(value);
    return !!url && url.protocol === 'https:' && url.hostname.toLowerCase().replace(/\.$/, '') === 'video.twimg.com';
}

export function isDiscordCdnUrl(value: string): boolean {
    const url = parsePublicUrl(value);
    if (!url || url.protocol !== 'https:') return false;

    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    return (
        hostname === 'cdn.discordapp.com' ||
        hostname.endsWith('.cdn.discordapp.com') ||
        hostname === 'cdn.discord.com' ||
        hostname.endsWith('.cdn.discord.com')
    );
}

// Fetch a URL from outside data, checking the address again on every redirect.
export async function fetchPublicUrl(url: string, init: RequestInit = {}): Promise<Response> {
    let current: URL | null = parsePublicUrl(url);
    if (!current) throw new Error('unsafe url');

    // The redirect of a public URL could point at an internal address.
    for (let i = 0; i < 5; i++) {
        const resp: Response = await fetch(current, { ...init, redirect: 'manual' });
        if (resp.status < 300 || resp.status >= 400) return resp;

        const location: string | null = resp.headers.get('location');
        if (!location) return resp;

        current = parsePublicUrl(new URL(location, current).toString());
        if (!current) throw new Error('unsafe redirect');
    }

    throw new Error('too many redirects');
}

function isBlockedHostname(hostname: string): boolean {
    if (hostname === 'localhost' || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
        return true;
    }

    return isPrivateIpv4(hostname) || isPrivateIpv6(hostname);
}

function isPrivateIpv4(hostname: string): boolean {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!match) return false;

    const [a, b, c, d] = match.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return true; // not a valid address: refuse it

    return (
        a === 0 || // 0.0.0.0/8 "this network"
        a === 10 || // 10.0.0.0/8
        a === 127 || // loopback
        (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 (also some metadata addresses)
        (a === 169 && b === 254) || // link-local (169.254.169.254 is the cloud metadata service)
        (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
        (a === 192 && b === 168) || // 192.168.0.0/16
        (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24
        (a === 192 && b === 0 && c === 2) || // documentation
        (a === 192 && b === 88 && c === 99) || // 6to4 anycast
        (a === 198 && (b === 18 || b === 19)) || // benchmarking
        (a === 198 && b === 51 && c === 100) || // documentation
        (a === 203 && b === 0 && c === 113) || // documentation
        a >= 224 // multicast and reserved
    );
}

function isPrivateIpv6(hostname: string): boolean {
    if (!hostname.includes(':')) return false;

    if (hostname === '::' || hostname === '::1') return true;

    // An IPv4 address embedded in IPv6 (::ffff:127.0.0.1, and its hex form ::ffff:7f00:1).
    if (hostname.startsWith('::ffff:')) {
        const tail = hostname.slice('::ffff:'.length);
        if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) return isPrivateIpv4(tail);

        const parts = tail.split(':');
        if (parts.length === 2) {
            const hi = Number.parseInt(parts[0], 16);
            const lo = Number.parseInt(parts[1], 16);
            if (Number.isFinite(hi) && Number.isFinite(lo)) {
                return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
            }
        }
        return true;
    }

    // ::/8 is reserved (unspecified, loopback, IPv4-compatible and friends).
    if (hostname.startsWith('::')) return true;

    // 6to4 (2002::/16) carries an IPv4 address in its first two groups after the prefix.
    if (hostname.startsWith('2002:')) {
        const match = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})/.exec(hostname);
        if (!match) return true;
        const hi = Number.parseInt(match[1], 16);
        const lo = Number.parseInt(match[2], 16);
        return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }

    // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48) can embed a private IPv4 address.
    if (hostname.startsWith('64:ff9b:')) return true;

    return (
        /^f[cd]/.test(hostname) || // unique local fc00::/7
        /^fe[89ab]/.test(hostname) || // link-local fe80::/10
        /^ff/.test(hostname) // multicast
    );
}
