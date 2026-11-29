import { readFileSync } from 'node:fs';
import { hasEcoCode } from './_lib/eco-catalog-route.js';

const document = readFileSync(new URL('../eco.html', import.meta.url));

export default function handler(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    response.statusCode = 405;
    response.end();
    return;
  }
  if (!hasEcoCode(request.query?.code)) {
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('X-Robots-Tag', 'noindex, follow');
    response.statusCode = 404;
    response.end(request.method === 'HEAD' ? undefined : 'ECO code not found');
    return;
  }
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.statusCode = 200;
  response.end(request.method === 'HEAD' ? undefined : document);
}
