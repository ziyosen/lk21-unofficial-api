const CATALOG={"live-action-bleach": {"title": "Bleach (2018)", "year": "2018", "poster": "https://poster.assetsy.de/wp-content/uploads/2018/09/film-bleach2018-lk21.jpg", "synopsis": "Ichigo Kurosaki, siswa SMA yang bisa melihat hantu, bertemu Rukia Kuchiki, seorang Shinigami. Saat kekuatan spiritualnya terbangun, ia harus melindungi kota Karakura dari serangan Hollow.", "eps": [["bleach2018", "Putar Film"]]}, "death-note-live-action-2006": {"title": "Death Note (2006)", "year": "2006", "poster": "https://poster.assetsy.de/wp-content/uploads/2016/08/film-death-note-2006.jpg", "synopsis": "Light Yagami menemukan Death Note, buku misterius yang bisa membunuh siapa pun yang namanya tertulis di dalamnya.", "eps": [["death-note-2006", "Putar Film"]]}, "the-warriors-1979": {"title": "The Warriors (1979)", "year": "1979", "poster": "", "synopsis": "Dituduh membunuh pemimpin gang terkuat di New York, The Warriors harus menyusuri kota yang dipenuhi musuh untuk pulang dengan selamat.", "eps": [["the-warriors-1979", "Putar Film"]]}, "another-2012": {"title": "Another (2012)", "year": "2012", "poster": "https://poster.assetsy.de/wp-content/uploads/2015/12/film-another-2012.jpg", "synopsis": "Di sekolah yang dilanda kutukan misterius, Koichi Sakakibara bertemu Mei Misaki saat kematian beruntun mulai mengintai.", "eps": [["another-2012", "Putar Film"]]}, "kingdom-2019": {"title": "Kingdom (2019)", "year": "2019", "poster": "", "synopsis": "", "eps": [["kingdom-2019", "Putar Film"]]}, "20th-century-girl-2022": {"title": "20th Century Girl (2022)", "year": "2022", "poster": "https://poster.assetsy.de/wp-content/uploads/2022/10/film-20th-century-girl-2022-lk21-d21.jpg", "synopsis": "Di tahun 1999, Bo-ra membantu sahabatnya yang jatuh cinta dengan memata-matai sang idola, tanpa sadar hatinya sendiri ikut bergetar.", "eps": [["20th-century-girl-2022", "Putar Film"]]}, "kenka-dokugaku": {"title": "Kenka Dokugaku (Viral Hit)", "year": "2026", "poster": "https://poster.assetsy.de/wp-content/uploads/2026/06/film-viral-hit-2026-lk21.jpg", "synopsis": "Siswa SMA yang dibully dan hidup miskin belajar berkelahi sendiri lalu terkenal lewat siaran langsung pertarungan jalanan. Sub Indonesia, episode 1-6.", "eps": [["viral-hit-season-1-episode-1-2026", "Episode 1"], ["viral-hit-season-1-episode-2-2026", "Episode 2"], ["viral-hit-season-1-episode-3-2026", "Episode 3"], ["viral-hit-season-1-episode-4-2026", "Episode 4"], ["viral-hit-season-1-episode-5-2026", "Episode 5"], ["viral-hit-season-1-episode-6-2026", "Episode 6"]]}, "doctor-x-age-of-the-white-mafia": {"title": "Doctor X: Age of the White Mafia", "year": "2026", "poster": "https://poster.assetsy.de/wp-content/uploads/2026/10/film-doctor-x-age-white-mafia-2026-lk21.jpg", "synopsis": "Drama medis misteri thriller. Sub Indonesia, episode 1-12.", "eps": [["doctor-x-age-white-mafia-season-1-episode-1-2026", "Episode 1"], ["doctor-x-age-white-mafia-season-1-episode-2-2026", "Episode 2"], ["doctor-x-age-white-mafia-season-1-episode-3-2026", "Episode 3"], ["doctor-x-age-white-mafia-season-1-episode-4-2026", "Episode 4"], ["doctor-x-age-white-mafia-season-1-episode-5-2026", "Episode 5"], ["doctor-x-age-white-mafia-season-1-episode-6-2026", "Episode 6"], ["doctor-x-age-white-mafia-season-1-episode-7-2026", "Episode 7"], ["doctor-x-age-white-mafia-season-1-episode-8-2026", "Episode 8"], ["doctor-x-age-white-mafia-season-1-episode-9-2026", "Episode 9"], ["doctor-x-age-white-mafia-season-1-episode-10-2026", "Episode 10"], ["doctor-x-age-white-mafia-season-1-episode-11-2026", "Episode 11"], ["doctor-x-age-white-mafia-season-1-episode-12-2026", "Episode 12"]]}};

const API="https://zona-api-production.up.railway.app";
const slug=document.body.dataset.slug;
const item=CATALOG[slug];
const $=id=>document.getElementById(id);
let hls=null,current=-1,refetched=false;
function setStatus(t){$("status").textContent=t||""}
async function play(i,retry){
  if(!item||i===current&&!retry)return;
  current=i;refetched=!!retry;
  document.querySelectorAll(".ep").forEach((b,j)=>b.classList.toggle("on",j===i));
  setStatus("Memuat…");
  try{
    const r=await fetch(API+"/movies/"+encodeURIComponent(item.eps[i][0])+"/play");
    const d=await r.json();
    if(!d.status||!(d.hls||d.direct))throw new Error("sumber tidak tersedia");
    let url=d.hls||d.direct;
    if(url.startsWith("/"))url=API+url;
    const v=$("player");
    if(hls){hls.destroy();hls=null}
    if(v.canPlayType("application/vnd.apple.mpegurl")){v.src=url}
    else if(window.Hls&&Hls.isSupported()){
      hls=new Hls({maxBufferLength:30});
      hls.loadSource(url);hls.attachMedia(v);
      hls.on(Hls.Events.ERROR,(e,data)=>{
        if(data.fatal&&!refetched){setStatus("Menyambung ulang…");play(i,true)}
        else if(data.fatal)setStatus("Gagal memutar. Coba refresh halaman.");
      });
    }else{v.src=url}
    setStatus("");
    v.play().catch(()=>{});
  }catch(e){setStatus("Belum bisa diputar sekarang. Coba lagi sebentar lagi.")}
}
if(item){
  document.title=item.title+" — Nonton";
  $("title").textContent=item.title;
  $("meta").textContent=[item.year,"Sub Indonesia"].filter(Boolean).join(" · ");
  $("synopsis").textContent=item.synopsis||"";
  if(item.poster)$("player").poster=item.poster;
  const box=$("eps");
  if(item.eps.length>1){
    item.eps.forEach((e,i)=>{const b=document.createElement("button");b.className="ep";b.textContent=e[1];b.onclick=()=>play(i);box.appendChild(b)});
  }
  play(0);
}
