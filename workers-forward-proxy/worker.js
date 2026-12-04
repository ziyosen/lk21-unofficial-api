// Forward proxy MINIMAL untuk tes — allowlist ketat, BUKAN open proxy.
// Dipakai hanya untuk menguji apakah egress Cloudflare Workers (IP Cloudflare
// sendiri) bisa membuka 3 host yang hard-block dari server kita.
// Target diizinkan: layarkaca21.dad (+ subdomain tv1 dst — redirect 301 ke
// tv1.layarkaca21.dad), drakor.kita.mobi (+ *.drakor.kita.fit — redirect 302 ke
// web69_on_drakor.kita.fit), sankavollerei.web.id
// Kontrol: example.com (harus 200), lk21asia.com (harus 522 tembus, membuktikan
// proxy meneruskan apa adanya).
//
// Cara pakai: GET https://<worker>.workers.dev/?u=https://layarkaca21.dad/
// Meneruskan method/headers/body, mengembalikan status + body apa adanya.
// UA default: Chrome (beberapa host target memblokir UA non-browser — tv13
// terbukti 403 untuk UA curl, 200 untuk UA Chrome).

const ALLOWLIST = new Set([
  'layarkaca21.dad',
  'drakor.kita.mobi',
  'sankavollerei.web.id',
  'example.com',
  'lk21asia.com',
  // Mirror lk21 tambahan (Bos, 03:29 WIB 5 Des — "hajar semua"):
  'tv13.lk21official.cc',
  'lk21film.top',
  'lk21layarkacafilm.vip',
  'lk21-layarkaca21.fit',
  'indoxximovie.biz',
  'indoxxidlix.com',
  'nontonfilm21.biz',
]);

// Subdomain dari host yang sama pemiliknya (redirect target): tv1.layarkaca21.dad
// dan web69_on_drakor.kita.fit. Tanpa ini, mengikuti redirect lewat Worker 403.
// Catatan: host drakor memakai underscore (web69_on_drakor.kita.fit), jadi suffix
// yang cocok adalah .kita.fit — bukan .drakor.kita.fit.
const ALLOW_SUFFIXES = ['.layarkaca21.dad', '.kita.fit'];

function isAllowed(hostname) {
  if (ALLOWLIST.has(hostname)) return true;
  return ALLOW_SUFFIXES.some((s) => hostname.endsWith(s));
}

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export default {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (e) {
      return new Response('Worker error: ' + (e && e.message ? e.message : String(e)), { status: 500 });
    }
  },
};

async function handle(request) {
    const url = new URL(request.url);
    const target = url.searchParams.get('u');
    if (!target) {
      return new Response(
        'Usage: ?u=https://<allowed-host>/<path> — allowed: ' +
          [...ALLOWLIST].join(', '),
        { status: 400 },
      );
    }

    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return new Response('Invalid target URL', { status: 400 });
    }
    if (targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') {
      return new Response('Only http(s) allowed', { status: 400 });
    }
    if (!isAllowed(targetUrl.hostname)) {
      return new Response('Host not in allowlist: ' + targetUrl.hostname, {
        status: 403,
      });
    }

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.delete('cf-connecting-ip');
    headers.delete('cf-ipcountry');
    headers.delete('cf-ray');
    headers.delete('cf-visitor');
    headers.delete('x-forwarded-for');
    if (!headers.get('user-agent') || headers.get('user-agent').includes('curl')) {
      headers.set('user-agent', CHROME_UA);
    }

    let body = undefined;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      body = request.body;
    }

    let upstream;
    try {
      upstream = await fetch(targetUrl.toString(), {
        method: request.method,
        headers,
        body,
        redirect: 'manual',
      });
    } catch (e) {
      return new Response('Upstream fetch failed: ' + e.message, { status: 502 });
    }

    const resHeaders = new Headers(upstream.headers);
    resHeaders.delete('content-encoding');
    resHeaders.delete('content-length');
    resHeaders.set('x-proxy-via', 'cf-workers-test');

    return new Response(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
}
