import { createServer } from 'node:http';
import { answerPremiumize } from './premiumize.mjs';
import { answer } from './tmdb.mjs';

const PORT = 8799;
createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);
  const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
  if (url.pathname.startsWith('/premiumize/')) {
    let text = '';
    for await (const chunk of request) text += chunk;
    return send(200, answerPremiumize(url.pathname.slice('/premiumize'.length), { ...Object.fromEntries(url.searchParams), 'items[]': url.searchParams.getAll('items[]'), ...Object.fromEntries(new URLSearchParams(text)) }));
  }
  const body = answer(url.pathname.replace(/^\/3/, ''), url.searchParams);
  send(body ? 200 : 404, body ?? { status_message: 'Not found' });
}).listen(PORT, '127.0.0.1', () => console.log(`Sample TMDB and Premiumize data on http://127.0.0.1:${PORT}. Not real API responses.`));
