import http from 'node:http';
import { createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';

const secret = process.env.RELAY_KEY;
if (!secret || secret.length < 24) throw Error('Set RELAY_KEY to at least 24 characters.');
const key = createHash('sha256').update(secret).digest();
const allowed = new Set((process.env.STREAM_ORIGINS || '').split(',').filter(Boolean).map(value => {
  const url = new URL(value.trim());
  if (!/^https?:$/.test(url.protocol) || url.href !== url.origin + '/') throw Error('STREAM_ORIGINS requires HTTP(S) origins without paths.');
  return url.origin;
}));
if (!allowed.size) throw Error('Set STREAM_ORIGINS to your stream provider origins.');
const site = process.env.PLAYER_ORIGIN || 'https://kolomiiets-yosyp.github.io';
const maximumPlaylist = 2500000;
function failure(status, message) { return Object.assign(Error(message), { status }); }
function checkUrl(value) {
  const url = new URL(value);
  if (!allowed.has(url.origin) || url.username || url.password) throw failure(403, 'Stream origin is not enabled on this relay.');
  return url;
}
// Native TV video elements cannot attach a custom header to segment requests.
function ticket(url, kind) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const payload = JSON.stringify([url, kind, Date.now() + 24 * 3600000]);
  const data = Buffer.concat([iv, cipher.update(payload, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return '/media/' + data.toString('base64url');
}
function readTicket(path) {
  try {
    const data = Buffer.from(path.slice(7), 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(-16));
    const [url, kind, end] = JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]));
    if (Date.now() >= end) throw Error();
    return { url, kind };
  } catch { throw failure(403, 'Playback link expired or invalid. Select the channel again.'); }
}
function rewriteManifest(text, base) {
  const links = new Map();
  function media(ref) {
    if (!ref || /^data:/i.test(ref)) return ref;
    const url = new URL(ref, base).href;
    if (!links.has(url)) links.set(url, ticket(url, 'media'));
    return links.get(url);
  }
  return text.split(/\r?\n/).map(line => {
    if (!line.trim()) return line;
    if (!line.startsWith('#')) return media(line.trim());
    if (!line.startsWith('#EXT-X-')) return line;
    return line.replace(/([:,](?:SERVER-)?URI=)"([^"]+)"/g, (_, prefix, ref) => prefix + '"' + media(ref) + '"');
  }).join('\n');
}
async function upstream(value, range, signal) {
  let url = checkUrl(value);
  for (let count = 0; count <= 5; count++) {
    const headers = { 'Accept-Encoding': 'identity' };
    if (range) headers.Range = range;
    const r = await fetch(url, { signal, redirect: 'manual', headers });
    if (![301, 302, 303, 307, 308].includes(r.status)) return r;
    await r.body?.cancel();
    if (!r.headers.has('location')) break;
    url = checkUrl(new URL(r.headers.get('location'), url));
  }
  throw failure(502, 'Stream redirect failed.');
}
async function serveMedia(req, res, path, signal) {
  const { url, kind } = readTicket(path);
  const r = await upstream(url, req.headers.range, signal);
  if (!r.ok || !r.body) throw failure(r.status >= 400 ? r.status : 502, 'Stream provider returned HTTP ' + r.status + '.');
  const mime = (r.headers.get('content-type') || '').split(';')[0];
  const reader = r.body[Symbol.asyncIterator]();
  // Some IPTV servers return a playlist as application/octet-stream without a suffix.
  const chunks = [];
  let size = 0;
  while (size < 10) {
    const { value, done } = await reader.next();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  const isManifest = Buffer.concat(chunks).toString('utf8', 0, 10).replace(/^\uFEFF/, '').startsWith('#EXTM3U');
  if (kind === 'playlist' || isManifest || /mpegurl/i.test(mime)) {
    for await (const chunk of reader) {
      size += chunk.length;
      if (size > maximumPlaylist) throw failure(413, 'Playlist exceeds the size limit.');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
    if (kind === 'media' && !text.startsWith('#EXTM3U')) throw failure(502, 'Invalid HLS playlist.');
    res.setHeader('Content-Type', kind === 'playlist' ? 'text/plain; charset=utf-8' : 'application/vnd.apple.mpegurl');
    res.end(kind === 'playlist' ? text : rewriteManifest(text, r.url));
    return;
  }
  res.statusCode = r.status;
  res.setHeader('Content-Type', /^(video|audio)\//i.test(mime) ? mime : 'application/octet-stream');
  for (const header of ['content-range', 'accept-ranges', 'content-length']) {
    if (r.headers.has(header) && !r.headers.has('content-encoding')) res.setHeader(header, r.headers.get(header));
  }
  if (req.method === 'HEAD') { res.end(); return; }
  async function write(chunk) {
    if (!res.write(chunk)) await once(res, 'drain', { signal });
  }
  for (const chunk of chunks) await write(chunk);
  for await (const chunk of reader) await write(chunk);
  res.end();
}
const server = http.createServer(async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const startupTimer = setTimeout(() => { if (!res.headersSent) controller.abort(); }, 30000);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Access-Control-Allow-Origin', site);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges');
  try {
    const path = req.url.split('?')[0];
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
      res.writeHead(204).end();
    } else if (req.method === 'GET' && path === '/health') {
      res.end('TVNova relay ready');
    } else if (req.method === 'POST' && path === '/open') {
      const provided = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (!timingSafeEqual(createHash('sha256').update(provided).digest(), key)) throw failure(401, 'Check the relay key in TVNova Settings.');
      let size = 0;
      const body = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) throw failure(413, 'Stream address too long.');
        body.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(body)); } catch { throw failure(400, 'Invalid request.'); }
      const url = checkUrl(input.url);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ path: ticket(url.href, input.kind === 'playlist' ? 'playlist' : 'media') }));
    } else if (['GET', 'HEAD'].includes(req.method) && path.startsWith('/media/')) {
      await serveMedia(req, res, path, controller.signal);
    } else throw failure(404, 'Not found.');
  } catch (error) {
    if (res.headersSent) res.destroy();
    else {
      res.statusCode = error.status || 502;
      res.end(error.status ? error.message : 'Relay could not reach or read the stream.');
    }
  } finally { clearTimeout(startupTimer); controller.abort(); }
});
server.listen(Number(process.env.PORT || 8080), process.env.HOST || '0.0.0.0');
