/* Verified Starogard Gdański departure poster, provided by user:
   Plakat_2027_STAROGARD_GDANSKI_Odjazdy_BezT_Wazny_20261213-20270313_PL_202612070848.pdf
   PKP PLK poster valid 2026-12-13 to 2027-03-13; issue state 2026-12-01.
   These are not generated/predicted/API times. Do not equate this station
   departure poster with an operating-day specific timetable without
   applying the published footnotes (some runs are not daily). */
(()=>{
'use strict';
const tc=[["04:48","50700","05:11"],["05:18","50702","05:41"],["05:58","50704","06:21"],["06:39","50706","07:03"],["07:10","50708","07:33"],["08:06","50738","08:28"],["09:22","50740","09:45"],["09:39","50710","10:02"],["10:31","50712","10:54"],["11:49","50714","12:12"],["13:49","50716","14:12"],["15:46","50718","16:09"],["17:25","50730","17:46"],["18:15","50732","18:38"],["19:43","50734","20:05"],["20:39","50736","21:02"],["22:19","50728","22:42"]];
const direct=[["08:36","85228","09:32"]];
const weeklyRestricted=new Set(['50738','50740']);
function applies(date){
 return /^\d{4}-\d{2}-\d{2}$/.test(date||'')&&date>='2026-12-13'&&date<='2027-03-13';
}
function listedForDate(record,date){
 if(!weeklyRestricted.has(record[1]))return true;
 const day=new Date(date+'T12:00:00Z').getUTCDay();
 if(day===0||day===6)return false;
 return !new Set(['2026-12-24','2026-12-25','2027-01-01','2027-01-06']).has(date);
}
function serviceLegs(date){
 if(!applies(date))return null;
 const mapping=(raw,to)=>raw.filter(row=>listedForDate(row,date)).map(([dep,number,arr])=>({
   id:'plk-poster-2026-12-13-'+number+'-'+date,trainId:'poster-2027-'+number+'-'+date,
   from:'8607',to,dep:Number(dep.slice(0,2))*60+Number(dep.slice(3)),
   arr:Number(arr.slice(0,2))*60+Number(arr.slice(3)),
   number,carrier:'POLREGIO',platform:'1/2',source:'PLAKAT PKP PLK',
   posterVerified:true,conditions:weeklyRestricted.has(number)?
      'Pon.–pt., z wyjątkiem 24–25 XII, 1 I, 6 I':'Warunki kursowania sprawdź dla wybranego dnia'
 }));
 return {tc: mapping(tc,'7112'),wrz:mapping(direct,'7534')};
}
function rawRows(date){
 const legs=serviceLegs(date);
 return legs?[...legs.tc,...legs.wrz].sort((a,b)=>a.dep-b.dep):[];
}
window.PGPosterSTG={
 applies,serviceLegs,rawRows,
 validity:['2026-12-13','2027-03-13'],
 source:'PLK · odjazdy Starogard Gdański · plakat aktualizacja 1 XII 2026',
 verifiedToTczew:17,verifiedDirectWrzeszcz:1
};
})();