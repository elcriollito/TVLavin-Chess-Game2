import { getSupabaseServerKey, getSupabaseUrl } from './supabase.js';

const stagingUrl = 'https://aqizagaskicotorfpwfn.supabase.co';
const isolatedUrl = 'https://imtwlzicxaaqjyvrkdsv.supabase.co';
const testIssuer = 'https://cheerful-mantis-9523.clerk.accounts.dev';

export function insightsConfiguration(env = process.env) {
    const url = getSupabaseUrl(env);
    const requestedLab = env.CAISSA_INSIGHTS_QA === 'isolated';
    const preview = env.VERCEL_ENV === 'preview';
    const staging = url === stagingUrl;
    let serverKey = false;
    try { serverKey = Boolean(getSupabaseServerKey(env)); } catch { /* Wrong key class. */ }

    // Isolated test credentials must never enable writes to another project.
    // Some private Preview projects do not expose automatic system variables.
    const isolated = requestedLab && (!env.VERCEL_ENV || preview)
        && url === isolatedUrl && env.CAISSA_CLERK_ISSUER?.replace(/\/+$/, '') === testIssuer
        && String(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || '').startsWith('pk_test_')
        && Boolean(env.CLERK_JWT_KEY);
    const production = env.VERCEL_ENV === 'production' && url === 'https://jczauvkfkweuvdpurpem.supabase.co';
    const allowed = requestedLab || url === isolatedUrl ? isolated
        : preview ? staging : production || (!env.VERCEL_ENV && staging);
    return {
        authConfigured: Boolean(env.CLERK_JWT_KEY || env.CLERK_SECRET_KEY),
        storageConfigured: Boolean(url && serverKey && allowed),
        previewUsesStaging: preview || requestedLab ? staging : null
    };
}
