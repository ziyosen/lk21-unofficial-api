#!/usr/bin/env python3
"""tv13.lk21official.cc scraper — dibuat untuk dijalankan dari Railway.

Kenapa Railway: IP Railway bersih buat tv12/tv13 (tes Mus 2026-12-07 22:24 UTC:
tv12 302, tv13 200 dalam 0,04 dtk pakai curl + Chrome UA). Dari VM/gateway
kita tv13 403 Cloudflare, jadi script ini TIDAK memakai proxy apa pun —
egress langsung Railway. Nodriver hanya fallback kalau challenge muncul.

Cara pakai (di Railway, Python 3.10+):
    pip install requests            # wajib
    pip install nodriver            # opsional, hanya untuk fallback challenge
    python3 tv13_scraper.py probe
    python3 tv13_scraper.py listing https://tv13.lk21official.cc/series/terbaru/
    python3 tv13_scraper.py detail the-mentalist
    python3 tv13_scraper.py detail https://tv13.lk21official.cc/tv/the-mentalist/
    python3 tv13_scraper.py episode the-mentalist-season-7-episode-1-2008
    python3 tv13_scraper.py selftest   # tes parser offline (tanpa network)

Output: satu objek JSON ke stdout (atau --out file.json).
--dump-html file.html menyimpan HTML mentah buat iterasi parser.

Parser memakai stdlib html.parser saja (tanpa bs4) supaya gampang jalan di
mana saja. Strategi multi-lapis karena theme tv13 beda dari GMR lama:
detail/list dulu coba selector GMR (.gmr-moviedata, .gmr-listseries,
/eps/...), kalau tidak ketemu jatuh ke pola generik (semua anchor /tv/,
/series/, /eps/, #loadProviders, iframe embed).
"""
import argparse
import asyncio
import html as htmlmod
import json
import re
import sys
import time
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import requests

BASE_DEFAULT = "https://tv13.lk21official.cc"
TV12 = "https://tv12.lk21official.cc"
CHROME_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
)
EPS_RE = re.compile(r"-season-(\d+)-episode-(\d+)(?:-(\d{4}))?$", re.I)
EPS_RE_LOOSE = re.compile(r"season-(\d+)[^\d]+episode-(\d+)", re.I)
CARD_META_RE = re.compile(
    r"(?P<rating>\d+(?:\.\d+)?)\s+(?P<year>\d{4})\s+"
    r"(?:EPS\s*(?P<eps>\d+)\s+S\.(?P<season>\d+)|HD\s+(?P<dur>\d{2}:\d{2}))"
)


# ---------------------------------------------------------------- DOM mini
class Node:
    __slots__ = ("tag", "attrs", "children", "text", "parent")

    def __init__(self, tag, attrs, parent=None):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []
        self.text = ""
        self.parent = parent

    def cls(self):
        return self.attrs.get("class", "")

    def has_class(self, name):
        return name in self.cls().split()

    def class_contains(self, frag):
        return frag in self.cls()

    def get_text(self, sep=" "):
        parts = [self.text]
        for c in self.children:
            parts.append(c.get_text(sep))
        return sep.join(p for p in parts if p).strip()

    def find_all(self, tag=None, class_frag=None, attr=None, value_frag=None):
        out = []
        if (tag is None or self.tag == tag) and (
            class_frag is None or self.class_contains(class_frag)
        ) and (attr is None or value_frag in str(self.attrs.get(attr, ""))):
            out.append(self)
        for c in self.children:
            out.extend(c.find_all(tag, class_frag, attr, value_frag))
        return out

    def find(self, tag=None, class_frag=None, attr=None, value_frag=None):
        found = self.find_all(tag, class_frag, attr, value_frag)
        return found[0] if found else None

    def ancestors(self):
        node, out = self.parent, []
        while node is not None:
            out.append(node)
            node = node.parent
        return out


class TreeParser(HTMLParser):
    VOID = {"meta", "link", "img", "br", "hr", "input", "source"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root", {})
        self.current = self.root

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.current)
        self.current.children.append(node)
        if tag not in self.VOID:
            self.current = node

    def handle_endtag(self, tag):
        node = self.current
        while node is not None and node.tag != tag and node.parent is not None:
            node = node.parent
        if node is not None and node.parent is not None:
            self.current = node.parent

    def handle_data(self, data):
        if data.strip():
            self.current.text += data


