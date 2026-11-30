import fs from 'node:fs';
import { applyLegacyRouteMetadata, legacyRouteHeaders } from './_lib/legacy-route-metadata.js';

const shell = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

export default function handler(request, response) {
  const route = typeof request.query?.route === 'string' ? `/${request.query.route}` : '';
  const headers = legacyRouteHeaders(route);
  if (!headers) {
    response.statusCode = 404;
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.end('Not Found');
    return;
  }
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
  response.statusCode = 200;
  response.end(request.method === 'HEAD' ? undefined : applyLegacyRouteMetadata(shell, route));
}
