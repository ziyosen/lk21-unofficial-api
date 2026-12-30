/* ================= CONFIG ================= */
const API = '/api'; /* proxy server UI untuk play/stream/detail: token hanya di server, tidak pernah ke browser */
const API_CATALOG = 'https://zona-api-production-7f0ad9b7.up.railway.app'; /* katalog langsung ke domain API seperti kemarin; tanpa token */
const NAV = [
  {id:'home',    label:'Beranda'},
  {id:'series',  label:'Series'},
  {id:'genre',   label:'Genre'},
  {id:'country', label:'Negara'},
  {id:'year',    label:'Tahun'},
];
const PLACE='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="270" viewBox="0 0 180 270"><rect width="100%" height="100%" fill="#20202a"/><g fill="none" stroke="#555562" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" transform="translate(52 91) scale(3.2)"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M8 5v4M16 5v4M10.5 12l4 2.5-4 2.5z" fill="#555562" stroke="none"/></g><text x="50%" y="66%" fill="#555562" text-anchor="middle" font-size="15" font-family="sans-serif">No Poster</text></svg>');
let curState={kind:'home'};

/* ================= HELPERS ================= */
function esc(s){return String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]))}
/* Untuk nilai di dalam string JS berkutip tunggal pada onclick: entity HTML
   ter-decode sebelum JS jalan, jadi kutip/backslash harus dibuang, bukan di-escape. */
