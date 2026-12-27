import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHmac } from 'node:crypto';
import { insightsConfiguration } from '../api/_lib/insights-config.js';
import { environmentReady } from '../api/_lib/play-beta-policy.js';
import { createPlayBetaStore } from '../api/_lib/play-beta-store.js';
import { getSupabaseServerKey } from '../api/_lib/supabase.js';
import { sharedLimiterConfigured } from '../api/tablebase/shared-limiter.js';
import { createAccountControlHandlers } from '../api/_lib/account-control.js';

const key = () => randomBytes(32).toString('base64url');
const modern = () => ['sb','secret',key()].join('_');
const legacy = [Buffer.from('{"alg":"HS256"}'),Buffer.from('{"role":"service_role"}'),randomBytes(32)]
    .map(b => b.toString('base64url')).join('.');
const prod = {
    VERCEL_ENV:'production', SUPABASE_URL:'https://jczauvkfkweuvdpurpem.supabase.co',
    CAISSA_PLAY_V2_BETA_STAGE:'invite-only', CAISSA_PLAY_V2_SESSION_SECRET:key(),
    SUPABASE_SECRET_KEY:modern(), CAISSA_SUPABASE_KEY_MODE:'modern'
};
test('Insights accepts the server key with no legacy slot and preserves Preview fences', () => {
    const ok = change => insightsConfiguration({...prod,...change}).storageConfigured;
    assert.equal(ok({}), true);
    assert.equal(ok({VERCEL_ENV:'preview'}), false);
    assert.equal(ok({SUPABASE_URL:'https://other.invalid'}), false);
    assert.equal(ok({NEXT_PUBLIC_SUPABASE_URL:'https://other.invalid'}), false);
    assert.equal(ok({SUPABASE_SERVICE_ROLE_KEY:legacy,SUPABASE_SECRET_KEY:'bad'}), false);
});
test('invite-only Play and the shared limiter work with server-only credentials', () => {
    for (const ok of [environmentReady,sharedLimiterConfigured]) {
        assert.equal(ok(prod),true);
        assert.equal(ok({...prod,SUPABASE_URL:''}),false);
        assert.equal(ok({...prod,SUPABASE_SERVICE_ROLE_KEY:legacy,SUPABASE_SECRET_KEY:'invalid'}),false);
    }
    assert.equal(environmentReady({...prod, CAISSA_PLAY_V2_SESSION_SECRET:''}),false);
    assert.equal(environmentReady({...prod, CAISSA_PLAY_V2_BETA_STAGE:'disabled'}),false);
});
test('explicit modern mode and invalid slots never fall through to legacy', () => {
    const old={SUPABASE_SERVICE_ROLE_KEY:legacy};
    assert.equal(getSupabaseServerKey(old),legacy);
    assert.equal(getSupabaseServerKey({...old,...prod}),prod.SUPABASE_SECRET_KEY);
    for (const invalid of [{CAISSA_SUPABASE_KEY_MODE:'modern'}, {CAISSA_SUPABASE_KEY_MODE:'typo'},
        {SUPABASE_SECRET_KEY:'  '},{SUPABASE_SECRET_KEY:'sb_secret_'},{SUPABASE_SECRET_KEY:'sb_publishable_wrong'}]) {
        assert.throws(()=>getSupabaseServerKey({...old,...invalid}));
    }
});
test('invite request store does not expose the administration interface',()=>{
    assert.deepEqual(Object.keys(createPlayBetaStore({})).sort(),['feedback','program','redeem','revokeSession','session']);
});

const quota=key(), confirmation=key();
const base={CAISSA_ACCOUNT_CONTROL_MODE:'staging',CAISSA_IDENTITY_OWNERSHIP_MODE:'enforced',
    SUPABASE_URL:'https://aqizagaskicotorfpwfn.supabase.co',SUPABASE_SECRET_KEY:modern(),
    CAISSA_ACCOUNT_QUOTA_KEY:quota,CAISSA_ACCOUNT_CONFIRMATION_KEY:confirmation};
