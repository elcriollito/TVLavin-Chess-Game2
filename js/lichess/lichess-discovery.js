(async function installLichessEntry() {
    try {
        const response = await fetch('/api/lichess/connect?action=config', { cache: 'no-store' });
        if (!response.ok || (await response.json()).enabled !== true) return;
    } catch { return; }

    const template = document.querySelector('template[data-lichess-entry]');
    if (template) template.replaceWith(template.content.cloneNode(true));
    const card = document.querySelector('a.watch-card[href="/fics"]');
    if (card) {
        const link = card.cloneNode(true);
        link.href = '/lichess';
        link.querySelector('h3').textContent = 'Lichess Connect';
        link.querySelector('p').textContent = 'Play on the Lichess network.';
        card.after(link);
    }
    for (const sidebar of document.querySelectorAll('[data-caissa-sidebar-body]')) {
        const addLink = () => {
            const fics = sidebar.querySelector('a[data-nav-key="fics"]');
            if (!fics || sidebar.querySelector('a[data-nav-key="lichess"]')) return;
            const item = fics.parentElement.cloneNode(true);
            const link = item.querySelector('a');
            link.href = '/lichess';
            link.classList.remove('active');
            link.removeAttribute('aria-current');
            link.removeAttribute('data-caissa-i18n-aria-label');
            link.dataset.navKey = 'lichess';
            link.setAttribute('aria-label', 'Lichess Connect');
            const label = link.querySelector('.nav-label');
            label.removeAttribute('data-caissa-i18n');
            label.textContent = 'Lichess Connect';
            fics.parentElement.after(item);
        };
        new MutationObserver(addLink).observe(sidebar, { childList: true, subtree: true });
        addLink();
    }
})();
