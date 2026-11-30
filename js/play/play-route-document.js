import { PLAY_ROUTE_METADATA, playRouteCanonical } from './play-route-metadata.js';

const heading = document.getElementById('playRouteHeading');

function syncPlayRouteDocument() {
  const pathname = location.pathname.replace(/\/$/, '');
  const metadata = PLAY_ROUTE_METADATA[pathname];
  if (!metadata || !heading) return;

  const { mode, title, description, heading: headingText, intro } = metadata;
  const canonical = playRouteCanonical(pathname);
  document.title = title;
  document.querySelector('link[rel="canonical"]').href = canonical;
  for (const [keys, content] of [
    [['title', 'og:title', 'twitter:title'], title],
    [['description', 'og:description', 'twitter:description'], description],
    [['og:url', 'twitter:url'], canonical]
  ]) {
    for (const key of keys) {
      const meta = document.querySelector(`meta[name="${key}"], meta[property="${key}"]`);
      if (meta) meta.content = content;
    }
  }

  for (const [element, key, fallback] of [
    [heading.querySelector('h1'), `play.route.${mode}.heading`, headingText],
    [heading.querySelector('p'), `play.route.${mode}.intro`, intro]
  ]) {
    element.dataset.caissaI18n = key;
    element.textContent = window.CaissaI18n?.t(key, fallback) || fallback;
  }
}

syncPlayRouteDocument();
window.CaissaPlayRouteController?.subscribe(syncPlayRouteDocument);
