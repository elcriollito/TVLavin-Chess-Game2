import { createHmac, randomUUID } from 'node:crypto';
import { getSupabase } from './supabase.js';

const unavailable = Object.freeze({ allowed: false, status: 503, retry: 5 });
const local = Object.freeze({ allowed: true, release() {} });
const TIMEOUT = 2500;

// Local controls always run first. The optional second gate is independent of
// Clerk, provider and Account Control credentials. Never downgrade on errors.
export async function claimResource(pool, principal, rpm, { env = process.env, getDatabase = getSupabase } = {}) {
    const mode = env.CAISSA_SHARED_ADMISSION_MODE;
    const secret = env.CAISSA_SHARED_ADMISSION_KEY;
    if (mode === undefined && secret === undefined) return local;
    if (mode !== 'enforced' || !principal || typeof secret !== 'string'
        || !/^[A-Za-z0-9_-]{43}$/u.test(secret) || Buffer.from(secret, 'base64url').toString('base64url') !== secret
        || [env.CLERK_SECRET_KEY, env.SUPABASE_SECRET_KEY, env.SUPABASE_SERVICE_ROLE_KEY,
            env.CAISSA_ACCOUNT_QUOTA_KEY, env.CAISSA_ACCOUNT_CONFIRMATION_KEY].includes(secret)) return unavailable;
    try {
        const db = getDatabase();
        const rpc = async (name, params) => {
            const query = db.rpc(name, params);
            return query.abortSignal ? query.abortSignal(AbortSignal.timeout(TIMEOUT)) : query;
        };
        const mac = value => createHmac('sha256', secret).update(value).digest('hex');
        const ticket = randomUUID();
        const { data, error } = await rpc('caissa_claim_resource_s004', {
            p_pool: pool, p_subject: mac(JSON.stringify(['admission:v1', pool, principal])),
            p_tag: mac('caissa-admission-key:v1'), p_ticket: ticket, p_rpm: rpm
        });
        if (error) return unavailable;
        if (data === 'rate') return { allowed: false, status: 429, retry: 60 };
        if (data === 'busy') return { allowed: false, status: 503, retry: 1 };
        if (data !== 'acquired') return unavailable;
        let done = false;
        return { allowed: true, async release() {
            if (done) return;
            done = true;
            try {
                const result = await rpc('caissa_release_resource_s004', { p_pool: pool, p_ticket: ticket });
                if (result.error) throw new Error('release failed');
            } catch {
                // Leave the lease charged until server expiry. Do not log arguments.
                console.warn('resource_admission_release_pending');
            }
        } };
    } catch {
        return unavailable;
    }
}

export function rejectResource(res, result) {
    res.setHeader('Retry-After', String(result.retry));
    const error = result.status === 429 ? 'RATE_LIMITED' : 'SERVICE_BUSY';
    return res.status(result.status).json({ success: false, error, retryAfter: result.retry });
}

export function createInferenceAdmissionController(limit = 1) {
  const maximum = Number.isSafeInteger(limit) && limit > 0 && limit <= 8 ? limit : 1;
  let active = 0;
  return Object.freeze({
    tryAcquire() {
      if (active >= maximum) return null;
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active = Math.max(0, active - 1);
      };
    },
    snapshot() { return Object.freeze({ active, limit: maximum }); }
  });
}
