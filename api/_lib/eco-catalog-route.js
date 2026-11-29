import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../../public/data/eco/eco_codes.json', import.meta.url), 'utf8'));
const codes = new Set(catalog.map(({ code }) => code));

export function hasEcoCode(code) {
  return typeof code === 'string' && codes.has(code.toUpperCase());
}

export function isEcoCatalogPath(pathname) {
  if (pathname === '/eco' || pathname === '/eco/') return true;
  const match = /^\/eco\/([A-E][0-9][0-9])\/?$/i.exec(pathname);
  return Boolean(match && hasEcoCode(match[1]));
}
