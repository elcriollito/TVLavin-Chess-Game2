import catalog from '../../public/data/eco/eco_codes.json' with { type: 'json' };

const codes = new Set(catalog.map(({ code }) => code));

export function isEcoCatalogPath(pathname) {
  if (pathname === '/eco' || pathname === '/eco/') return true;
  const match = /^\/eco\/([A-E][0-9][0-9])\/?$/i.exec(pathname);
  return Boolean(match && codes.has(match[1].toUpperCase()));
}
