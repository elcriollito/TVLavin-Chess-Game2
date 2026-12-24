import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

test('PostgreSQL serializes competing link and unlink operations', async () => {
    // This test uses only the disposable HFX-003 database on loopback.
    const pool = new pg.Pool({
        host: '127.0.0.1', port: Number(process.env.CAISSA_HFX003_TEST_PORT || 45439),
        user: 'postgres', database: 'caissa_hfx003_final',
        statement_timeout: 5000
    });
    const marker = randomUUID().replaceAll('-', '');
    const users = [`user_A${marker}`, `user_B${marker}`];
    const lichessUser = `qa${marker}`;
    const link = user => pool.query(
        "select public.caissa_lichess_link_connection($1,$2,$2,'cipher','iv','tag',array['board:play'],null,'{}',0,clock_timestamp())",
        [user, lichessUser]
    );
    const begin = (owner, operation, version) => pool.query(
        'select public.caissa_lichess_begin_unlink($1,$2,repeat($3,64),repeat($4,64),$5)',
        [owner, operation, '1', '2', version]
    );
    try {
        const links = await Promise.allSettled(users.map(link));
        assert.equal(links.filter(result => result.status === 'fulfilled').length, 1);
        const rejectedLink = links.find(result => result.status === 'rejected');
        assert.equal(rejectedLink.reason.message, 'LICHESS_ACCOUNT_ALREADY_LINKED');
        const onlyLink = await pool.query('select clerk_user_id from public.caissa_lichess_connections where lichess_user_id = $1', [lichessUser]);
        assert.equal(onlyLink.rowCount, 1);
        const owner = onlyLink.rows[0].clerk_user_id;
        await pool.query(
            "update public.caissa_lichess_connections set board_mutation_until = clock_timestamp() + interval '1 minute' where clerk_user_id = $1",
            [owner]
        );
        await assert.rejects(begin(owner, randomUUID(), 1), { message: 'LICHESS_BOARD_OPERATION_PENDING' });
        await pool.query('update public.caissa_lichess_connections set board_mutation_until = null where clerk_user_id = $1', [owner]);
        const unlinks = await Promise.allSettled([randomUUID(), randomUUID()].map(id => begin(owner, id, 1)));
        assert.equal(unlinks.filter(result => result.status === 'fulfilled').length, 1);
        assert.equal(unlinks.find(result => result.status === 'rejected').reason.message, 'LICHESS_UNLINK_IN_PROGRESS');
    } finally {
        await pool.query('delete from public.caissa_lichess_connections where clerk_user_id = any($1)', [users]);
        await pool.end();
    }
});
