import { PLAY_ROUTE_METADATA, playRouteCanonical } from '../../js/play/play-route-metadata.js';

export { PLAY_ROUTE_METADATA };

function replace(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, replacement) : html;
}

export function renderPlayRouteHeading(pathname) {
  const { mode, heading, intro } = PLAY_ROUTE_METADATA[pathname] || PLAY_ROUTE_METADATA['/play'];
  return `<header class="play-route-heading" id="playRouteHeading">
                <h1 class="caissa-simplified-shell__purpose" data-caissa-i18n="play.route.${mode}.heading">${heading}</h1>
                <p data-caissa-i18n="play.route.${mode}.intro">${intro}</p>
            </header>`;
}

export function applyPlayRouteMetadata(html, pathname) {
  const metadata = PLAY_ROUTE_METADATA[pathname] || PLAY_ROUTE_METADATA['/play'];
  const canonical = playRouteCanonical(pathname);
  let output = replace(String(html), /<title>[\s\S]*?<\/title>/i, `<title>${metadata.title}</title>`);
  const values = [
    [/meta name="title" content="[^"]*"/i, `meta name="title" content="${metadata.title}"`],
    [/meta name="description" content="[^"]*"/i, `meta name="description" content="${metadata.description}"`],
    [/meta property="og:title" content="[^"]*"/i, `meta property="og:title" content="${metadata.title}"`],
    [/meta property="og:description" content="[^"]*"/i, `meta property="og:description" content="${metadata.description}"`],
    [/meta property="og:url" content="[^"]*"/i, `meta property="og:url" content="${canonical}"`],
    [/meta name="twitter:title" content="[^"]*"/i, `meta name="twitter:title" content="${metadata.title}"`],
    [/meta name="twitter:description" content="[^"]*"/i, `meta name="twitter:description" content="${metadata.description}"`],
    [/meta name="twitter:url" content="[^"]*"/i, `meta name="twitter:url" content="${canonical}"`],
    [/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${canonical}">`]
  ];
  for (const [pattern, replacement] of values) output = replace(output, pattern, replacement);
  return replace(output, /<header class="play-route-heading" id="playRouteHeading">[\s\S]*?<\/header>/, renderPlayRouteHeading(pathname));
}
