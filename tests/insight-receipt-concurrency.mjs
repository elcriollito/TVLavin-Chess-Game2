// After account-control-postgres.sql with caissa_test_insight_receipts, disposable PG17 only.
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
test('Insights cutover preserves retries under concurrent calls', async t => {
    const env = process.env;
    assert.equal(env.PGHOST, '127.0.0.1');
    assert.equal(env.PGDATABASE, 'caissa_receipt_lab');
    assert.match(env.PGPORT || '', /^\d{4,5}$/);
    const pool = new pg.Pool({ host:'127.0.0.1', database:'caissa_receipt_lab',
        port:Number(env.PGPORT), max:12, statement_timeout:5000 });
    t.after(() => pool.end());
    const query = async (sql,args) => (await pool.query(sql,args)).rows;
    assert.equal((await query("show listen_addresses"))[0].listen_addresses,'127.0.0.1');
    assert.match((await query('show server_version'))[0].server_version,/^17\./);
    const owner = 'user_' + randomUUID().replaceAll('-','');
    const op = () => randomUUID().replace(/^(.{14})4/,'$1' + '8');
    const premium = op(), paid = op();
    await query('insert into public.users(clerk_id,credits,is_premium) values($1,6,true)',[owner]);
    const rpc = async (name, args) => {
        assert.equal(name,'consume_insight_receipted');
        try { return {data:await query('select * from public.consume_insight_receipted($1,$2)',
            [args.p_clerk_id,args.p_operation_id])}; } catch(error) { return {error}; }
    };
    t.mock.module('../api/_lib/auth.js',{namedExports:{setCorsHeaders:()=>true,
        verifyAuth:async()=>({authenticated:true,userId:owner}),respondAuthFailure:assert.fail}});
    t.mock.module('../api/_lib/supabase.js',{namedExports:{getSupabase:()=>({rpc})}});
    t.mock.module('../api/_lib/logger.js',{namedExports:{logAction:()=>{},logError:assert.fail}});
    t.mock.module('../api/_lib/rate-limit.js',{namedExports:{checkRateLimit:()=>({allowed:true})}});
    const {default:consume}=await import('../api/credits/consume.js');
    async function call(operationId,feature='insight_v3',expected=200){
        const res = {status(n){this.code=n;return this},json(body){this.body=body}};
        await consume({method:'POST',body:{feature,operationId}},res);
        assert.equal(res.code,expected);
        if(expected===200) assert.equal(res.body.operationId,operationId);
        return res.body;
    }
    for(const feature of ['insight','insight_v2','insight_v3']) await call(randomUUID(),feature,409);
    await call(premium,'insight_v2',409);
    await call('malformed','insight_v3',400);
    assert.equal((await call(premium)).consumed,0);
    await query('update public.users set is_premium=false where clerk_id=$1',[owner]);
    const burst = id => Promise.all(Array.from({length:32},()=>call(id)));
    const [free,charges] = await Promise.all([burst(premium),burst(paid)]);
    assert.ok(free.every(row=>row.replayed && row.consumed===0));
    assert.equal(charges.filter(row=>row.consumed===2 && !row.replayed).length,1);
    assert.equal(charges.filter(row=>row.consumed===0 && row.replayed).length,31);
    const [result]=await query('select credits,(select count(*)::int from public.credit_events where user_id=u.id) events from public.users u where clerk_id=$1',[owner]);
    assert.deepEqual(result,{credits:4,events:1});
});