def parse_dom(html_text):
    parser = TreeParser()
    parser.feed(html_text)
    return parser.root


def is_challenge(status, html_text):
    low = html_text.lower()
    return (
        status in (403, 503)
        or "just a moment" in low
        or "cf-challenge" in low
        or "challenges.cloudflare.com" in low
        or "<title>just a moment" in low
    )


def clean(s):
    return re.sub(r"\s+", " ", htmlmod.unescape(s or "")).strip()


# ---------------------------------------------------------------- fetch
def fetch_http(url, timeout=30):
    t0 = time.time()
    session = requests.Session()
    resp = session.get(
        url,
        headers={
            "User-Agent": CHROME_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        timeout=timeout,
        allow_redirects=True,
    )
    return {
        "html": resp.text,
        "status": resp.status_code,
        "url": resp.url,
        "elapsed": round(time.time() - t0, 2),
        "fetcher": "http",
    }


def fetch_nodriver(url, max_wait=120):
    """Fallback browser beneran (Chrome via CDP). Dipakai HANYA kalau HTTP
    kena challenge. Tanpa proxy — Railway egress langsung."""
    import nodriver as uc

    async def _run():
        t0 = time.time()
        browser = await uc.start(
            headless=True,
            browser_args=[
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--blink-settings=imagesEnabled=false",
                "--window-size=1280,900",
            ],
        )
        try:
            tab = await browser.get(url)
            cleared = False
            content = ""
            while time.time() - t0 < max_wait:
                try:
                    content = await tab.get_content()
                except Exception:
                    await asyncio.sleep(5)
                    continue
                if not is_challenge(200, content) and len(content) > 5000:
                    cleared = True
                    break
                await asyncio.sleep(5)
            content = await tab.get_content()
            return {
                "html": content,
                "status": 200 if cleared else 0,
                "url": tab.url,
                "elapsed": round(time.time() - t0, 2),
                "fetcher": "nodriver",
                "challenge_cleared": cleared,
            }
        finally:
            try:
                await browser.stop()
            except Exception:
                pass

    return asyncio.run(_run())


def fetch(url, allow_browser=True, browser_timeout=120):
    """HTTP dulu (cepat, terbukti 200 dari Railway); nodriver kalau challenge."""
    try:
        res = fetch_http(url)
    except requests.RequestException as exc:
        return {"html": "", "status": 0, "url": url, "elapsed": 0,
                "fetcher": "http", "error": str(exc)}
    if not is_challenge(res["status"], res["html"]):
        return res
    res["challenge"] = True
    if not allow_browser:
        return res
    try:
        return fetch_nodriver(url, max_wait=browser_timeout)
    except ImportError:
        res["browser_error"] = "nodriver belum terinstal: pip install nodriver"
        return res
    except Exception as exc:  # noqa: BLE001 - laporkan apa adanya
        res["browser_error"] = str(exc)
        return res


# ---------------------------------------------------------------- parsing
def all_anchors(root):
    out = []
    for a in root.find_all("a"):
        href = (a.attrs.get("href") or "").strip()
        if href:
            out.append((href, clean(a.get_text())))
    return out


def classify_links(root):
    """Hitung link per pola URL — buat laporan struktur theme (mode probe)."""
    buckets = {"tv": 0, "series": 0, "movie": 0, "film": 0, "eps": 0,
               "category": 0, "genre": 0, "country": 0, "other_internal": 0}
    samples = {k: [] for k in buckets}
    for href, text in all_anchors(root):
        path = urlparse(href).path
        key = None
        if re.search(r"/eps/", path):
            key = "eps"
        elif re.match(r"^/(tv|series)/", path):
            key = "tv" if path.startswith("/tv/") else "series"
        elif re.match(r"^/(movie|film)/", path):
            key = "movie" if path.startswith("/movie/") else "film"
        elif "/category/" in path or "/genre/" in path:
            key = "genre"
        elif "/country/" in path:
            key = "country"
        elif path.startswith("/") and len(path) > 1:
            key = "other_internal"
        if key:
            buckets[key] += 1
            if len(samples[key]) < 3:
                samples[key].append({"href": href, "text": text[:60]})
    return buckets, samples


def parse_listing(html_text, base):
    root = parse_dom(html_text)
    items, seen = [], set()
    for a in root.find_all("a"):
        href = (a.attrs.get("href") or "").strip()
        if not href:
            continue
        path = urlparse(urljoin(base, href)).path.rstrip("/")
        if not re.match(r"^/(tv|series|movie|film)/[^/]+$", path):
            continue
        slug = path.split("/")[-1]
        if slug in seen:
            continue
        title = clean(a.get_text())
        if not title or len(title) < 2:
            continue
        # Kartu: teks meta (rating/tahun/EPS/durasi/genre) ada di container kartu.
        container = a
        for anc in a.ancestors():
            if anc.tag in ("article", "div", "li") and (
                "item" in anc.cls() or "gmr" in anc.cls() or "movie" in anc.cls()
                or anc is a.parent
            ):
                container = anc
                break
        card_text = clean(container.get_text())
        m = CARD_META_RE.search(card_text)
        genres = []
        gm = re.search(
            r"(?:HD\s+\d{2}:\d{2}|S\.\d+)\s*\n?\s*([A-Z][A-Za-z,\s]+?)(?=\n|$)",
            card_text,
        )
        if not m:
            # Genre sering jadi baris sendiri setelah durasi/EPS.
            lines = [ln.strip() for ln in card_text.split("\n") if ln.strip()]
            for ln in lines:
                if re.match(r"^[A-Z][A-Za-z]+(, [A-Z][A-Za-z]+)+$", ln):
                    genres = [g.strip() for g in ln.split(",")]
                    break
        item = {
            "title": title,
            "slug": slug,
            "url": urljoin(base, href),
            "kind": "series" if ("EPS" in card_text or path.split("/")[1] in ("tv", "series")) else "movie",
            "rating": m.group("rating") if m else None,
            "year": m.group("year") if m else None,
            "eps": int(m.group("eps")) if m and m.group("eps") else None,
            "season": int(m.group("season")) if m and m.group("season") else None,
            "duration": m.group("dur") if m and m.group("dur") else None,
            "genres": genres,
        }
        seen.add(slug)
        items.append(item)
    return items


def parse_detail(html_text, slug, base):
    root = parse_dom(html_text)
    title_tag = clean(root.find("title").get_text()) if root.find("title") else ""
    if re.search(r"tidak ditemukan|not found", title_tag, re.I):
        raise ValueError(f"Series/film tidak ditemukan: {slug}")
    title = ""
    h1 = root.find("h1", "entry-title") or root.find("h1")
    if h1:
        title = clean(h1.get_text())
    if not title:
        title = title_tag.split("|")[0].split("-")[0].strip() or "N/A"
    image = None
    for meta in root.find_all("meta"):
        if meta.attrs.get("property") == "og:image":
            image = meta.attrs.get("content")
            break
    rating = "N/A"
    rv = root.find("span", None, "itemprop", "ratingValue")
    if rv:
        rating = clean(rv.get_text()) or "N/A"
    if rating == "N/A":
        rtxt = root.find(None, "gmr-rating-item")
        if rtxt:
            rm = re.search(r"[\d.]+", rtxt.get_text())
            if rm:
                rating = rm.group(0)
    info = {}
    for row in root.find_all(None, "gmr-moviedata"):
        strong = row.find("strong")
        label = clean(strong.get_text()).rstrip(":") if strong else ""
        if not label:
            continue
        links = [clean(a.get_text()) for a in row.find_all("a")]
        links = [x for x in links if x]
        teks = clean(row.get_text())
        if strong:
            teks = clean(teks.replace(clean(strong.get_text()), "", 1))
        info[label] = links if links else teks
    # Fallback meta generik: baris "Label: nilai" di teks detail.
    if not info:
        detail = root.find(None, None, "id", "movie-detail") or root.find(None, "gmr-moviedata")
        if detail is None:
            detail = root
        for line in clean(detail.get_text()).split("  "):
            mm = re.match(r"(Genre|Tahun|Negara|Rilis|Status|Direksi|Pemain)\s*:?\s*(.+)", line)
            if mm:
                info[mm.group(1)] = mm.group(2).strip()
    genres = info.get("Genre", "N/A")
    if isinstance(genres, list):
        genres = ", ".join(genres)
    country = info.get("Negara", "N/A")
    if isinstance(country, list):
        country = country[0] if country else "N/A"
    synopsis = "N/A"
    for p in (root.find(None, "entry-content-single") or root).find_all("p"):
        t = clean(p.get_text())
        if len(t) > 40 and not re.search(
            r"lk21|subtitle|streaming online|tanpa buffering|\bnonton\b|koleksi yang tersedia|diperbarui secara berkala",
            t, re.I,
        ):
            synopsis = t
            break
    if synopsis == "N/A":
        for meta in root.find_all("meta"):
            if meta.attrs.get("property") == "og:description":
                synopsis = clean(meta.attrs.get("content") or "") or "N/A"
                break
    episodes, seen = [], set()
    for href, _text in all_anchors(root):
        path = urlparse(urljoin(base, href)).path.rstrip("/")
        m = EPS_RE.search(path) or EPS_RE_LOOSE.search(path)
        if not m:
            continue
        slug_ep = path.split("/")[-1]
        if slug_ep in seen:
            continue
        seen.add(slug_ep)
        season, episode = int(m.group(1)), int(m.group(2))
        episodes.append({
            "label": slug_ep,
            "href": "/" + slug_ep,
            "season": season,
            "episode": episode,
            "judul": f"S{season} E{episode}",
        })
    episodes.sort(key=lambda e: (e["season"], e["episode"]))
    seasons = sorted({e["season"] for e in episodes})
    total_meta = info.get("Jumlah Episode")
    total_eps = len(episodes) or (
        int(re.sub(r"\D", "", str(total_meta))) if total_meta else None
    )
    return {
        "slug": slug,
        "title": title,
        "image": image,
        "rating": rating,
        "genres": genres,
        "stars": info.get("Pemain", []),
        "country": country,
        "terbaru": info.get("Tanggal Terakhir Mengudara", "N/A"),
        "seasons": [f"S.{s}" for s in seasons],
        "season_count": len(seasons),
        "total_eps": total_eps,
        "episodes": episodes,
        "episodes_by_season": {
            str(s): [e for e in episodes if e["season"] == s] for s in seasons
        },
        "votes": None,
        "directors": info.get("Direksi", []),
        "status": info.get("Status", "N/A"),
        "release": info.get("Rilis") or info.get("Tahun", "N/A"),
        "synopsis": synopsis,
    }


def parse_episode(html_text, slug, base):
    root = parse_dom(html_text)
    detail = root.find(None, None, "id", "movie-detail")
    scope = detail or root
    title = "N/A"
    bq = scope.find("blockquote")
    if bq:
        a = bq.find("a")
        if a:
            title = clean(a.get_text()) or "N/A"
    if title == "N/A":
        h1 = root.find("h1")
        title = clean(h1.get_text()) if h1 else "N/A"
    image = None
    img = scope.find("img")
    if img:
        image = img.attrs.get("src") or img.attrs.get("data-src")
    stream = []
    providers = root.find(None, None, "id", "loadProviders")
    if providers:
        for a in providers.find_all("a"):
            href = (a.attrs.get("href") or "").strip()
            if href:
                stream.append({"text": clean(a.get_text()), "href": href})
    if not stream:
        for iframe in root.find_all("iframe"):
            src = (iframe.attrs.get("src") or "").strip()
            if src and "about:" not in src:
                stream.append({"text": "iframe", "href": urljoin(base, src)})
    synopsis = "N/A"
    if bq:
        txt = clean(bq.get_text())
        if title != "N/A":
            txt = clean(txt.replace(title, "", 1))
        if len(txt) > 20:
            synopsis = txt
    return {
        "slug": slug,
        "title": title,
        "image": image,
        "status": "N/A",
        "quality": "N/A",
        "genres": "N/A",
        "synopsis": synopsis,
        "diterbitkan": "N/A",
        "stream": stream,
        "redirect_page": bool(re.search(
            r"dialihkan ke|nontondrama", clean(scope.get_text()), re.I)),
    }


# ---------------------------------------------------------------- CLI
def resolve_url(target, base, kinds=("tv", "series", "movie")):
    if target.startswith("http"):
        return target
    slug = target.strip().strip("/")
    if "/" in slug:  # sudah path lengkap, mis. eps/...
        return urljoin(base + "/", slug + "/")
    for kind in kinds:
        return urljoin(base + "/", f"{kind}/{slug}/")
    return urljoin(base + "/", slug + "/")


def run(mode, target, base, out=None, dump_html=None, allow_browser=True,
        browser_timeout=120):
    t0 = time.time()
    result = {"ok": True, "mode": mode, "base": base}
    if mode == "probe":
        url = target or base + "/"
        res = fetch(url, allow_browser, browser_timeout)
        result.update({
            "url": res["url"], "status": res["status"],
            "fetcher": res["fetcher"], "elapsed_s": res["elapsed"],
            "challenge": is_challenge(res["status"], res["html"]),
        })
        if res.get("error"):
            result.update({"ok": False, "error": res["error"]})
        elif res["html"]:
            root = parse_dom(res["html"])
            buckets, samples = classify_links(root)
            result["links"] = buckets
            result["link_samples"] = samples
            result["title"] = clean(root.find("title").get_text()) if root.find("title") else ""
            result["html_len"] = len(res["html"])
            result["cards_gmr"] = len(root.find_all(None, "gmr-moviedata"))
            if dump_html:
                with open(dump_html, "w") as f:
                    f.write(res["html"])
        if res.get("browser_error"):
            result["browser_error"] = res["browser_error"]
        return finish(result, out)
    if mode == "selftest":
        return finish(selftest(), out)
    if not target:
        return finish({"ok": False, "mode": mode,
                       "error": "target wajib: slug atau URL"}, out)
    if mode == "listing":
        url = target if target.startswith("http") else urljoin(base + "/", target.strip("/"))
    elif mode == "detail":
        url = resolve_url(target, base, kinds=("tv", "series"))
    elif mode == "episode":
        url = resolve_url(target, base, kinds=("eps",))
        if "/eps/" not in url:
            url = urljoin(base + "/", f"eps/{target.strip('/')}/")
    else:
        return finish({"ok": False, "error": f"mode tidak dikenal: {mode}"}, out)
    res = fetch(url, allow_browser, browser_timeout)
    result.update({"url": res["url"], "status": res["status"],
                   "fetcher": res["fetcher"], "elapsed_s": res["elapsed"],
                   "challenge": is_challenge(res["status"], res["html"])})
    if res.get("error"):
        return finish({**result, "ok": False, "error": res["error"]}, out)
    if dump_html:
        with open(dump_html, "w") as f:
            f.write(res["html"])
    try:
        if mode == "listing":
            result["data"] = parse_listing(res["html"], base)
            result["count"] = len(result["data"])
        elif mode == "detail":
            slug = urlparse(res["url"]).path.strip("/").split("/")[-1]
            result["data"] = parse_detail(res["html"], slug, base)
        elif mode == "episode":
            slug = urlparse(res["url"]).path.strip("/").split("/")[-1]
            result["data"] = parse_episode(res["html"], slug, base)
    except ValueError as exc:
        result.update({"ok": False, "error": str(exc)})
    if res.get("browser_error"):
        result["browser_error"] = res["browser_error"]
    result["total_s"] = round(time.time() - t0, 2)
    return finish(result, out)


def finish(result, out):
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if out:
        with open(out, "w") as f:
            f.write(text)
    print(text)
    return 0 if result.get("ok") else 1


# ---------------------------------------------------------------- selftest
SELFTEST_HTML = """
<html><head><title>The Mentalist - Lk21</title>
<meta property="og:image" content="https://img.example.com/poster.jpg">
<meta property="og:description" content="Nonton The Mentalist subtitle Indonesia."></head>
<body>
<div class="gmr-listseries">
<a href="/eps/the-mentalist-season-7-episode-1-2008/">S7 E1</a>
<a href="/eps/the-mentalist-season-7-episode-2-2008/">S7 E2</a>
<a href="/eps/the-mentalist-season-7-episode-1-2008/">S7 E1 duplikat</a>
</div>
<h1 class="entry-title">The Mentalist</h1>
<div class="gmr-moviedata"><strong>Genre:</strong> <a>Drama</a> <a>Mystery</a></div>
<div class="gmr-moviedata"><strong>Negara:</strong> <a>USA</a></div>
<div class="gmr-moviedata"><strong>Jumlah Episode:</strong> 12</div>
<div class="gmr-moviedata"><strong>Status:</strong> Completed</div>
<div class="entry-content-single"><p>Patrick Jane, seorang konsultan independen untuk Biro Investigasi California, membantu memecahkan kejahatan dengan kemampuan observasinya yang luar biasa.</p></div>
<div id="movie-detail"><blockquote><a>The Mentalist S7 E1</a> Sinopsis episode pertama musim ketujuh yang seru.</blockquote>
<ul id="loadProviders"><li><a href="https://embed.example.com/v/abc">Server VidCloud</a></li>
<li><a href="https://embed2.example.com/v/xyz">Server Upstream</a></li></ul></div>
<div class="gmr-item"><a href="/tv/the-mentalist/">The Mentalist</a> 8.1 2008 EPS 12 S.7 Drama, Mystery</div>
</body></html>
"""


def selftest():
    checks = []
    try:
        d = parse_detail(SELFTEST_HTML, "the-mentalist", BASE_DEFAULT)
        checks.append(("detail.title", d["title"] == "The Mentalist", d["title"]))
        checks.append(("detail.episodes", len(d["episodes"]) == 2, len(d["episodes"])))
        checks.append(("detail.ep1", d["episodes"][0]["season"] == 7 and d["episodes"][0]["episode"] == 1, d["episodes"][0]))
        checks.append(("detail.genres", d["genres"] == "Drama, Mystery", d["genres"]))
        checks.append(("detail.country", d["country"] == "USA", d["country"]))
        checks.append(("detail.synopsis", d["synopsis"].startswith("Patrick Jane"), d["synopsis"][:40]))
        e = parse_episode(SELFTEST_HTML, "the-mentalist-season-7-episode-1-2008", BASE_DEFAULT)
        checks.append(("episode.stream", len(e["stream"]) == 2, len(e["stream"])))
        checks.append(("episode.title", e["title"] == "The Mentalist S7 E1", e["title"]))
        items = parse_listing(SELFTEST_HTML, BASE_DEFAULT)
        checks.append(("listing.count>=1", len(items) >= 1, len(items)))
        checks.append(("listing.slug", items[0]["slug"] == "the-mentalist" if items else False, items[0]["slug"] if items else None))
        root = parse_dom(SELFTEST_HTML)
        buckets, _ = classify_links(root)
        checks.append(("classify.eps", buckets["eps"] == 3, buckets))
        checks.append(("challenge.detect", is_challenge(403, "<title>Just a moment...</title>"), True))
        checks.append(("challenge.clean", not is_challenge(200, "<html>hello</html>"), True))
    except Exception as exc:  # noqa: BLE001
        checks.append(("exception", False, str(exc)))
    failed = [c for c in checks if not c[1]]
    return {
        "ok": not failed,
        "mode": "selftest",
        "passed": len(checks) - len(failed),
        "total": len(checks),
        "checks": [{"name": n, "pass": bool(p), "value": str(v)[:120]} for n, p, v in checks],
    }


def main():
    ap = argparse.ArgumentParser(description="tv13 scraper (Railway)")
    ap.add_argument("mode", choices=["probe", "listing", "detail", "episode", "selftest"])
    ap.add_argument("target", nargs="?", default=None, help="slug atau URL")
    ap.add_argument("--base", default=BASE_DEFAULT)
    ap.add_argument("--out", default=None)
    ap.add_argument("--dump-html", default=None)
    ap.add_argument("--no-browser", action="store_true",
                    help="jangan pakai nodriver walau kena challenge")
    ap.add_argument("--browser-timeout", type=int, default=120)
    args = ap.parse_args()
    return run(args.mode, args.target, args.base.rstrip("/"), args.out,
               args.dump_html, not args.no_browser, args.browser_timeout)


if __name__ == "__main__":
    sys.exit(main())
