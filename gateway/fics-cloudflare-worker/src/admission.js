// Internal binding only. No production binding, namespace or route is created here.
const integer = value => /^[1-9][0-9]{0,3}$/u.test(String(value)) ? Number(value) : 0;
const deny = status => new Response(null, { status });

export class FicsAdmission {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== 'POST') return deny(405);
    const operation = new URL(request.url).pathname;
    const { source, id } = await request.json();
    if (!/^[0-9a-f]{64}$/u.test(source) || !/^[0-9a-f-]{36}$/u.test(id)) return deny(400);
    const limit = integer(this.env.FICS_MAX_GLOBAL);
    const perSource = integer(this.env.FICS_MAX_PER_SOURCE);
    const seconds = integer(this.env.MAX_SESSION_SECONDS);
    if (!limit || limit > 256 || !perSource || perSource > limit || !seconds) return deny(503);
    const status = await this.storage.transaction(async tx => {
      const now = Date.now();
      const rows = (await tx.get('leases') ?? []).filter(row => row.until > now);
      if (operation === '/release') {
        await tx.put('leases', rows.filter(row => row.id !== id || row.source !== source));
        return 204;
      }
      if (operation !== '/claim') return 404;
      if (rows.some(row => row.id === id)) return 409;
      if (rows.length >= limit || rows.filter(row => row.source === source).length >= perSource) return 429;
      // TTL also covers setup and teardown if the Worker stops before releasing.
      rows.push({ source, id, until: now + (seconds + 60) * 1000 });
      await tx.put('leases', rows);
      return 204;
    });
    return deny(status);
  }
}

export async function claimConnection(request, env) {
  const { FICS_ADMISSION_MODE: mode, FICS_ADMISSION_KEY: secret, FICS_COORDINATOR: binding } = env;
  if ([mode, secret, binding, env.FICS_MAX_GLOBAL, env.FICS_MAX_PER_SOURCE].every(value => value === undefined)) {
    return { allowed: true, release: async () => {} };
  }
  const address = request.headers.get('CF-Connecting-IP');
  if (mode !== 'enforced' || !binding || !address ||
      !/^[A-Za-z0-9_-]{43}$/u.test(secret || '')) return { allowed: false, status: 503 };
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', key, encoder.encode('fics:v1:' + address));
    const source = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
    const id = crypto.randomUUID();
    const stub = binding.get(binding.idFromName('fics-lease-v1'));
    const invoke = op => stub.fetch('https://internal.invalid/' + op, {
      body: JSON.stringify({ source, id }), method: 'POST', signal: AbortSignal.timeout(2500)
    });
    const response = await invoke('claim');
    if (response.status !== 204) return { allowed: false, status: response.status === 429 ? 429 : 503 };
    let released = false;
    return { allowed: true, async release() {
      if (released) return;
      released = true;
      try {
        if ((await invoke('release')).status !== 204) throw new Error();
      } catch {
        console.warn('[FICS Gateway] Admission release pending');
      }
    } };
  } catch {
    return { allowed: false, status: 503 };
  }
}
