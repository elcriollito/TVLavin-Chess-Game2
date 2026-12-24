((global) => {
  'use strict';

  const destinations = Object.freeze([
    Object.freeze({ id: 'play', route: '/play-hub' }),
    Object.freeze({ id: 'puzzles', route: '/puzzles' }),
    Object.freeze({ id: 'bots', route: '/play/bots' }),
    Object.freeze({ id: 'coach', route: '/play/coach' }),
    Object.freeze({ id: 'analyze', route: '/analyze' }),
    Object.freeze({ id: 'scanner', route: '/scanner' }),
    Object.freeze({ id: 'opening-explorer', route: '/opening-database' }),
    Object.freeze({ id: 'watch-games', route: '/watch/lichess-tv' }),
    Object.freeze({ id: 'settings', route: null })
  ]);
  const settingsCategories = Object.freeze([
    'account', 'board', 'appearance', 'engine-coach', 'language', 'notation', 'accessibility', 'advanced', 'faq'
  ]);

  global.CaissaMobileHome = Object.freeze({ destinations, settingsCategories });
  if (!global.document) return;

  const document = global.document;
  const home = document.querySelector('[data-mobile-home]');
  const mobileIntro = document.getElementById('mobile-home-intro');
  const heading = document.getElementById('home-title');
  const mobileViewport = global.matchMedia?.('(max-width: 720px)');
  if (mobileIntro && heading && mobileViewport) {
    const desktopText = heading.textContent;
    const desktopNext = heading.nextElementSibling;
    const placeHeading = () => {
      heading.textContent = mobileViewport.matches ? mobileIntro.textContent : desktopText;
      heading.classList.toggle('mobile-visually-hidden', mobileViewport.matches);
      mobileIntro.hidden = mobileViewport.matches;
      if (mobileViewport.matches) mobileIntro.after(heading);
      else desktopNext.before(heading);
    };
    placeHeading();
    mobileViewport.addEventListener('change', placeHeading);
  }
  const sheet = document.getElementById('mobile-settings');
  const list = sheet?.querySelector('[data-mobile-settings-list]');
  const title = sheet?.querySelector('#mobile-settings-title');
  const back = sheet?.querySelector('[data-mobile-settings-back]');
  const closeButton = sheet?.querySelector('[data-mobile-settings-close]');
  const panels = [...(sheet?.querySelectorAll('[data-mobile-settings-panel]') || [])];
  const localeSelect = sheet?.querySelector('[data-caissa-locale-select]');
  let settingsTrigger = null;

  if (!home || !sheet || !list || !title || !back || !closeButton) return;

  const faq = document.getElementById('faq');
  const faqPanel = panels.find(panel => panel.dataset.mobileSettingsPanel === 'faq');
  const faqNext = faq?.nextElementSibling;
  const faqButton = list.querySelector('[data-mobile-settings-view="faq"]');
  const card = sheet.querySelector('.mobile-sheet-card');
  let activeButton = null;

  function showCategories({ focus = false } = {}) {
    list.hidden = false;
    panels.forEach(panel => { panel.hidden = true; });
    back.hidden = true;
    title.textContent = 'Settings';
    if (focus) activeButton?.focus();
    activeButton = null;
  }

  function showCategory(button) {
    const category = button?.dataset.mobileSettingsView;
    if (!settingsCategories.includes(category)) return;
    const panel = panels.find(item => item.dataset.mobileSettingsPanel === category);
    if (!panel) return;
    activeButton = button;
    list.hidden = true;
    panels.forEach(item => { item.hidden = item !== panel; });
    back.hidden = false;
    title.textContent = button.querySelector('strong')?.textContent || 'Settings';
    card.scrollTop = 0;
    if (category === 'faq') back.focus({ preventScroll: true });
    else panel.querySelector('select, a, button')?.focus?.();
  }

  function openSettings(trigger) {
    settingsTrigger = trigger;
    showCategories();
    global.CaissaI18n?.apply?.(sheet);
    if (typeof sheet.showModal === 'function') sheet.showModal();
    else sheet.setAttribute('open', '');
    card.scrollTop = 0;
    closeButton.focus();
  }

  function closeSettings() {
    if (typeof sheet.close === 'function' && sheet.open) sheet.close();
    else {
      sheet.removeAttribute('open');
      settingsTrigger?.focus?.();
      settingsTrigger = null;
      showCategories();
    }
  }

  home.querySelectorAll('[data-mobile-settings-open]').forEach(trigger => {
    trigger.addEventListener('click', () => openSettings(trigger));
  });
  sheet.querySelectorAll('[data-mobile-settings-view]').forEach(button => {
    button.addEventListener('click', () => showCategory(button));
  });
  back.addEventListener('click', () => showCategories({ focus: true }));
  closeButton.addEventListener('click', closeSettings);
  sheet.addEventListener('click', event => {
    if (event.target === sheet) closeSettings();
  });
  sheet.addEventListener('close', () => {
    showCategories();
    settingsTrigger?.focus?.();
    settingsTrigger = null;
  });

  function selectLocale(event) {
    const nextLocale = event.currentTarget?.value;
    if (!nextLocale || !global.CaissaI18n?.setLocale) return;
    event.stopPropagation();
    global.CaissaI18n.setLocale(nextLocale);
  }

  // Native iOS pickers are more reliable with a listener on the control
  // itself than with document-only delegation from inside a modal dialog.
  localeSelect?.addEventListener('input', selectLocale);
  localeSelect?.addEventListener('change', selectLocale);

  // Move the same node so search handlers, IDs and answers stay in sync.
  function placeGuide() {
    if (!mobileViewport.matches && sheet.open) closeSettings();
    if (!faq || !faqPanel || !faqNext) return;
    if (mobileViewport.matches) faqPanel.append(faq);
    else faqNext.before(faq);
  }

  function openGuideLink() {
    if (!mobileViewport?.matches || !faqButton || global.location.hash !== '#faq') return;
    if (!sheet.open) openSettings(home.querySelector('[data-mobile-settings-open]'));
    showCategory(faqButton);
  }

  if (mobileViewport) {
    placeGuide();
    mobileViewport.addEventListener('change', placeGuide);
    global.addEventListener('hashchange', openGuideLink);
    openGuideLink();
  }
})(globalThis);
