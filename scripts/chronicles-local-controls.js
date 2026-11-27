globalThis.CAISSA_CHRONICLES_LOCAL = Object.freeze({
    banner(data, { element, link }) {
        if (!data.fixture) return document.createDocumentFragment();
        const actions = element('nav', '', { class: 'chronicles-actions', 'aria-label': 'Local test accounts' }, [
            ...[['Ada', 'ada'], ['Bela', 'bela'], ['Anonymous', 'anonymous']].map(([label, id]) =>
                link(label, '/__chronicles/session/' + id)),
            link(data.revoked ? 'Restore sample permissions' : 'Revoke sample permissions', '/__chronicles/permissions')
        ]);
        return element('aside', '', { class: 'chronicles-notice' }, [
            element('strong', 'Local fixtures · synthetic events and accounts'), actions
        ]);
    },
    actions(row, { element, notice, showDaily }) {
        if (!row.canStart || row.lifecycle !== 'open' || !globalThis.CAISSA_DAILY_BETA) return [];
        const begin = element('button', 'Start lab tournament', { type: 'button', class: 'chronicles-button' });
        const feedback = notice('');
        begin.addEventListener('click', async () => {
            begin.disabled = true;
            try {
                await globalThis.CAISSA_DAILY_BETA.start(row.tournamentId);
                await showDaily();
            } catch (error) {
                feedback.textContent = error.message;
                begin.disabled = false;
            }
        });
        return [begin, feedback];
    },
    podiumRows: data => data.fixture ? data.fixturePodium : undefined,
    podiumNotice: data => data.fixturePodiumState === 'absent' ? 'No podium for this event.' : undefined
});
