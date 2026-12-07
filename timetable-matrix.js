/* Searchable, locally archived PKP PLK regional train matrix. */
(()=>{
'use strict';
const API='https://dojazdy-pg-api.sebamolin.workers.dev';
const PREFIX='dojazdy-pg-matrix-v1:';
const DB_NAME='dojazdy-pg-matrix';
const DB_STORE='daily';
const el=id=>document.getElementById(id);
let active=null,scanToken=0,displayed=[];
function parseDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date||'')?new Date(date+'T12:00:00Z'):null}
function addDays(date,days){const d=parseDate(date);if(!d)return '';d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function safe(s){return String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))}
function stamp(){return new Date().toISOString()}
function openDB(){
 return new Promise(resolve=>{
  if(typeof indexedDB==='undefined'){resolve(null);return}
  let rq;
  try{rq=indexedDB.open(DB_NAME,1)}catch(e){resolve(null);return}
  rq.onupgradeneeded=()=>{if(!rq.result.objectStoreNames.contains(DB_STORE))rq.result.createObjectStore(DB_STORE,{keyPath:'date'})};
  rq.onsuccess=()=>resolve(rq.result);
  rq.onerror=()=>resolve(null);
 });
}
async function fromDB(date){
 const db=await openDB();if(!db)return null;
 return new Promise(resolve=>{
  try{const tx=db.transaction(DB_STORE,'readonly'),rq=tx.objectStore(DB_STORE).get(date);
   rq.onsuccess=()=>{db.close();resolve(rq.result||null)};
   rq.onerror=()=>{db.close();resolve(null)};
  }catch(e){db.close();resolve(null)}
 });
}
async function toDB(record){
 const db=await openDB();if(!db)return false;
 return new Promise(resolve=>{
  try{const tx=db.transaction(DB_STORE,'readwrite');
   tx.objectStore(DB_STORE).put(record);
   tx.oncomplete=()=>{db.close();resolve(true)};
   tx.onerror=()=>{db.close();resolve(false)};
  }catch(e){db.close();resolve(false)}
 });
}
async function getSaved(date){
 const fromIndexed=await fromDB(date);if(fromIndexed)return fromIndexed;
 try{const raw=localStorage.getItem(PREFIX+date);return raw?JSON.parse(raw):null}catch(e){return null}
}
async function saveDay(record){
 if(await toDB(record))return 'IndexedDB';
 try{localStorage.setItem(PREFIX+record.date,JSON.stringify(record));return 'localStorage'}
 catch(e){return null}
}
function pagingInfo(payload){
 const p=payload?.pagination||{};
 const totalPages=Number(p.totalPages||p.pageCount||0);
 const totalCount=Number(p.totalCount||p.total||0);
 const currentPage=Number(p.currentPage||p.page||1);
 const incomplete=(totalPages>currentPage)||p.hasNext===true||
   (totalCount>0&&Array.isArray(payload?.routes)&&totalCount>payload.routes.length);
 return {totalPages,currentPage,totalCount,incomplete};
}
async function fetchSnapshot(date,{force=false}={}){
 const previous=await getSaved(date);
 const age=previous?.created?Date.now()-Date.parse(previous.created):Infinity;
 // Recheck stored future timetables every 12 h: PLK may issue a correction
 // before 13 December or a later engineering/holiday adjustment.
 const posterRequired=!!window.PGPosterSTG?.applies(date);
 const posterBacked=!posterRequired||!!previous?.posterDiff;
 if(!force&&previous&&posterBacked&&age>=0&&age<12*3600*1000)return {...previous,fromCache:true};
 try{
  const path='?date='+encodeURIComponent(date)+'&stations=8607%2C7112%2C7534&pageSize=10000';
  const fetchPage=async(page)=>{
   const response=await fetch(API+'/schedules'+path+(page?'&page='+page:''),{cache:'no-store'});
   if(!response.ok)throw Error('HTTP '+response.status);
   const payload=await response.json();
   if(!Array.isArray(payload?.routes))throw Error('API PLK nie zwróciło listy tras');
   return payload;
  };
  const payload=await fetchPage(1);
  const pagination=pagingInfo(payload);
  let pageComplete=!pagination.incomplete;
  const seen=new Set(payload.routes.map(r=>String(r.scheduleId??'')+'|'+String(r.orderId??'')+'|'+
     String(r.nationalNumber??r.trainNumber??'')));
  if(pagination.incomplete){
   // Try additional pages if the Worker forwards pagination arguments.
   // Detect a Worker returning page 1 repeatedly and flag incompleteness.
   const last=Math.min(Math.max(pagination.totalPages||2,2),8);
   for(let p=2;p<=last;p++){
    let next;
    try{next=await fetchPage(p)}catch(e){break}
    const meta=pagingInfo(next);
    let extra=0;
    for(const route of next.routes){
     const key=String(route.scheduleId??'')+'|'+String(route.orderId??'')+'|'+
       String(route.nationalNumber??route.trainNumber??'');
     if(!seen.has(key)){seen.add(key);payload.routes.push(route);extra++}
    }
    if(!extra)break;
    if((meta.totalPages&&p>=meta.totalPages)||(!meta.incomplete&&meta.currentPage===p)){
      pageComplete=true;break;
    }
   }
  }
  if(!window.PGAuto?.generate)throw Error('Generator tras nie został załadowany');
  const calculated=window.PGAuto.generate(payload,date);
  // A date with zero Starogard services is likely unavailable or truncated.
  // Never archive such a response as a complete railway timetable.
  if(!calculated.trainAnchors.length)
   throw Error('API nie zwróciło pociągów regionalnych do/ze Starogardu dla '+date);
  const page={...pagingInfo(payload),incomplete:!pageComplete,mergedRoutes:payload.routes.length};
  const record={date,created:stamp(),matrix:calculated.matrix,anchors:calculated.trainAnchors,
   routes:calculated.routes,summary:calculated.summary,posterDiff:calculated.posterDiff,
   paging:page,routeCount:payload.routes.length,
   source:calculated.posterDiff?'Plakat PKP PLK Starogard (odjazdy) + API PLK (przesiadki i przyjazdy)':'PKP PLK / Cloudflare Worker'};
  const savedWith=await saveDay(record);
  return {...record,savedWith,fromCache:false};
 }catch(e){
  if(previous&&!force&&posterBacked)return {...previous,fromCache:true,stale:true,refreshError:e.message};
  // If Tczew/Wrzeszcz data cannot be retrieved, still preserve every actual
  // Starogard departure from the official PDF. Never invent a connection.
  if(posterRequired){
   const posterOnly=window.PGAuto?.generate({routes:[]},date);
   if(posterOnly?.trainAnchors?.length){
    const record={date,created:stamp(),matrix:posterOnly.matrix,
      anchors:posterOnly.trainAnchors,routes:posterOnly.routes,
      summary:posterOnly.summary,posterDiff:posterOnly.posterDiff,
      paging:{incomplete:true,missingOtherStations:true},
      routeCount:0,source:'TYLKO PLAKAT PKP PLK Starogard; brak danych Tczew i Wrzeszcz'};
    const savedWith=await saveDay(record);
    return {...record,savedWith,fromCache:false,posterOnly:true,refreshError:e.message};
   }
  }
  throw e;
 }
}
function optionsForDisplay(record){
 const d=el('matrixDirection').value,c=el('matrixCarrier').value;
 const q=el('matrixText').value.trim().toLowerCase();
 return (record.matrix||[]).filter(row=>{
  if(d!=='both'&&row.d!==d)return false;
  if(c!=='all'&&row.carrier!==c&&row.secondCarrier!==c)return false;
  if(q&&!([row.train,row.second,row.start,row.via,row.next,row.end,row.carrier,row.secondCarrier].join(' ').toLowerCase().includes(q)))return false;
  return true;
 });
}
function grouped(rows){
 const map=new Map();
 for(const r of rows){
  const anchor=r.d==='M'?r.start:r.end;
  const key=r.d+'|'+anchor+'|'+r.train+'|'+r.carrier;
  if(!map.has(key))map.set(key,{direction:r.d,anchor,number:r.train,carrier:r.carrier,options:[]});
  map.get(key).options.push(r);
 }
 return [...map.values()].sort((a,b)=>(a.direction===b.direction?0:a.direction==='M'?-1:1)||
   a.anchor.localeCompare(b.anchor));
}
function status(text){el('matrixState').textContent=text}
function renderRecord(record){
 active=record;
 const rows=optionsForDisplay(record),groups=grouped(rows);
 displayed=rows;
 const all=record.anchors||[];
 const outbound=all.filter(a=>a.d==='M'),inbound=all.filter(a=>a.d==='R');
 const services=groups.length,choices=rows.length;
 const caution=record.paging?.missingOtherStations?
 '<div class="alert"><b>Brak danych tablic Tczewa i Wrzeszcza.</b> Używam plakatu Starogardu: bezpośredni pociąg do Wrzeszcza jest potwierdzony, ale przesiadek w Tczewie nie dopisuję na podstawie domysłów.</div>':
 record.paging?.incomplete?
 '<div class="alert">Uwaga: odpowiedź API może być niepełna. Zweryfikowany plakat ze Starogardu jest zachowany, ale kompletność dalszych połączeń wymaga sprawdzenia.</div>':'';
 const savedInfo=record.fromCache?(record.stale?'Starsza zapisana kopia · aktualizacja niedostępna':'Zapisana kopia'):'Pobrano z API · '+(record.savedWith?'zapisano: '+record.savedWith:'nie udało się trwale zapisać');
 const poster=record.posterDiff;
 const posterNotes=poster?'<div style="margin-top:7px"><b>Zweryfikowany plakat PLK Starogard:</b> '+poster.posterTotal+
  ' odjazdów regionalnych w kierunku Tczewa / Wrzeszcza uwzględnionych tego dnia ('+
  poster.posterToTczew+' do Tczewa + '+poster.posterDirect+' bezpośrednio do Wrzeszcza). '+
  (poster.missingInAPI?'Różnice względem API: '+poster.missingInAPI+' pozycji; obowiązują godziny z plakatu.':'Godziny odjazdu zgodne z pobraną odpowiedzią API.')+
  ' <b>Przesiadki i przyjazdy z pozostałych stacji nadal pochodzą z API.</b></div>':'';
 el('matrixSummary').innerHTML='<div class="matrixStat"><strong>'+safe(record.date)+'</strong> · '+savedInfo+
   ' · ze Starogardu: <b>'+outbound.length+'</b> · do Starogardu: <b>'+inbound.length+'</b>'+
   ' · widoczne: <b>'+services+'</b> pociągów i <b>'+choices+'</b> dopasowań kolejowych.'+
   '<div>Ostatnie pobranie: '+safe((record.created||'').replace('T',' ').slice(0,16))+' UTC · '+(record.routeCount??'?')+' rekordów trasy z API</div>'+
   posterNotes+'</div>'+caution;
 if(!groups.length){
  el('matrixResults').innerHTML='<div class="matrixEmpty">Brak dopasowań dla tego filtra. Zmień kierunek, przewoźnika albo tekst wyszukiwania.</div>';return;
 }
 const list=groups.map(g=>{
  const isReturn=g.direction==='R';
  const heading=isReturn?'Gdańsk Wrzeszcz → Starogard':'Starogard → Gdańsk Wrzeszcz';
  const entries=g.options.map((r,j)=>{
   const hasEnd=!!r.end,hasStart=!!r.start;
   const trainPair=r.direct?(r.carrier+' '+(r.train||'')):
     (r.d==='M'?r.carrier+' '+r.train+' → '+(r.secondCarrier||'REG')+' '+(r.second||''):
                      (r.secondCarrier||'REG')+' '+(r.second||'')+' → '+r.carrier+' '+r.train);
   const desc=r.direct?'Bez przesiadki':
    r.transfer!==null?'Przesiadka w Tczewie: '+r.transfer+' min':'Brak prawidłowej przesiadki do Wrzeszcza';
   const first=r.d==='M'?r.start:(r.start||'—');
   const last=r.end||'—';
   const secondary=r.direct?'':(r.d==='M'?'Tczew: '+(r.via||'?')+' → '+(r.next||'?'):
     'Tczew: '+(r.next||'?')+' → '+(r.via||'?'));
   return '<div class="matrixOption"><div class="matrixOptionTime">'+safe(last)+'</div><div>'+
    '<strong>'+safe(first)+' → '+safe(last)+'</strong> · '+safe(trainPair)+
    '<small>'+safe(desc)+(secondary?' · '+safe(secondary):'')+'</small>'+
    (j===0&&hasEnd&&hasStart?'<span class="matrixIndicator">Pierwszy wariant</span>':'')+
    '</div></div>';
  }).join('');
  return '<details class="matrixService"><summary><span class="matrixServiceTop">'+
    '<span class="matrixServiceTime">'+safe(g.anchor||'—')+'</span>'+
    '<span class="matrixServiceName">'+safe(g.carrier+' '+(g.number||'nr niepodany'))+'</span>'+
    '<span class="matrixServiceCount">'+g.options.length+' wariantów</span>'+
    '</span></summary><div class="matrixOptions">'+entries+'</div></details>';
 });
 const outgoing=groups.filter(g=>g.direction==='M'),incoming=groups.filter(g=>g.direction==='R');
 const section=(items,label,cls)=>items.length?'<div class="matrixGroup '+cls+'"><div class="matrixHeading">'+label+
 ' <span>'+items.length+' pociągów</span></div>'+items.map(g=>list[groups.indexOf(g)]).join('')+'</div>':'';
 el('matrixResults').innerHTML=section(outgoing,'ZE STAROGARDU → GDAŃSK','out')+
   section(incoming,'Z GDAŃSKA → STAROGARD','return');
}
async function showDay(date,force=false){
 if(!parseDate(date))return status('Wybierz prawidłową datę.');
 const serial=++scanToken;
 status('Pobieranie / wyszukiwanie rozkładu '+date+'…');
 el('matrixSearch').disabled=true;el('matrixRecheck').disabled=true;
 try{
  const result=await fetchSnapshot(date,{force});
  if(serial!==scanToken)return;
  status((result.fromCache?'Zapisana matryca offline':'Matryca pobrana z PKP PLK')+' · '+date+
   (result.paging.incomplete?' · UWAGA: niepełna odpowiedź API':''));
  renderRecord(result);
 }catch(e){if(serial===scanToken)status('Nie mogę pobrać '+date+': '+e.message+'. Sprawdź połączenie lub wybierz zapisaną datę.')}
 finally{if(serial===scanToken){el('matrixSearch').disabled=false;el('matrixRecheck').disabled=false}}
}
async function saveRange(){
 const start=el('matrixStart').value,end=el('matrixEnd').value;
 const first=parseDate(start),last=parseDate(end),stat=el('matrixArchiveState');
 if(!first||!last||last<first)return stat.textContent='Błędny zakres dat.';
 const days=Math.round((last-first)/86400000)+1;
 if(days>14)return stat.textContent='Można zapisać maksymalnie 14 dni w jednym kroku.';
 const button=el('matrixSaveRange');button.disabled=true;
 let success=0,failed=[];
 try{
  for(let i=0;i<days;i++){
   const date=addDays(start,i);
   stat.textContent='Zapisywanie '+(i+1)+'/'+days+': '+date+'…';
   try{const snap=await fetchSnapshot(date);if(snap.savedWith||snap.fromCache)success++;else failed.push(date+' (brak pamięci)')}
   catch(e){failed.push(date+' ('+e.message+')')}
  }
  stat.textContent='Zapisano '+success+'/'+days+' dat. '+
    (failed.length?'Problemy: '+failed.join('; '):'Można je teraz wyszukiwać offline.');
  if(active)renderRecord(active);
 }finally{button.disabled=false}
}
function csv(rows){
 const columns=['kierunek','godzina_pociagu_Starogard','pociag_Starogard','przewoznik_Starogard',
 'Wrzeszcz_odjazd','Tczew','Tczew_odjazd','Wrzeszcz_przyjazd','drugi_pociag','drugi_przewoznik','przesiadka_min','bezposredni','status'];
 const lines=[columns.join(';')];
 for(const r of rows)lines.push([r.d,r.d==='M'?r.start:r.end,r.train,r.carrier,r.d==='R'?r.start:'',
  r.via,r.next,r.d==='M'?r.end:'',r.second,r.secondCarrier,r.transfer??'',r.direct?'tak':'nie',r.status]
  .map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';'));
 return '\uFEFF'+lines.join('\r\n');
}
function downloadCsv(){
 if(!active)return status('Najpierw wyszukaj połączenia.');
 const url=URL.createObjectURL(new Blob([csv(displayed)],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;
 a.download='matryca-pkp-'+active.date+'.csv';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),1200);
}
async function compare(){
 const btn=el('matrixCompare');btn.disabled=true;
 const statusEl=el('matrixArchiveState');statusEl.textContent='Porównywanie 11 i 14 grudnia…';
 try{
  const [before,after]=await Promise.all([fetchSnapshot('2026-12-11'),fetchSnapshot('2026-12-14')]);
  const count=(r,d)=>r.anchors.filter(x=>x.d===d).length;
  const carriers=(r,carrier)=>r.anchors.filter(x=>x.carrier===carrier).length;
  const serviceKey=x=>x.d+'|'+x.time+'|'+x.number;
  const prev=new Set(before.anchors.map(serviceKey)),next=new Set(after.anchors.map(serviceKey));
  const newly=after.anchors.filter(x=>!prev.has(serviceKey(x)));
  const gone=before.anchors.filter(x=>!next.has(serviceKey(x)));
  const fmt=a=>a.slice(0,12).map(x=>(x.d==='M'?'ze STG ':'do STG ')+
   String(Math.floor(x.time/60)).padStart(2,'0')+':'+String(x.time%60).padStart(2,'0')+
   ' '+(x.carrier==='SKM'?'SKM ':'REG ')+(x.number||'')).join(', ');
  statusEl.innerHTML='<div class="matrixStat"><strong>Zmiana rozkładu 11 → 14 grudnia 2026</strong>'+
    '<div>11 XII: '+count(before,'M')+' odjazdów / '+count(before,'R')+' przyjazdów, SKM '+carriers(before,'SKM')+', POLREGIO '+carriers(before,'POLREGIO')+'.</div>'+
    '<div>14 XII: '+count(after,'M')+' odjazdów / '+count(after,'R')+' przyjazdów, SKM '+carriers(after,'SKM')+', POLREGIO '+carriers(after,'POLREGIO')+'.</div>'+
    '<div>Nowe godziny lub numery kursów: '+newly.length+'; wycofane lub przesunięte: '+gone.length+'.</div>'+
    (newly.length?'<div><b>Nowe / zmienione:</b> '+safe(fmt(newly))+(newly.length>12?'…':'')+'</div>':'')+
    (gone.length?'<div><b>Poprzednie:</b> '+safe(fmt(gone))+(gone.length>12?'…':'')+'</div>':'')+
    '<small>Porównano piątek i poniedziałek, więc różnice mogą wynikać także z dni kursowania.</small></div>';
 }catch(e){statusEl.textContent='Nie można porównać: '+e.message}
 finally{btn.disabled=false}
}
el('matrixSearch').onclick=()=>showDay(el('matrixDate').value);
el('matrixRecheck').onclick=()=>showDay(el('matrixDate').value,true);
el('matrixSaveRange').onclick=saveRange;
el('matrixCompare').onclick=compare;
el('matrixExport').onclick=downloadCsv;
for(const name of ['matrixDirection','matrixCarrier','matrixText']){
 el(name).addEventListener('change',()=>{if(active)renderRecord(active)});
 if(name==='matrixText')el(name).addEventListener('input',()=>{if(active)renderRecord(active)});
}
document.querySelectorAll('[data-matrix-date]').forEach(button=>{
 button.addEventListener('click',()=>{el('matrixDate').value=button.dataset.matrixDate;showDay(button.dataset.matrixDate)})
});
window.PGMatrix={showDay,saveRange,getSaved,fetchSnapshot,grouped,csv,pagingInfo,renderRecord};
// Before December 13: preview the new working-day timetable and locally archive
// the 11–20 December changeover. Afterward default to the actual day.
(async()=>{
 const n=new Date(),today=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+
  '-'+String(n.getDate()).padStart(2,'0');
 const firstDay=today<'2026-12-13'?'2026-12-14':today;
 el('matrixDate').value=firstDay;
 await showDay(firstDay);
 if(today>'2026-12-20')return;
 if(!(await getSaved(firstDay))){
  el('matrixArchiveState').textContent='Nie udało się potwierdzić nowego rozkładu PKP PLK. Możesz ponowić próbę później.';
  return;
 }
 const first=await getSaved('2026-12-11'),last=await getSaved('2026-12-20');
 if(!first||!last)await saveRange();
})();
})();