const signed=(secret,msg)=>createHmac('sha256',secret).update(msg).digest('hex');
async function call(change={},opts={}) {
    const calls=[],env={...base,...change};
    const db={rpc:async (name,p)=>{
        calls.push({name,p});
        if(name.startsWith('consume_')){
            if(opts.lost && calls.length===1)throw new Error('synthetic lost reply');
            return {data:opts.allowed!==false};
        }
        return {data:{operation_id:'ok',operation_status:'PREPARED'}};
    }};
    const api=createAccountControlHandlers({env,getSupabase:()=>db,
        verifyAuth:async()=>({authenticated:true,authority:'legacy_development',userId:opts.user||'A',
            sessionId:opts.session||'S',tokenId:'T',factorVerificationAge:[0,-1]}),
        verifyActiveClerkSession:async()=>({authenticated:true,ok:true}),
        resolveIdentityOwnership:async()=>({ok:true,userId:'owner',bindingId:'binding'})});
    const res={status(v){this.code=v;return this},setHeader(){},json(v){this.body=v;return this}};
    await api.summary({method:'GET',headers:{}},res);
    return {res,calls};
}
test('service and Clerk secret changes preserve both quota scopes and never disclose the subject',async()=>{
    const first=await call({SUPABASE_SERVICE_ROLE_KEY:legacy,CLERK_SECRET_KEY:key()});
    const last=await call({SUPABASE_SECRET_KEY:modern(),CLERK_SECRET_KEY:key()});
    for (const result of [first,last]){
        assert.equal(result.res.code,200);
        assert.deepEqual(result.calls.slice(0,2).map(c=>c.p.p_scope_hash),[
            signed(quota,'account-control-session:A:S'),signed(quota,'account-control:A')]);
        for (const {name,p} of result.calls.slice(0,2)){
            assert.equal(name,'consume_caissa_account_control_rate_limit_v2');
            assert.ok(!Object.values(p).some(x=>[quota,confirmation,legacy,'A','S'].includes(x)));
        }
    }
});
test('bridge provides exact previous v1 HMACs without duplicating consumption',async()=>{
    const r=await call({SUPABASE_SERVICE_ROLE_KEY:legacy,CAISSA_ACCOUNT_QUOTA_PREVIOUS_KEY:legacy});
    assert.equal(r.res.code,200);
    assert.equal(r.calls.length,3);
    assert.equal(r.calls[0].p.p_previous_hash,signed(legacy,'account-control-session:A:S'));
    assert.equal(r.calls[1].p.p_previous_hash,signed(legacy,'account-control:A'));
    assert.notEqual(r.calls[0].p.p_request_id,r.calls[1].p.p_request_id);
    assert.equal((await call({}, {allowed:false})).res.code,429);
});
test('dedicated secrets are paired, distinct, and never replaced with Clerk credentials',async()=>{
    for(const change of [{CAISSA_ACCOUNT_QUOTA_KEY:''},{CAISSA_ACCOUNT_CONFIRMATION_KEY:undefined},
        {CAISSA_ACCOUNT_QUOTA_KEY:confirmation},{CAISSA_ACCOUNT_QUOTA_PREVIOUS_KEY:quota},
        {CAISSA_ACCOUNT_QUOTA_PREVIOUS_KEY:'bad'}, {CAISSA_ACCOUNT_QUOTA_KEY:undefined,CAISSA_ACCOUNT_CONFIRMATION_KEY:undefined}]){
        const r=await call({CLERK_SECRET_KEY:key(),...change});
        assert.equal(r.res.code,503);
        assert.equal(r.calls.length,0);
    }
});
test('ambiguous transport retry reuses a server admission ID. Separate requests never share one',async()=>{
    const {calls,res}=await call({}, {lost:true});
    assert.equal(res.code,200);
    assert.deepEqual(calls[0],calls[1]);
    assert.notEqual(calls[0].p.p_request_id,(await call()).calls[0].p.p_request_id);
});
test('account and session quota isolation withstands session and identity changes',async()=>{
    const [a,b,c]=await Promise.all([call(),call({},{user:'B'}),call({},{session:'T'})]);
    for(const r of [a,b,c])assert.equal(r.res.code,200);
    assert.notEqual(a.calls[0].p.p_scope_hash,c.calls[0].p.p_scope_hash);
    assert.equal(a.calls[1].p.p_scope_hash,c.calls[1].p.p_scope_hash);
    assert.notEqual(a.calls[1].p.p_scope_hash,b.calls[1].p.p_scope_hash);
});