function sq(s){return esc(String(s??'').replace(/['"\\]/g,''))}
function img(m){const u=m.images||m.image;if(u&&u!=='N/A'&&u.startsWith('/'))return esc(u);return PLACE}
function yr(m){return m.year&&m.year!=='N/A'?esc(m.year):''}
function rt(m){if(!m.rating||m.rating==='N/A'||m.rating==='0')return '';const v=parseFloat(m.rating);return isFinite(v)?v.toFixed(1):esc(m.rating)}
/* Katalog: langsung domain API + cache memori 5 menit + dedupe request
   bersamaan. Play/stream/detail: tetap proxy /api (token di server). */
const jgetCache=new Map();
function isPlayPath(u){return /\/(play|stream)(\?|$)/.test(u)||/^\/series\/[^/?]+\/?(\?|$)/.test(u)&&!/^\/series\/(maraton-drakor|genres|countries|years|latest|featured|updated|genre\/|country\/|year\/)/.test(u)}
async function jget(u){
  const play=isPlayPath(u);
  if(!play){
    const hit=jgetCache.get(u);
    if(hit&&hit.promise)return hit.promise;
    if(hit&&hit.val!==undefined&&Date.now()-hit.ts<300000)return hit.val;
  }
  const job=(async()=>{
    const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
    try{const r=await fetch((play?API:API_CATALOG)+u,{signal:c.signal});if(!r.ok)throw new Error('HTTP '+r.status);return await r.json()}
    catch(e){if(e&&e.name==='AbortError')throw new Error('waktu habis (30 detik)');throw e}finally{clearTimeout(t)}
  })();
  if(!play){
    jgetCache.set(u,{ts:Date.now(),promise:job});
    job.then(val=>jgetCache.set(u,{ts:Date.now(),val}),()=>jgetCache.delete(u));
  }
  return job;
}
async function jget50(base,startPage){
  const start=Math.max(1,startPage||1);
  /* 5 halaman paralel (12/halaman = 60, dedup lalu potong 50): berurutan
     terukur ~11 dtk dingin, paralel satu ronde ~3-6 dtk. Isi tetap 50. */
  const pages=await Promise.all([0,1,2,3,4].map(i=>jget(base+'?page='+(start+i)).catch(()=>({results:[]}))));
  const seen=new Set();const results=[];
  for(const d of pages)for(const m of (d.results||[])){if(m&&m.slug&&!seen.has(m.slug)){seen.add(m.slug);results.push(m);}}
  let page=start+4;
  const total=pages[0].total_pages||1;
  while(results.length<50&&page<start+9&&page<total){
    page++;
    const d=await jget(base+'?page='+page).catch(()=>({results:[]}));
    for(const m of (d.results||[])){if(m&&m.slug&&!seen.has(m.slug)){seen.add(m.slug);results.push(m);}}
    if(!(d.results||[]).length)break;
  }
  return {results:results.slice(0,50),total_pages:total};
}
function skel(n){return Array.from({length:n}).map(()=>`<div class="skcard"><div class="pw sk"></div><div class="sk" style="height:12px;margin-top:8px;width:80%"></div></div>`).join('')}
const ICO = {
  star:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"/></svg>',
  download:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11m0 0 4.2-4.2M12 14 7.8 9.8"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
  share:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="12" r="2.5"/><circle cx="17.5" cy="5.5" r="2.5"/><circle cx="17.5" cy="18.5" r="2.5"/><path d="m8.2 10.8 7-4M8.2 13.2l7 4"/></svg>',
  bookmark:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>',
  check:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg>',
  close:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>',
  users:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.8 20c.7-3.2 3-5 6.2-5s5.5 1.8 6.2 5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.4c2 .5 3.3 2 3.8 4.6"/></svg>',
  clapper:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3.5 4.5 20 3l.6 4L4 8.5z"/><path d="m8 4 2 4M13 3.6l2 4M18 3.2l2 4"/></svg>',
  monitorPlay:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M10 8.5v4l4-2z" fill="currentColor" stroke="none"/><path d="M9 21h6M12 17v4"/></svg>'
};

/* ================= CARD ================= */
function card(m,rank){
  return `<div class="mcard" role="button" tabindex="0" aria-label="Buka detail ${esc(m.title)}" onclick="openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')" onmouseenter="warmPlay('${sq(m.slug)}')" onfocus="warmPlay('${sq(m.slug)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')}">
    <div class="pw">
      ${rank?`<span class="bdg n">${rank}</span>`:''}
      <img loading="lazy" decoding="async" width="172" height="258" alt="${esc(m.title)}" src="${img(m)}" onerror="this.onerror=null;this.src='${PLACE}'">
      ${rt(m)?`<span class="bdg r">${ICO.star}${rt(m)}</span>`:''}
      ${m.adult?'<span class="bdg adult">18+</span>':(m.quality&&m.quality!=='N/A'?`<span class="bdg q">${esc(m.quality)}</span>`:'')}
      <div class="hovplay"><div class="pb"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></div></div>
    </div>
    <div class="htxt"><h3>${esc(m.title)}</h3><p>${[yr(m),esc(Array.isArray(m.genre)?m.genre.join(', '):m.genre)].filter(Boolean).join(' · ')||'&nbsp;'}</p></div>
  </div>`;
}

/* ================= HOME ================= */
/* Baris di Home — sesuai arahan pemilik. base = endpoint tanpa ?page, SEMUA membuka grid penuh endpoint itu.
   Catatan teknis buat Hermes: API belum punya endpoint khusus "series unggulan/update", jadi
   UNGGULAN memakai /series/featured dan UPDATE memakai /series/updated; tiap section diisi 50 poster. */
const ROWS = [
  {title:'Film Terbaru',    base:'/movies/latest'},
  {title:'Maraton Drakor',  base:'/series/maraton-drakor'},
  {title:'SERIES UNGGULAN', base:'/series/featured', rank:true},
  {title:'SERIES UPDATE',   base:'/series/updated'},
  {title:'Romance Terbaru', base:'/movies/genre/romance'},
  {title:'Horror Terbaru',  base:'/movies/genre/horror'},
];
let heroList=[], heroI=0;

async function viewHome(){
  setNav('home');
  const v=document.getElementById('view');
  v.innerHTML=`<div class="hero"><div class="hero-bg"></div><div class="hero-vig"></div><div class="hero-in"><div class="spin"></div></div></div>`;
  try{
    const d=await jget(ROWS[0].base+'?page=1');
    heroList=(d.results||[]).slice(0,5);
    renderHero(); buildRows(d);
  }catch(e){
    v.innerHTML=`<div class="pagehead"><h1>Ups, ada kendala</h1><p>Gagal memuat: ${esc(e.message)} — coba refresh.</p></div>`;
  }
}
/* Meta hero (rating/tahun/kualitas/durasi/genre) — satu sumber, dipakai
   renderHero + setHero supaya rotasi hero tidak meninggalkan meta basi.
   Kualitas/durasi 'N/A' tidak ditampilkan (dulu pill 'N/A' ikut tampil). */
function heroMeta(m){
  return `${rt(m)?`<span class="rating-ico" style="color:var(--gold)">${ICO.star}${rt(m)}</span>`:''}`
    + `${yr(m)?`<span>${yr(m)}</span>`:''}`
    + `${m.quality&&m.quality!=='N/A'?`<span class="pill hd">${esc(m.quality)}</span>`:''}`
    + `${m.duration&&m.duration!=='N/A'?`<span>${esc(m.duration)}</span>`:''}`
    + `<span class="dot"></span><span>${esc(m.genre||'Film')}</span>`;
}
function renderHero(){
  const v=document.getElementById('view');
  const m=heroList[heroI%heroList.length]||{};
  v.innerHTML=`
  <div class="hero">
    <div class="hero-bg"><img fetchpriority="high" decoding="async" src="${img(m)}" alt="" onerror="this.onerror=null;this.src='${PLACE}'"></div>
    <div class="hero-vig"></div>
    <div class="hero-in">
      <div class="hero-poster"><img width="210" height="315" decoding="async" src="${img(m)}" onerror="this.onerror=null;this.src='${PLACE}'"></div>
      <div class="hero-txt">
        <div class="hero-tag">Zona Cinema Original · Trending</div>
        <h1>${esc(m.title)||'Memuat...'}</h1>
        <div class="hero-meta">${heroMeta(m)}</div>
        <div class="hero-syn">${esc((m.synopsis&&m.synopsis!=='N/A')?m.synopsis:'Klik putar untuk mulai menonton. Ribuan film & series siap ditonton langsung di Zona Cinema.')}</div>
        <div class="hero-btns">
          <button class="btn-play" onclick="openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')"><svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> Putar</button>
          <button class="btn-info" onclick="openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')">ⓘ Info Selengkapnya</button>
        </div>
        <div class="hero-dots" id="heroDots">${heroList.map((_,i)=>`<button class="hd${i===heroI%heroList.length?' on':''}" aria-label="Sorotan ${i+1}" onclick="setHero(${i})"></button>`).join('')}</div>
      </div>
    </div>
  </div>
  <div id="rows"></div>`;
}
function buildRows(firstData){
  const c=document.getElementById('rows');
  if(!c) return;
  c.innerHTML=ROWS.map((r,i)=>`
    <div class="row">
      <div class="row-h"><h2>${r.title}</h2><button class="more" onclick="goCat('${r.base}','${esc(r.title)}',1)" aria-label="Lihat semua ${esc(r.title)}">SEMUA</button></div>
      <div class="wrap-scroll">
        <div class="nav-arrow l" aria-label="Geser kiri" onclick="scrollRow(${i},-1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 18l-6-6 6-6"/></svg></div>
        <div class="scroll" id="row-${i}">${skel(7)}</div>
        <div class="nav-arrow r" aria-label="Geser kanan" onclick="scrollRow(${i},1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 6l6 6-6 6"/></svg></div>
      </div>
    </div>`).join('');
  ROWS.forEach(async (r,i)=>{
    try{
      const d=(i===0&&firstData)?firstData:await jget(r.base+'?page=1');
      const el=document.getElementById('row-'+i);
      if(el) el.innerHTML=(d.results||[]).slice(0,50).map((m,j)=>card(m,r.rank?j+1:0)).join('');
    }catch(e){
      const el=document.getElementById('row-'+i);
      if(el) el.innerHTML=`<div style="color:#6a6a78;font-size:13px;padding:20px 4px">Gagal memuat (${esc(e.message)})</div>`;
    }
  });
}
function scrollRow(i,dir){const el=document.getElementById('row-'+i);if(el)el.scrollBy({left:dir*(el.clientWidth*0.8),behavior:'smooth'})}

/* ================= CATEGORY GRID =================
   Pagination v2 (17 Des 2026, arahan pemilik): API total_pages bisa ribuan dan
   hasil per page ratusan. UI menampilkan pager penuh (1..20+ dengan
   ellipsis, prev/next) dan render lokal 50 kartu per
   sub-page supaya DOM ringan. */
const PAGE_RENDER=50;
let catCache={key:'',results:[],total:1};
function buildPageItems(current,total,isMobile){
  if(total<=1) return [1];
  if(isMobile){
    if(total<=5) return Array.from({length:total},(_,i)=>i+1);
    if(current<=3) return [1,2,3,"...",total];
    if(current>=total-2) return [1,"...",total-2,total-1,total];
    return [1,"...",current,"...",total];
  }
  if(total<=7) return Array.from({length:total},(_,i)=>i+1);
  if(current<=4) return [1,2,3,4,5,"...",total];
  if(current>=total-3) return [1,"...",total-4,total-3,total-2,total-1,total];
  return [1,"...",current-1,current,current+1,"...",total];
}
function pagerHTML(page,tp){
  if(tp<=1) return '';
  const isMobile=window.matchMedia('(max-width: 639px)').matches;
  const items=buildPageItems(page,tp,isMobile);
  const btns=items.map(n=>n==="..."
    ? '<span class="zc-pg-ellipsis" aria-hidden="true">…</span>'
    : `<button type="button" class="zc-pg-btn" ${n===page?'aria-current="page"':''} onclick="goCatPageTo(${n})" aria-label="Halaman ${n}">${n}</button>`).join('');
  return `<nav class="zc-pg" aria-label="Navigasi halaman">
    <div class="zc-pg-pages">
      <button type="button" class="zc-pg-btn" ${page<=1?'disabled':''} onclick="goCatPageTo(${page-1})" aria-label="Halaman sebelumnya">‹</button>
      ${btns}
      <button type="button" class="zc-pg-btn" ${page>=tp?'disabled':''} onclick="goCatPageTo(${page+1})" aria-label="Halaman berikutnya">›</button>
    </div>
    <div class="zc-pg-meta">
      <span class="zc-pg-info">Hal ${page} / ${tp}</span>
    </div>
  </nav>`;
}
// Re-render pager saat melewati breakpoint mobile/desktop
let pgMobileState=window.matchMedia('(max-width: 639px)').matches;
window.matchMedia('(max-width: 639px)').addEventListener('change',e=>{
  if(e.matches===pgMobileState) return; pgMobileState=e.matches;
  const old=document.querySelector('.zc-pg');
  if(old&&curState.kind==='cat') old.outerHTML=pagerHTML(curState.page,catCache.total);
});
function renderCatGrid(){
  const {results:r,total:tp}=catCache;
  const subTotal=Math.max(1,Math.ceil(r.length/PAGE_RENDER));
  curState.sub=Math.min(Math.max(1,curState.sub||1),subTotal);
  const slice=r.slice((curState.sub-1)*PAGE_RENDER,curState.sub*PAGE_RENDER);
  const g=document.getElementById('catGrid'), sp=document.getElementById('subPager');
  if(g) g.innerHTML=slice.length?slice.map(m=>card(m)).join(''):'<div class="empty">Belum ada data</div>';
  if(sp) sp.innerHTML=subTotal>1?`<div class="subpager"><button ${curState.sub<=1?'disabled':''} onclick="goCatSub(-1)">‹ Sebelumnya</button><span>Halaman ${curState.sub} / ${subTotal} · ${r.length} judul</span><button ${curState.sub>=subTotal?'disabled':''} onclick="goCatSub(1)">Berikutnya ›</button></div>`:'';
}
function goCatSub(d){curState.sub=(curState.sub||1)+d;renderCatGrid();window.scrollTo({top:0,behavior:'smooth'})}
function goCatPageTo(page){
  if(curState.kind!=='cat') return;
  goCat(curState.url,curState.title,Math.max(1,page));
}
async function goCat(url,title,page){
  curState={kind:'cat',url,title,page:page||1,sub:1};
  setNav(null);
  const v=document.getElementById('view');
  window.scrollTo({top:0});
  v.innerHTML=`<div class="pagehead"><h1>${esc(title)}</h1><p>Memuat...</p></div><div class="grid">${Array.from({length:12}).map(()=>'<div class="sk" style="aspect-ratio:2/3"></div>').join('')}</div>`;
  try{
    const d=await jget(url+`${url.includes('?')?'&':'?'}page=${curState.page}`);
    catCache={key:url+'|'+curState.page,results:d.results||[],total:d.total_pages||1};
    v.innerHTML=`<div class="pagehead"><h1>${esc(title)}</h1><p>${catCache.total>1?`Halaman ${curState.page} dari ${catCache.total}`:'Katalog'} · ${catCache.results.length} judul</p></div>
      <div class="grid" id="catGrid"></div><div id="subPager"></div>
      ${pagerHTML(curState.page,catCache.total)}`;
    renderCatGrid();
  }catch(e){
    v.innerHTML=`<div class="pagehead"><h1>${esc(title)}</h1><p>Gagal: ${esc(e.message)}</p></div>`;
  }
}
function goCatPage(delta){ goCatPageTo((curState.page||1)+delta); }

/* ================= BOTTOM NAVIGATION ================= */
function setBottom(id){
  document.querySelectorAll('.bnav').forEach(b=>b.classList.toggle('on', b.dataset.bnav===id));
}
function bottomGo(kind){
  closeDetail();
  if(kind==='home'){ setBottom('home'); return go('home'); }
  if(kind==='movies'){ setBottom('movies'); return goCat('/movies/latest','Movies',1); }
  if(kind==='country'){ setBottom('country'); return go('country'); }
  if(kind==='genre'){ setBottom('genre'); return go('genre'); }
  if(kind==='year'){ setBottom('year'); return go('year'); }
}

/* ================= PANEL (genre/negara/tahun/series) ================= */
async function go(kind){
  curState={kind};
  const v=document.getElementById('view');
  window.scrollTo({top:0});
  if(kind==='home') return viewHome();
  const cfg={
    series:  {api:'/movies/genres',    head:'Series', sub:'Pilih genre series', mk:x=>'/series/genre/'+x},
    genre:   {api:'/movies/genres',    head:'Genre',  sub:'Pilih genre film',   mk:x=>'/movies/genre/'+x},
    country: {api:'/movies/countries', head:'Negara', sub:'Pilih negara asal',  mk:x=>'/movies/country/'+x},
    year:    {api:'/movies/years',     head:'Tahun',  sub:'Pilih tahun rilis',  mk:x=>'/movies/year/'+x},
  }[kind];
  setNav(kind);
  v.innerHTML=`<div class="pagehead"><h1>${cfg.head}</h1><p>Memuat...</p></div><div class="chips"><div class="spin" style="margin:20px"></div></div>`;
  try{
    const d=await jget(cfg.api);
    const seen=new Set(); const items=(d.results||[]).filter(x=>!seen.has(x.href)&&seen.add(x.href));
    const chip=x=>`<button class="chip" onclick="goCat('${cfg.mk(x.href)}','${esc(cfg.head+' — '+x.name).replace(/'/g,"\\'")}')">${esc(x.name)}</button>`;
    // Dewasa 18+ terpisah (19 Des 2026): hanya di halaman Genre,
    // di bawah genre umum. Film semi tidak masuk beranda/search/katalog
    // umum — satu-satunya pintu lewat tiga chip ini.
    if(kind==='genre'){
      const ADULT=['18','adult','semi','semi-jepang','semi-philippines','semi-korea','terlarang'];
      const umum=items.filter(x=>!ADULT.includes(String(x.href||'').toLowerCase()));
      const dewasa=[
        {href:'semi-jepang',name:'Semi Jepang'},
        {href:'semi-korea',name:'Semi Korea'},
        {href:'semi-philippines',name:'Semi Philippines'},
      ];
      const chipDewasa=x=>`<button class="chip chip-adult" onclick="goCat('/movies/adult/${x.href}','Dewasa 18+ — ${x.name}',1)"><span class="chip-18">18+</span>${x.name}</button>`;
      // 21 Des 2026: Dewasa 18+ ditutup kata "Lainnya" — klik
      // Lainnya baru keluar Dewasa 18+ (Semi Jepang/Korea/Philippines).
      v.innerHTML=`<div class="pagehead"><h1>${cfg.head}</h1><p>${cfg.sub} · ${umum.length} pilihan</p></div>
      <div class="chips">${umum.map(chip).join('')}<button class="chip" id="adult-more" aria-expanded="false" aria-controls="adult-box">Lainnya</button></div>
      <div id="adult-box" hidden>
        <div class="adult-sep" aria-hidden="true"></div>
        <div class="pagehead" style="padding-top:6px"><h1>Dewasa <span class="adult-badge">18+</span></h1></div>
        <div class="chips">${dewasa.map(chipDewasa).join('')}</div>
      </div>`;
      const more=document.getElementById('adult-more'), box=document.getElementById('adult-box');
      more.onclick=()=>{
        const open=box.hidden;
        box.hidden=!open;
        more.textContent=open?'Tutup':'Lainnya';
        more.setAttribute('aria-expanded',String(open));
        if(open) box.scrollIntoView({behavior:'smooth',block:'nearest'});
      };
    } else {
      v.innerHTML=`<div class="pagehead"><h1>${cfg.head}</h1><p>${cfg.sub} · ${items.length} pilihan</p></div>
      <div class="chips">${items.map(chip).join('')}</div>`;
    }
  }catch(e){v.innerHTML=`<div class="pagehead"><h1>${cfg.head}</h1><p>Gagal: ${esc(e.message)}</p></div>`}
}
function setNav(id){
  document.querySelectorAll('#navlinks span').forEach(s=>s.classList.toggle('on',s.dataset.n===id));
  if(id==='home'||id==='genre'||id==='country'||id==='year') setBottom(id);
}

/* ================= SEARCH ================= */
let sT;
document.getElementById('q').addEventListener('input',e=>{
  clearTimeout(sT);
  sT=setTimeout(()=>{
    const v=e.target.value.trim();
    if(!v){if(curState.kind==='search')go('home');return}
    curState={kind:'search'}; setNav(null);
    const el=document.getElementById('view');
    el.innerHTML=`<div class="pagehead" style="padding-top:112px"><h1>Hasil: "${esc(v)}"</h1><p>Mencari...</p></div><div class="grid">${Array.from({length:8}).map(()=>'<div class="sk" style="aspect-ratio:2/3"></div>').join('')}</div>`;
    jget(`/search?s=${encodeURIComponent(v)}&page=1`).then(d=>{
      const r=d.results||[];
      el.innerHTML=`<div class="pagehead"><h1>Hasil: "${esc(v)}"</h1><p>${r.length} judul ditemukan${r.length>50?' · menampilkan 50 pertama, persempit kata kunci untuk hasil lain':''}</p></div>
        <div class="grid">${r.length?r.slice(0,50).map(m=>card(m)).join(''):''}</div>${r.length?'':'<div class="empty">Tidak ada hasil</div>'}`;
    }).catch(err=>{el.innerHTML=`<div class="pagehead"><h1>Hasil: "${esc(v)}"</h1><p>Gagal: ${esc(err.message)}</p></div>`});
  },520);
});

/* ================= DETAIL MODAL + PLAYER ================= */
function stopVideo(){
  if(hlsInst){try{hlsInst.destroy()}catch(e){}hlsInst=null}
  const v=document.getElementById('vid');
  if(v){try{v.pause()}catch(e){}v.removeAttribute('src');v.load()}
}
let hlsInst=null;
function bersihSinopsisClient(teks, judul){
  let s=String(teks||'').replace(/\s+/g,' ').trim();
  s=s.replace(/^nonton\s+/i,'');
  if(judul){ const j=String(judul).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); s=s.replace(new RegExp('^'+j+'\\s*,?\\s*','i'),''); }
  s=s.split(/\s+Dibintangi oleh\s+/i)[0];
  s=s.split(/\s+hanya di\s+/i)[0];
  s=s.replace(/Streaming kualitas HD subtitle Indonesia\.?/gi,'');
  s=s.replace(/\s+di Lk21\b.*$/i,'');
  s=s.trim();
  return s ? s.charAt(0).toUpperCase()+s.slice(1) : '';
}
function synopsisFallback(m,title,isSeries,totalEps){
  const g=(Array.isArray(m.genres)?m.genres:String(m.genres||m.genre||'').split(',')).map(x=>String(x).trim()).filter(x=>x&&x!=='N/A');
  const bit=[];
  if(g.length)bit.push('genre '+g.slice(0,3).join(', '));
  if(m.country&&m.country!=='N/A')bit.push('dari '+m.country);
  if(m.year&&m.year!=='N/A')bit.push('rilis tahun '+m.year);
  const rating=parseFloat(m.rating);
  let t=title+' adalah '+(isSeries?'series':'film')+(bit.length?' '+bit.join(', '):'')+'.';
  if(isSeries&&totalEps)t+=' Total '+totalEps+' episode siap ditonton berurutan.';
  if(isFinite(rating)&&rating>0)t+=' Rating penonton '+rating.toFixed(1)+'/10.';
  if(m.stars&&m.stars.length)t+=' Dibintangi '+m.stars.slice(0,3).join(', ')+'.';
  t+=' Sinopsis lengkap belum tersedia dari sumber, tapi judul ini sudah bisa langsung ditonton dengan subtitle Indonesia di Zona Cinema.';
  return t;
}
function epMeta(e){
  const s=String((e&&e.href)||(e&&e.label)||'');
  const mm=/-season-(\d+)-episode-(\d+)-/i.exec(s);
  return {season:mm?parseInt(mm[1],10):(parseInt(e&&e.season,10)||1), episode:mm?parseInt(mm[2],10):(parseInt(e&&e.episode,10)||0)};
}
function tombolEp(e){
  const path=esc(e.path||String(e.href||'').split('/').join(''));
  return `<button class="epitem" onclick="playMovie('${path}')" aria-label="Putar Season ${e.season||''} Episode ${e.episode||''}"><b>${e.episode||''}</b></button>`;
}
window.setSeasonZona=function(s){
  const g=(window.__epGroups||{})[String(s)]||(window.__epGroups||{})[s]||[];
  const grid=document.getElementById('epGrid');
  if(grid) grid.innerHTML=g.map(tombolEp).join('');
};
function cleanSlugTitle(slug){
  let s=String(slug||'');
  s=s.replace(/^download-film-/i,'').replace(/^nonton-/i,'').replace(/^streaming-/i,'');
  s=s.replace(/-nonton-streaming$/i,'').replace(/-sub-indo-full-movie$/i,'').replace(/-sub-indo$/i,'').replace(/-full-movie$/i,'').replace(/-bluray$/i,'').replace(/-web-dl$/i,'');
  s=s.replace(/-(\d{4})$/,' ($1)').replace(/-/g,' ').replace(/\s+/g,' ').trim();
  return s.replace(/\b[a-z]/g,function(c){return c.toUpperCase();});
}
async function openDetail(slug, listTitleEnc, _opts){
  warmPlay(slug);
  const mo=document.getElementById('modal'), sh=document.getElementById('sheet');
  mo.classList.add('on');document.body.classList.add('noscroll');
  sh.innerHTML='<div class="spin"></div>';
  try{
    let m={}, eps=[], isSeries=false;
    // Paralel (7 Des 2026: detail 10-30 dtk): /movies/:slug/stream dan
    // /series/:slug/ independen — dulu berurutan (~26 dtk dingin), kini jalan
    // bersamaan (~13 dtk dingin = max, bukan jumlah). Urutan merge tetap sama:
    // stream dulu (termasuk guard redirect), lalu field series ditimpa.
    const streamP=_opts&&_opts.sj?Promise.resolve(_opts.sj):jget(`/movies/${slug}/stream`);
    const seriesP=_opts&&_opts.rj?Promise.resolve(_opts.rj):jget(`/series/${slug}/`);
    const settle=(pr)=>pr.then(v=>({status:'fulfilled',value:v}),e=>({status:'rejected',reason:e}));
    // Render begitu salah satu jalur memberi isi; jalur lawan yang 404
    // lambat (terukur stream 18 dtk untuk series) tidak ditunggu penuh.
    // Batas tunggu lawan 2,5 dtk; bila series datang belakangan dengan
    // episode, detail dirender ulang sekali memakai hasil stream lama.
    const [sj, rj] = await Promise.all([
      Promise.race([settle(streamP), new Promise(r=>setTimeout(()=>r({status:'pending'}),6000))]),
      Promise.race([settle(seriesP), new Promise(r=>setTimeout(()=>r({status:'pending'}),2500))]),
    ]);
    if(rj.status==='pending'&&!(_opts&&_opts.rj)){
      seriesP.then(v=>{
        const eps=v&&v.result&&v.result.episodes;
        if(eps&&eps.length&&document.getElementById('modal').classList.contains('on')
           &&window.__curDetail&&window.__curDetail.slug===slug&&!window.__curDetail.isSeries){
          openDetail(slug,listTitleEnc,{sj:sj.status==='fulfilled'?sj.value:undefined,rj:v});
        }
      }).catch(()=>{});
    }
    if(sj.status==='pending'&&rj.status!=='fulfilled'){
      const sj2=await settle(streamP);
      if(sj2.status==='fulfilled') sj.value=sj2.value, sj.status='fulfilled';
    }
    try{ if(sj.status==='fulfilled'){ m=sj.value.result||{}; } }catch(e){}
    // Guard: episode yang halaman sumbernya = halaman redirect (iklan nontondrama) → buang metadata-nya
    if(m && (m.redirect_page || /dialihkan ke/i.test(String(m.title||'')+String(m.synopsis||'')))){
      m={}; m.redirect_page=true;
    }
    try{
      const r=(rj.status==='fulfilled' ? rj.value.result : null)||{};
      if(r.episodes&&r.episodes.length){
        isSeries=true; eps=r.episodes;
        if(!m.image)m.image=r.image;
        if(!m.title||m.title===slug)m.title=r.title;
        m.genres=m.genres||r.genres; m.stars=m.stars&&m.stars.length?m.stars:r.stars;
        m.country=m.country||r.country;
        if(r.synopsis&&r.synopsis!=='N/A'&&(!m.synopsis||m.synopsis==='N/A'||r.synopsis.length>m.synopsis.length))m.synopsis=r.synopsis;
        if((!m.rating||m.rating==='N/A')&&r.rating)m.rating=r.rating;
        if((!m.year||m.year==='N/A')&&r.release){const _ym=String(r.release).match(/(\d{4})/);if(_ym)m.year=_ym[1];}
        m.terbaru=r.terbaru; m.seasons=r.seasons; m.season_count=r.season_count;
        m.total_eps=r.total_eps; m.votes=r.votes;
        m.directors=(m.directors&&m.directors.length)?m.directors:r.directors;
        m.status=(m.status&&m.status!=='N/A')?m.status:r.status;
        m.release=(m.release&&m.release!=='N/A')?m.release:r.release;
      }
    }catch(e){}
    const playSlug = isSeries&&eps.length ? eps[0].href.split('/').join('') : slug;
    if(playSlug!==slug) warmPlay(playSlug);
    let _lt=''; try{ _lt=listTitleEnc?decodeURIComponent(listTitleEnc):''; }catch(e){ _lt=''; }
    if(_lt) _lt=_lt.replace(/^Permalink\s+(to|ke):\s*/i,'').trim();
    let _raw=(m.title && m.title!==slug) ? m.title : (_lt && _lt!==slug ? _lt : cleanSlugTitle(slug));
    const displayTitle = String(_raw||slug).replace(/\s*\(\d{4}\)\s*$/,'');
    window.__curDetail = {slug, playSlug, title:displayTitle, year:m.year||'', isSeries};
    const ratingNum = parseFloat(m.rating)||0;
    const starsFull = Math.round(ratingNum);
    const userRate = parseInt(localStorage.getItem('cz-rate-'+slug)||'0');
    const isSaved = (JSON.parse(localStorage.getItem('cz-saved')||'[]')).some(x=>x.slug===slug);
    const epGroups={};
    eps.forEach(e=>{ const inf=epMeta(e); const g={...e,...inf,path:String(e.href||'').split('/').join('')}; (epGroups[inf.season]=epGroups[inf.season]||[]).push(g); });
    Object.values(epGroups).forEach(g=>g.sort((a,b)=>a.episode-b.episode));
    const seasonNums=Object.keys(epGroups).map(Number).sort((a,b)=>a-b);
    const activeSeason=seasonNums.length?seasonNums[seasonNums.length-1]:0;
    window.__epGroups=epGroups; window.__seasonNums=seasonNums;
    const totalEps=m.total_eps||eps.length;
    const votesTxt=m.votes?String(m.votes):'';
    const terbaruTxt=Array.isArray(m.terbaru)?m.terbaru.join(', '):(m.terbaru||'');
    let synBersih=bersihSinopsisClient(m.synopsis||'', displayTitle);
    if(/^n\/?a$/i.test(synBersih)||synBersih.length<40) synBersih='';
    const synTampil=synBersih||synopsisFallback(m,displayTitle,isSeries,totalEps);
    sh.innerHTML=`
    <button class="mclose" onclick="closeDetail()" aria-label="Tutup detail">${ICO.close}</button>
    <div class="playerbox" id="playerbox">
      <div class="playerstage" id="playerstage">
        <img class="poster" id="playerPoster" src="${img(m)}" onerror="this.onerror=null;this.src='${PLACE}'" alt="${esc(m.title)}">
        <button class="bigplay" id="bigplay" onclick="playMovie('${sq(playSlug)}')" aria-label="Putar ${esc(m.title)}"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></button>
        <video id="vid" controls playsinline style="display:none"></video>
      </div>
      <div class="playertools">
        <button onclick="goFullscreen()" aria-label="Fullscreen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg> Fullscreen</button>
        <button onclick="reportCurrent()" aria-label="Laporkan masalah"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5" fill="currentColor" stroke="none"/></svg> Reports</button>
        <button onclick="openTrailer()" aria-label="Trailer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></svg> Trailer</button>
      </div>
      <button class="playerbar" onclick="playMovie('${sq(playSlug)}')" aria-label="Ganti player / muat ulang player">${ICO.monitorPlay}<span>Muat ulang player</span><svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      <div class="vstatus" id="vstatus" style="padding:0 16px 12px;background:#050507"></div>
    </div>
    <div class="detailbody">
        <div class="dhead">
          <img class="dposter" width="128" height="192" decoding="async" src="${img(m)}" onerror="this.onerror=null;this.src='${PLACE}'" alt="Poster ${esc(displayTitle)}">
          <div class="dheadinfo">
            <h2>${esc(displayTitle)} ${yr(m)?`<span class="dyear">(${yr(m)})</span>`:''}</h2>
            <div class="dmeta">
              ${String(slug).startsWith('adult--')?'<span class="dpill adult">18+</span>':''}
              ${ratingNum?`<span class="dpill gold">${ICO.star}${ratingNum.toFixed(1)}</span>`:''}
              ${m.quality&&m.quality!=='N/A'?`<span class="dpill">${esc(m.quality)}</span>`:''}
              ${m.duration&&m.duration!=='N/A'?`<span class="dpill">${esc(m.duration)}</span>`:''}
              ${isSeries&&totalEps?`<span class="dpill">${totalEps} Episode</span>`:''}
              ${m.status&&m.status!=='N/A'?`<span class="dpill">${esc(m.status)}</span>`:''}
              ${m.release&&m.release!=='N/A'&&String(m.release)!==String(yr(m))?`<span class="dpill">${esc(m.release)}</span>`:''}
            </div>
          </div>
        </div>
        <div class="tags dtags">
          ${m.country&&m.country!=='N/A'?`<button class="tagbtn" onclick="tagGoCountry('${esc(String(m.country).replace(/'/g,"\\'"))}')">${esc(m.country)}</button>`:''}
          ${(Array.isArray(m.genres)?m.genres:String(m.genres||'').split(',')).filter(g=>g&&g.trim()&&g.trim()!=='N/A').map(g=>`<button class="tagbtn" onclick="closeDetail();goCat('/movies/genre/${encodeURIComponent(g.trim().toLowerCase().replace(/ /g,'-'))}','Genre — ${sq(g.trim())}',1)">${esc(g.trim())}</button>`).join('')}
        </div>
        <div class="actrow">
          <button class="btn-dl" onclick="playMovie('${sq(playSlug)}')"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg><span>${isSeries?'Putar Episode 1':'Putar Sekarang'}</span></button>
          <button class="btn-act" onclick="shareCurrent()">${ICO.share}<span>Share</span></button>
          <button class="btn-act ${isSaved?'saved':''}" id="saveBtn" onclick="toggleSaveCurrent()">${isSaved?ICO.check+ '<span>Tersimpan</span>':ICO.bookmark+'<span>Save</span>'}</button>
        </div>
        <h3 class="synhead">Sinopsis</h3>
        <div class="msyn">${esc(synTampil)}</div>
        <div class="ratingbox">
          <div class="ratingtop">
            <div class="bigrating">${ratingNum?ratingNum.toFixed(1):'-'}</div>
            <div>
              <div class="stars" aria-label="Rating ${ratingNum} dari 10">${Array.from({length:10}).map((_,i)=>`<span class="${i<starsFull?'on':''}">${ICO.star}</span>`).join('')}</div>
              <div style="color:var(--mut);font-size:12.5px;font-weight:600;margin-top:4px">${votesTxt?esc(votesTxt)+' pengguna':'Rating judul ini'}</div>
            </div>
          </div>
          <div class="rateuser">
            <p>Beri rating film ini:</p>
            <div class="ratebtns" id="ratebtns">${Array.from({length:10}).map((_,i)=>`<button class="${i<userRate?'on':''}" onclick="rateCurrent(${i+1})" aria-label="Beri rating ${i+1}">${ICO.star}</button>`).join('')}</div>
            ${userRate?`<p style="margin-top:6px;color:var(--gold)">Rating kamu: ${userRate}/10 — tersimpan di perangkat ini</p>`:''}
          </div>
        </div>
        <dl class="dfacts">
          ${terbaruTxt&&terbaruTxt!=='N/A'?`<div><dt>Terbaru</dt><dd>${esc(terbaruTxt)}</dd></div>`:''}
          ${m.directors&&m.directors.length?`<div><dt>Sutradara</dt><dd>${m.directors.map(esc).join(', ')}</dd></div>`:''}
          ${m.stars&&m.stars.length?`<div><dt>Bintang Film</dt><dd>${m.stars.map(esc).join(', ')}</dd></div>`:''}
          ${m.country&&m.country!=='N/A'?`<div><dt>Negara</dt><dd>${esc(m.country)}</dd></div>`:''}
          ${votesTxt?`<div><dt>Votes</dt><dd>${esc(votesTxt)}</dd></div>`:''}
        </dl>
        <div class="toast" id="detailToast"></div>
    </div>
    ${eps.length?`<div class="epswrap"><div class="eps"><h3 class="inline-ico">${ICO.monitorPlay}Daftar Episode (${totalEps})</h3>${seasonNums.length>1?`<select id="seasonSel" class="seasonsel" onchange="setSeasonZona(this.value)" aria-label="Pilih season">${seasonNums.map(s=>`<option value="${s}" ${s===activeSeason?'selected':''}>Season ${s} dari ${seasonNums.length}</option>`).join('')}</select>`:''}<div class="eplist" id="epGrid">${(epGroups[activeSeason]||[]).map(tombolEp).join('')}</div></div></div>`:''}`;
  }catch(e){
    sh.innerHTML=`<button class="mclose" onclick="closeDetail()" aria-label="Tutup detail">${ICO.close}</button><div class="empty">Gagal memuat detail: ${esc(e.message)}</div>`;
  }
}
/* Prefetch /play (3 Des 2026): saat kursor menyentuh kartu / detail dibuka,
   panaskan cache /play di server supaya klik Putar tinggal ambil cache
   (~0,5 dtk) bukan resolve dingin (median 4,8 dtk, p95 25,7 dtk). Judul di
   luar 200 teratas latest (94% katalog) selama ini selalu dingin saat
   pertama diklik. Fire-and-forget, sekali per slug per sesi, timeout 10 dtk. */
const __warmed=new Set();
function warmPlay(slug){
  if(!slug||__warmed.has(slug))return; __warmed.add(slug);
  if(slug.startsWith('adult--')) loadHls().catch(()=>{}); // player siap sebelum klik Putar
  try{ const c=new AbortController(); setTimeout(()=>{try{c.abort()}catch(e){}},30000);
    fetch(API+'/movies/'+encodeURIComponent(slug)+'/play',{signal:c.signal}).catch(()=>{});
  }catch(e){}
}
let __hlsLoading=null;
function loadHls(){
  if(window.Hls) return Promise.resolve();
  if(__hlsLoading) return __hlsLoading;
  __hlsLoading=new Promise((res,rej)=>{
    const s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
    s.onload=res; s.onerror=()=>{__hlsLoading=null;rej(new Error('gagal memuat pemutar'))};
    document.head.appendChild(s);
  });
  return __hlsLoading;
}
async function playMovie(slug, isRetry){
  window.__playRetry=isRetry?window.__playRetry||0:0;
  /* Patch #3 (saran review Hermes 3 Des): guard re-fetch /play sekali —
     token direct umumnya 3 jam, jadi sebelum dead-end coba ambil token segar.
     Reset tiap Putar baru dari user; retry internal (isRetry) tidak mereset. */
  if(!isRetry) window.__playRefetch=0;
  const box=document.getElementById('playerbox'), st=document.getElementById('vstatus'), v=document.getElementById('vid');
  const bp=document.getElementById('bigplay'), pp=document.getElementById('playerPoster');
  if(!box||!v) return;
  /* Resume "MUAT ULANG PLAYER": klik ulang judul/episode yang sama lanjut dari
     posisi terakhir (dicatat SEBELUM stopVideo() menghapus sumber). Judul/
     episode lain mulai dari 0. */
  const _sameSlug=window.__playingSlug&&slug===window.__playingSlug;
  const _ct=(v&&isFinite(v.currentTime))?v.currentTime:0;
  window.__seekTo=(_sameSlug&&!v.ended&&_ct>1)?_ct:0;
  stopVideo();
  v.style.display='block';
  if(bp) bp.style.display='none';
  if(pp) pp.style.display='none';
  if(st) st.textContent='Menyiapkan sumber video...';
  box.scrollIntoView({behavior:'smooth',block:'center'});
  try{
    const j=await jget(`/movies/${slug}/play${isRetry&&slug.startsWith('adult--')?'?fresh=1':''}`);
    st.textContent='▶ '+(j.title||'');
    if(hlsInst){try{hlsInst.destroy()}catch(e){}hlsInst=null}
    const srcDirect=null, srcProxy=j.hls||null; /* direct/provider tidak lagi dikirim server (30 Des 2026) */
    window.__playingSlug=slug;
    const HLS_CFG=slug.startsWith('adult--')?{progressive:true,maxBufferLength:30,maxMaxBufferLength:60,maxBufferSize:60*1024*1024,startFragPrefetch:true,manifestLoadingMaxRetry:3,fragLoadingMaxRetry:6,manifestLoadingTimeOut:20000,fragLoadingTimeOut:60000,maxBufferHole:0.5}:{maxBufferLength:60,maxMaxBufferLength:120,maxBufferSize:120*1024*1024,manifestLoadingMaxRetry:3,fragLoadingMaxRetry:6,manifestLoadingTimeOut:30000,manifestLoadingMaxRetryTimeout:15000,fragLoadingTimeOut:45000,fragLoadingMaxRetryTimeout:30000,startFragPrefetch:true,levelLoadingMaxRetry:4,levelLoadingTimeOut:20000,maxBufferHole:0.5};
    const startSrc=(u)=>{
      if(/\.mp4(\?|$)/i.test(u)){v.src=u;v.play().catch(()=>{});return}
      /* Chrome/Android canPlayType HLS bisa "maybe" tapi native-nya abort
         pada playlist byte-range Dewasa; paksa hls.js untuk adult--. */
      if(!slug.startsWith('adult--')&&v.canPlayType('application/vnd.apple.mpegurl')){
        /* Native HLS (Safari): manifest/segmen proxy gagal → pindah ke direct
           sekali, posisi dipertahankan. */
        if(v._czNativeErr){ try{v.removeEventListener('error',v._czNativeErr)}catch(e){} }
        v._czNativeErr=()=>{
          if(u===srcProxy&&srcDirect){ window.__seekTo=v.currentTime||0; if(st) st.textContent='Jalur proxy bermasalah — pindah ke jalur langsung...'; startSrc(srcDirect); }
          else if(!window.__playRefetch){ window.__playRefetch=1; if(st) st.textContent='Token sumber kedaluwarsa — ambil sumber baru...'; setTimeout(()=>playMovie(slug,true),800); }
          else if(st){ st.textContent='Sumber bermasalah — klik Putar lagi atau coba judul lain.'; }
        };
        v.addEventListener('error',v._czNativeErr);
        v.src=u; if(window.__seekTo>0){ const _t=window.__seekTo; window.__seekTo=0; v.addEventListener('loadedmetadata',function _h(){ try{ v.currentTime=_t; }catch(e){} v.removeEventListener('loadedmetadata',_h); }); } v.play().catch(()=>{}); }
      else if(window.Hls&&Hls.isSupported()){
        if(hlsInst){try{hlsInst.destroy()}catch(e){}hlsInst=null}
        hlsInst=new Hls(HLS_CFG);
        /* Fallback proxy → direct (insiden Cat Demon 3 Des: domain/proxy down,
           segmen /hls gagal berulang sampai player menyerah di 0:00). Hitung
           error segmen/stall BERURUTAN pada sumber ini; reset tiap frag berhasil. */
        let fragErr=0, stallErr=0;
        const toDirect=(msg)=>{
          if(u!==srcProxy||!srcDirect) return false;
          window.__seekTo=v.currentTime||0;
          if(st) st.textContent=msg||'Jalur proxy bermasalah — pindah ke jalur langsung...';
          startSrc(srcDirect); return true;
        };
        hlsInst.loadSource(u);hlsInst.attachMedia(v);
        hlsInst.on(Hls.Events.MANIFEST_PARSED,()=>{ fragErr=0; stallErr=0; if(window.__seekTo>0){ try{ v.currentTime=window.__seekTo; }catch(e){} window.__seekTo=0; } v.play().catch(()=>{}); });
        hlsInst.on(Hls.Events.FRAG_LOADED,()=>{ fragErr=0; stallErr=0; });
        hlsInst.on(Hls.Events.ERROR,(_,d)=>{
          const isFrag=d.details==='fragLoadError'||d.details==='fragLoadTimeOut'||d.details==='fragParsingError';
          const isLevel=d.details==='levelLoadError'||d.details==='levelLoadTimeOut';
          if(isFrag||isLevel) fragErr++;
          /* Gagal segmen berulang via proxy — termasuk error non-fatal saat retry
             internal hls.js — langsung ke direct, jangan tunggu sampai fatal. */
          if((isFrag||isLevel)&&u===srcProxy&&srcDirect&&fragErr>=3){ toDirect('Segmen video lewat proxy gagal berulang — pindah ke jalur langsung...'); return; }
          if(!d.fatal)return;
          if(d.details==='bufferStalledError'){
            stallErr++;
            if(u===srcProxy&&srcDirect&&stallErr>=2){ toDirect('Gambar macet berulang — pindah ke jalur langsung...'); return; }
            try{hlsInst.recoverMediaError();st.textContent='Memuat ulang gambar...';return;}catch(e){}
          }
          const deadSrc=d.details==='manifestLoadError'||d.details==='manifestLoadTimeOut'||d.details==='manifestParsingError';
          if(deadSrc){
            /* Manifest proxy gagal (proxy/domain down) BUKAN akhir — coba direct dulu. */
            if(toDirect('Sumber lewat proxy tidak bisa dimuat — pindah ke jalur langsung...')) return;
            /* Patch #3: direct ikut gagal — token direct mungkin kedaluwarsa
               (~3 jam). Re-fetch /play SEKALI untuk token segar sebelum dead-end. */
            if(!window.__playRefetch){ window.__playRefetch=1; st.textContent='Token sumber kedaluwarsa — ambil sumber baru...'; setTimeout(()=>playMovie(slug,true),800); return; }
            try{hlsInst.destroy()}catch(e){}hlsInst=null;st.textContent='Video tidak tersedia — sumbernya sudah tidak bisa diputar. Coba judul lain ya.';return;
          }
          /* Error fatal segmen/level via proxy → direct dulu sebelum ambil /play baru. */
          if((isFrag||isLevel)&&toDirect('Segmen video bermasalah — pindah ke jalur langsung...')) return;
          if(window.__playRetry<2&&u===srcProxy){window.__playRetry++;st.textContent='Koneksi kurang stabil — ambil sumber baru...';setTimeout(()=>playMovie(slug,true),800);return;}
          if(toDirect('Coba jalur langsung...')) return;
          /* Patch #3: semua jalur sudah dicoba — re-fetch /play SEKALI untuk
             token segar sebelum menyerah (guard __playRefetch, cuma sekali). */
          if(!window.__playRefetch){ window.__playRefetch=1; st.textContent='Token sumber kedaluwarsa — ambil sumber baru...'; setTimeout(()=>playMovie(slug,true),800); return; }
          st.textContent='Sumber bermasalah — klik Putar lagi atau coba judul lain.';
        });
      }else st.textContent='Browser ini tidak mendukung pemutar HLS';
    };
    const _u=srcProxy||srcDirect;
    if(_u&&!/\.mp4(\?|$)/i.test(_u)&&(slug.startsWith('adult--')||!v.canPlayType('application/vnd.apple.mpegurl'))&&!window.Hls){
      if(st) st.textContent='Memuat pemutar...';
      await loadHls();
    }
    startSrc(_u);
  }catch(e){
    st.textContent=e.message.indexOf('404')>=0
      ?'Judul/episode ini belum ada sumber playernya (biasanya rilis baru). Coba yang lain ya.'
      :'Gagal menyiapkan video ('+e.message+') — klik Putar sekali lagi.';
  }
}
function tagGoCountry(name){
  const map={'korea':'south-korea','south korea':'south-korea','amerika':'usa','amerika serikat':'usa','inggris':'uk','jepang':'japan','thailand':'thailand','cina':'china','tiongkok':'china'};
  const key=String(name).toLowerCase().trim();
  const slug=map[key]||key.replace(/ /g,'-');
  closeDetail();
  goCat('/movies/country/'+slug,'Negara — '+name,1);
}
function showToast(msg){
  const t=document.getElementById('detailToast');
  if(!t) return;
  t.textContent=msg; t.classList.add('show');
  clearTimeout(t._timer); t._timer=setTimeout(()=>t.classList.remove('show'),3200);
}
function reportCurrent(){
  const c=window.__curDetail; if(!c) return;
  let reps=[]; try{ reps=JSON.parse(localStorage.getItem('cz-reports')||'[]'); }catch(e){}
  reps.push({slug:c.slug, title:c.title, at:Date.now()});
  localStorage.setItem('cz-reports', JSON.stringify(reps));
  showToast('Laporan dicatat. Kalau video bermasalah, coba Ganti Player atau judul lain dulu ya.');
}
async function shareCurrent(){
  const c=window.__curDetail; if(!c) return;
  const url=location.origin+location.pathname+'#'+c.slug;
  try{
    if(navigator.share){ await navigator.share({title:'Zona Cinema — '+c.title, url}); }
    else { await navigator.clipboard.writeText(url); showToast('Link tersalin, tinggal tempel buat dibagikan.'); }
  }catch(e){ /* user membatalkan share */ }
}
function toggleSaveCurrent(){
  const c=window.__curDetail; if(!c) return;
  let saved=[]; try{ saved=JSON.parse(localStorage.getItem('cz-saved')||'[]'); }catch(e){}
  const i=saved.findIndex(x=>x.slug===c.slug);
  const btn=document.getElementById('saveBtn');
  if(i>=0){ saved.splice(i,1); if(btn){btn.classList.remove('saved'); btn.innerHTML=ICO.bookmark+'<span>Save</span>';} showToast('Dihapus dari simpanan.'); }
  else { saved.push({slug:c.slug, title:c.title, year:c.year, savedAt:Date.now()}); if(btn){btn.classList.add('saved'); btn.innerHTML=ICO.check+'<span>Tersimpan</span>';} showToast('Tersimpan di perangkat ini (localStorage cz-saved).'); }
  localStorage.setItem('cz-saved', JSON.stringify(saved));
}
function rateCurrent(n){
  const c=window.__curDetail; if(!c) return;
  localStorage.setItem('cz-rate-'+c.slug, String(n));
  document.querySelectorAll('#ratebtns button').forEach((b,i)=>b.classList.toggle('on', i<n));
  showToast('Rating kamu '+n+'/10 tersimpan buat judul ini.');
}
function openTrailer(){
  const c=window.__curDetail; if(!c) return;
  window.open('https://www.youtube.com/results?search_query='+encodeURIComponent(c.title+' '+c.year+' official trailer'), '_blank');
}
function goFullscreen(){
  const v=document.getElementById('vid'), box=document.getElementById('playerstage');
  const el=(v && v.style.display!=='none') ? v : box;
  if(!el) return;
  if(el.requestFullscreen) el.requestFullscreen().catch(()=>{});
  else if(el.webkitRequestFullscreen) el.webkitRequestFullscreen();
}
function closeDetail(){
  stopVideo();
  const mo=document.getElementById('modal');
  mo.classList.remove('on');document.body.classList.remove('noscroll');
  document.getElementById('sheet').innerHTML='';
}
document.getElementById('modal').addEventListener('click',e=>{if(e.target.id==='modal')closeDetail()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDetail()});

/* ================= SCROLL NAV ================= */

/* Anti redirect/popunder iklan sumber */
(function(){
  const _open = window.open;
  window.open = function(u, t, f){
    try{
      const url = new URL(u, location.href);
      if(/youtube\.com|youtu\.be$/.test(url.hostname)) return _open.call(window,u,t,f);
      console.warn('Popblocked:', u); return null;
    }catch(e){ return null; }
  };
  window.addEventListener('beforeunload', function(e){
    if(window.__playing && !window.__navIntent){ e.preventDefault(); e.returnValue=''; }
  });
  let _assign = location.assign.bind(location);
  // tanda navigasi internal
  document.addEventListener('click', function(e){
    const a = e.target.closest && e.target.closest('a[href]');
    if(a) window.__navIntent = true;
  }, true);
})();

window.addEventListener('scroll',()=>{
  document.getElementById('nav').classList.toggle('solid',window.scrollY>40);
},{passive:true});

/* ================= INIT ================= */
document.getElementById('navlinks').innerHTML=NAV.map(n=>`<span data-n="${n.id}" onclick="go('${n.id}')">${n.label}</span>`).join('')
  +'<a class="navanime" href="https://animeku.xinquins.de5.net/" aria-label="Anime — buka Animeku">'
  +'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 2v2h2V5H7zm8 0v2h2V5h-2zM7 19v2h2v-2H7zm8 0v2h2v-2h-2zM10 9.5v5l4.5-2.5L10 9.5z"/></svg>Anime</a>';
go('home');
/* Hash routing: link #slug (dari Share) langsung membuka detail judul itu. */
function openFromHash(){
  const slug=decodeURIComponent((location.hash||'').replace(/^#/,'')).trim();
  if(slug && /^[a-z0-9][a-z0-9-]*$/i.test(slug)) openDetail(slug);
}
window.addEventListener('hashchange',openFromHash);
if(location.hash) setTimeout(openFromHash,600);
/* ================= HERO ROTATION (safe: hidden tab / reduced-motion / modal) ================= */
function setHero(i){
  heroI=i; const m=heroList[heroI%heroList.length]; if(!m)return;
  const b=document.querySelector('.hero-bg img'), p=document.querySelector('.hero-poster img');
  if(b)b.src=img(m); if(p)p.src=img(m);
  const h1=document.querySelector('.hero-txt h1'); if(h1)h1.textContent=m.title||'';
  const sy=document.querySelector('.hero-syn'); if(sy)sy.textContent=(m.synopsis&&m.synopsis!=='N/A')?m.synopsis:'Klik putar untuk mulai menonton.';
  const hm=document.querySelector('.hero-meta'); if(hm)hm.innerHTML=heroMeta(m);
  const bp=document.querySelector('.btn-play'), bi=document.querySelector('.btn-info');
  if(bp)bp.setAttribute('onclick',`openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')`);
  if(bi)bi.setAttribute('onclick',`openDetail('${sq(m.slug)}','${encodeURIComponent(m.title||'')}')`);
  document.querySelectorAll('#heroDots .hd').forEach((d,j)=>d.classList.toggle('on',j===i));
}
setInterval(()=>{
  if(!heroList.length||curState.kind!=='home')return;
  if(document.getElementById('modal').classList.contains('on'))return;
  if(document.hidden)return;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  setHero((heroI+1)%heroList.length);
},9000);
// Ekspos handler inline (onclick di template string) ke window.
Object.assign(window,{go,bottomGo,goCat,goCatPage,goCatPageTo,goCatSub,scrollRow,openDetail,warmPlay,playMovie,closeDetail,goFullscreen,reportCurrent,openTrailer,shareCurrent,toggleSaveCurrent,rateCurrent,tagGoCountry,setHero});
