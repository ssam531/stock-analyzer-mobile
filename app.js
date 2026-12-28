'use strict';
/* QUOTE_RETRY_V10 */
const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)];
const number=x=>typeof x==='number'&&Number.isFinite(x);
const fmt=(x,n=2)=>number(x)?x.toLocaleString('ko-KR',{maximumFractionDigits:n}):'N/A';
const dateText=s=>String(s||'').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3');
const make=(tag,text='',className='')=>{const e=document.createElement(tag);e.textContent=text;e.className=className;return e};
let quoteOverlay=null, marketKey='', remembered=false, syncing=false;
let previewMode=true;
let snap=null, market='KOSPI', watchMode=false, limit=50, saved=new Set(), db=null, importing=false;
function openDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open('stockanalyzer-mobile',1);r.onupgradeneeded=()=>r.result.createObjectStore('local');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function get(key){return new Promise((res,rej)=>{const tx=db.transaction('local','readonly'),r=tx.objectStore('local').get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
function put(key,value){return new Promise((res,rej)=>{const tx=db.transaction('local','readwrite');tx.objectStore('local').put(value,key);tx.oncomplete=()=>res();tx.onabort=tx.onerror=()=>rej(tx.error||Error('저장 실패'));});}
function notify(text){$('#import-state').textContent=text;}
function validate(incoming,previous){
 if(!incoming||incoming.schema!==1||!['full','delta'].includes(incoming.kind)||!/^\d{8}$/.test(incoming.date)||!/^\d{8}$/.test(incoming.financial_date)||!/^[a-f0-9]{64}$/.test(incoming.id)||!Array.isArray(incoming.stocks)||!incoming.stocks.length||incoming.stocks.length>10000||!incoming.details||typeof incoming.details!=='object')throw Error('지원하지 않는 데이터 파일입니다.');
 if(previous&&incoming.date<previous.date)throw Error('기존 데이터보다 오래된 파일입니다.');
 let details;
 if(incoming.kind==='delta'){
  if(!previous||incoming.base_id!==previous.id)throw Error('변경 파일의 기준이 다릅니다. 해당 날짜의 전체 파일을 가져오세요.');
  if(!Array.isArray(incoming.removed)||incoming.removed.some(c=>!/^\d{6}$/.test(c)))throw Error('삭제 목록 오류');
  details={...previous.details};
  for(const code of incoming.removed)delete details[code];
  for(const [code,d] of Object.entries(incoming.details))details[code]=d;
 }else details=incoming.details;
 const codes=new Set();
 for(const s of incoming.stocks){
  if(!s||!/^\d{6}$/.test(s.code)||codes.has(s.code)||typeof s.name!=='string'||!['KOSPI','KOSDAQ'].includes(s.market))throw Error('종목 식별 오류');
  codes.add(s.code);
  const d=details[s.code];
  if(!d||typeof d.metrics!=='object'||!d.metrics||typeof d.scores!=='object'||!d.scores||!Array.isArray(d.chart)||!d.ownership||!Array.isArray(d.ownership.holders))throw Error('상세 정보 오류: '+s.code);
  if(incoming.kind==='full'&&d.price_date!==incoming.date)throw Error('기준일 불일치');
  if(incoming.kind==='delta')details[s.code]={...d,price_date:incoming.date};
 }
 if(Object.keys(details).length!==codes.size||Object.keys(details).some(c=>!codes.has(c)))throw Error('종목 목록과 상세 정보 불일치');
 return {schema:1,kind:'full',id:incoming.id,date:incoming.date,financial_date:incoming.financial_date,financial_update_date:incoming.financial_update_date,counts:incoming.counts||{},market_indices:incoming.market_indices||{},stocks:incoming.stocks,price_score_rules:incoming.price_score_rules||null,details};
}
function openSettings(){if(!$('#settings').open)$('#settings').showModal();}
$('#open-settings').onclick=$('#settings-tab').onclick=openSettings;
$('#first-import').onclick=openSettings;
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async()=>{
 const file=$('#file').files[0];$('#file').value='';if(!file||importing||syncing)return;
 importing=true;$('#import').disabled=true;notify('검증 및 저장 중…');
 try{
  if(!db)throw Error('기기 저장소를 사용할 수 없습니다.');
  if(file.size>250e6)throw Error('파일이 너무 큽니다.');
  const next=validate(JSON.parse(await file.text()),snap);
  await put('snapshot',next);snap=next;if(quoteOverlay?.base_id!==snap.id)quoteOverlay=null;limit=50;render();notify('저장 완료: '+dateText(snap.date)+' · '+fmt(snap.stocks.length,0)+'개');
 }catch(e){notify('가져오기 실패: '+e.message+' (기존 데이터 유지)');}
 finally{importing=false;$('#import').disabled=false;}
};
all('dialog .close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
function activeOverlay(){return snap&&quoteOverlay?.base_id===snap.id&&quoteOverlay.date>=snap.date?quoteOverlay:null;}
function activePreview(){const q=activeOverlay(),p=q?.preview;return p?.base_id===snap?.id&&p?.date===q?.date?p:null;}
function usingPreview(){return previewMode&&!!activePreview()?.ready;}
function visibleRows(){
 if(!usingPreview())return snap.stocks;
 const p=activePreview(),rows=snap.stocks.map(s=>{
  if(s.status!=='PROVISIONAL')return s;
  const result=p.results[s.code],q=activeOverlay().quotes[s.code];
  return result?.status==='PREVIEW'?{...s,score:result.total,rank:null,market_cap:q.market_cap}:{...s,status:'HOLD',score:null,rank:null};
 });
 for(const m of ['KOSPI','KOSDAQ']){
  const ranked=rows.filter(s=>s.market===m&&s.status==='PROVISIONAL').sort((a,b)=>b.score-a.score||a.code.localeCompare(b.code));
  ranked.forEach((s,i)=>{s.rank=i&&s.score===ranked[i-1].score?ranked[i-1].rank:i+1;});
 }
 return rows;
}
$('#show-preview').onclick=()=>{previewMode=true;limit=50;render();};
$('#show-base').onclick=()=>{previewMode=false;limit=50;render();};
function quoteFor(s){const overlay=activeOverlay(),q=overlay?.quotes[s.code];return q?{...q,date:overlay.date}:{price:s.price,change:s.change,market_cap:s.market_cap,date:snap.date,review:overlay?['최신 시세 미확인']:[]};}
function displayState(){
 const q=activeOverlay(),p=activePreview(),use=usingPreview();
 $('#snapshot-date').textContent=snap?'PC '+dateText(snap.date)+(q?' · 시세 '+dateText(q.date):' · 저장 데이터'):'저장 데이터 없음';
 $('#quote-day').max=window.MobileQuotes.target().replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
 $('#quote-day').min=snap?String(snap.date).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'):'';
 $('#quote-notice').hidden=!q;
 $('#quote-notice').textContent=q?'종가 '+dateText(q.date)+' · '+fmt(q.matched,0)+'개 확인 · 주식수 검토 '+fmt(q.review,0)+'개 · 미확인 '+fmt(q.missing,0)+'개(기존 시세 표시). '+(use?'검증된 종목만 최신 종가로 잠정 평가.':'점수·순위·시총 필터는 PC 평가 기준.')+'':'';

 $('#valuation-switch').hidden=!(p&&p.ready);
 $('#show-preview').setAttribute('aria-pressed',String(use));
 $('#show-base').setAttribute('aria-pressed',String(!use));
 $('#rank-basis').textContent=use?'최신 종가 잠정 평가':'PC 평가';
 $('#valuation-note').hidden=!q;
 $('#valuation-note').textContent=p?('종가 재평가 '+fmt(p.ready,0)+'개 · 보류 '+fmt(p.hold,0)+'개. 재무·전년도 PER·포워드 PER·지수는 PC 기준. 미확인 종목은 최신 순위에서 제외.'): '최신 시세만 반영됨. PC 평가 파일을 다시 가져와 재평가를 지원하세요.';
 $('#storage-state').textContent=snap?'평가 '+dateText(snap.date)+' / 재무 '+dateText(snap.financial_date)+' / 신규 반영 '+dateText(snap.financial_update_date||'없음'):'저장된 평가 데이터가 없습니다.';
}
function render(){
 displayState();$('#empty').hidden=!!snap;$('#overview').hidden=!snap;if(!snap)return;
 $('#index-strip').replaceChildren(...['KOSPI','KOSDAQ'].map(m=>{const d=snap.market_indices[m]||{},e=make('div','','index');e.append(make('small',m+(activeOverlay()?' · '+dateText(snap.date):'')),make('strong',fmt(d.close)));if(number(d.change_pct))e.append(make('span',(d.change_pct>0?'+':'')+fmt(d.change_pct)+'%',d.change_pct>=0?'up':'down'));return e;}));
 $('#counts').replaceChildren(...[['평가 대상',snap.stocks.length],['순위 산정',usingPreview()?activePreview().ready:(snap.counts.PROVISIONAL||0)]].map(([k,v])=>{const e=make('div','','count');e.append(make('small',k),make('strong',fmt(v,0)));return e;}));
 renderList();
}
function renderList(){
 if(!snap)return;all('[data-market]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.market===market)));
 const q=$('#search').value.trim().toLowerCase(), cap=Number($('#cap').value||0)*1e8, hasCap=cap>0;
 const rankable=s=>s.status==='PROVISIONAL'&&number(s.score);
 let rows=visibleRows().filter(s=>watchMode?saved.has(s.code):q?true:s.market===market&&rankable(s));
 if(q)rows=rows.filter(s=>s.code.includes(q)||s.name.toLowerCase().includes(q));
 if(hasCap)rows=rows.filter(s=>number(s.market_cap)&&s.market_cap>=cap);
 if(window.MobileFeatures)rows=rows.filter(s=>MobileFeatures.matches(s));
 rows.sort((a,b)=>Number(rankable(b))-Number(rankable(a))||(b.score??-Infinity)-(a.score??-Infinity)||a.code.localeCompare(b.code));
 $('#list-caption').textContent=(watchMode?'관심 종목':q?'검색 결과':market+' 순위')+' · '+fmt(rows.length,0)+'개'+(hasCap||window.MobileFeatures?.hasFilters()?' · 조건 재순위':'');
 $('#list').replaceChildren(...rows.slice(0,limit).map((s,i)=>{
  const e=make('div','','row'),company=make('button','','company');company.type='button';company.append(make('b',s.name),make('small',s.code+' · '+s.market));company.onclick=()=>openDetail(s);
  const v=quoteFor(s);const quote=make('div',fmt(v.price,0),'quote');quote.append(make('small',number(v.change)?(v.change>0?'+':'')+fmt(v.change)+'%':'N/A',v.change>0?'up':v.change<0?'down':''));if(activeOverlay())quote.append(make('small',dateText(v.date).slice(5)+(v.review.length?' ⚠':''),'quote-basis'));
  const rank=watchMode||q?fmt(s.rank,0):String(i+1);
  const score=make('button',rankable(s)?fmt(s.score,1):'—','score company');score.setAttribute('aria-label','평가 상세');score.onclick=()=>openDetail(s);
  e.append(make('span',rank,'rank'),company,quote,score,star(s));return e;
 }));
 if(!rows.length)$('#list').append(make('div','조건에 해당하는 종목이 없습니다.','empty-list'));
 $('#more').hidden=rows.length<=limit;
}
function star(s){const b=make('button',saved.has(s.code)?'★':'☆','star'+(saved.has(s.code)?' saved':''));b.setAttribute('aria-label',s.name+' 관심종목');b.setAttribute('aria-pressed',String(saved.has(s.code)));b.onclick=async()=>{const next=new Set(saved);next.has(s.code)?next.delete(s.code):next.add(s.code);try{await put('watch',[...next]);saved=next;renderList();b.textContent=saved.has(s.code)?'★':'☆';b.classList.toggle('saved',saved.has(s.code));b.setAttribute('aria-pressed',String(saved.has(s.code)));}catch(e){alert('관심종목 저장 실패');}};return b;}
all('[data-market]').forEach(b=>b.onclick=()=>{market=b.dataset.market;watchMode=false;limit=50;setTab();renderList();});
$('#search').oninput=$('#cap').oninput=()=>{limit=50;renderList();};
$('#more').onclick=()=>{limit+=50;renderList();};
function setTab(){$('#rank-tab').classList.toggle('active',!watchMode);$('#watch-tab').classList.toggle('active',watchMode);}
$('#rank-tab').onclick=$('#watch-tab').onclick=e=>{watchMode=e.currentTarget.id==='watch-tab';$('#search').value='';limit=50;setTab();renderList();};
const metrics=[
 ['PER_TTM','최근 4분기 PER','배','PER_SCORE'],['PER_ANNUAL','전년도 PER','배'],['FORWARD_PER','포워드 PER','배'],
 ['PBR','PBR','배','PBR_SCORE'],['DIVIDEND_YIELD','시가배당률','%','DIVIDEND_SCORE'],['QUICK_RATIO','당좌비율','%','QUICK_RATIO_SCORE'],['RESERVE_RATIO','유보율','%','RESERVE_RATIO_SCORE'],['DEBT_RATIO','부채비율','%','DEBT_RATIO_SCORE'],['NET_MARGIN_3Y','3년 순이익률','%','NET_MARGIN_SCORE'],['CURRENT_RATIO','유동비율','%'],['RECEIVABLES_TURNOVER','매출채권회전율','회'],['INVENTORY_TURNOVER','재고자산회전율','회']];
const scoreMax={REVENUE_ANNUAL_GROWTH_SCORE:6,REVENUE_ANNUAL_STABILITY_SCORE:6,REVENUE_QUARTER_SCORE:8,OPERATING_ANNUAL_GROWTH_SCORE:6,OPERATING_ANNUAL_STABILITY_SCORE:6,OPERATING_QUARTER_SCORE:8,NET_MARGIN_SCORE:5,QUICK_RATIO_SCORE:15,RESERVE_RATIO_SCORE:5,DEBT_RATIO_SCORE:10,PER_SCORE:5,PBR_SCORE:5,DIVIDEND_SCORE:15};
const scoreLabels={REVENUE_ANNUAL_GROWTH_SCORE:'연간 매출 성장',REVENUE_ANNUAL_STABILITY_SCORE:'연간 매출 안정성',REVENUE_QUARTER_SCORE:'분기 매출 성장',OPERATING_ANNUAL_GROWTH_SCORE:'연간 영업이익 성장',OPERATING_ANNUAL_STABILITY_SCORE:'연간 영업이익 안정성',OPERATING_QUARTER_SCORE:'분기 영업이익 성장',NET_MARGIN_SCORE:'순이익률',QUICK_RATIO_SCORE:'당좌비율',RESERVE_RATIO_SCORE:'유보율',DEBT_RATIO_SCORE:'부채비율',PER_SCORE:'PER',PBR_SCORE:'PBR',DIVIDEND_SCORE:'배당'};
function openDetail(s){
 const original=snap.details[s.code];if(!original)return;
 const result=usingPreview()?activePreview().results[s.code]:null;
 const d=result?.status==='PREVIEW'?{...original,metrics:{...original.metrics,...result.metrics},scores:result.scores}:original;
 $('#detail-name').textContent=s.name;
 $('#detail-sub').textContent=s.code+' · '+s.market+' · '+(d.period||'재무 미확인')+' · '+(d.scope==='CFS'?'연결':d.scope==='OFS'?'별도':'미확인')+' · '+(s.status==='PROVISIONAL'?'평가 '+fmt(s.score,2)+'점':'평가 보류/제외');
 const area=$('#detail-content');area.replaceChildren(make('p',d.business?.text||'사업 요약 없음','business'));
 const live=quoteFor(s), priceBox=make('div','','detail-quote');priceBox.append(make('small','종가 '+dateText(live.date)),make('b',fmt(live.price,0)+'원'),make('small','시총 '+(number(live.market_cap)?fmt(live.market_cap/1e8,0)+'억원':'N/A')+' · '+(live.review.join(' / ')||'')+' · PC 평가 '+dateText(snap.date)));area.append(priceBox);
 if(window.MobileFeatures)MobileFeatures.detail(area,s);
 if(result?.status==='HOLD')area.append(make('p','최신 종가 평가 보류: '+result.reason+'. 아래는 PC 평가 값입니다.','muted'));
 if(result?.status==='PREVIEW')area.append(make('p','최근 4분기 PER·PBR·배당 점수만 최신 종가로 잠정 계산. 나머지는 PC 기준.','muted'));
 const grid=make('div','','metrics');
 for(const [k,label,unit,score] of metrics){
  const item=make('div','','metric'),n=d.metrics[k];
  let value=number(n)?fmt(n)+unit:'N/A';
  if(k==='PER_TTM'&&d.valuation?.TTM_PER_STATUS==='NONPOSITIVE_TTM_PROFIT')value='적자 또는 0';
  if(k==='PER_ANNUAL'&&number(d.metrics.ANNUAL_NET_INCOME_LATEST)&&d.metrics.ANNUAL_NET_INCOME_LATEST<=0)value='적자 또는 0';
  item.append(make('small',label),make('strong',value));
  const scoreKey=k==='PER_ANNUAL'&&!d.valuation?.TTM_PER_STATUS?'PER_SCORE':k==='PER_TTM'&&!d.valuation?.TTM_PER_STATUS?null:score;
  if(scoreKey)item.append(make('span','평가 '+fmt(d.scores[scoreKey])+'/'+scoreMax[scoreKey]+'점'));
  grid.append(item);
 }
 area.append(grid);
 const details=make('details','','score-section');details.append(make('summary','항목별 평가 점수'));
 for(const [key,label] of Object.entries(scoreLabels)){const r=make('div','','owner-row');r.append(make('span',label),make('b',fmt(d.scores[key])+'/'+scoreMax[key]+'점'));details.append(r);}area.append(details);
 const block=make('div','','chart-block'),select=make('select'),canvas=make('canvas'),meta=make('p','','muted chart-meta');
 const opts=[...metrics.filter(x=>!['PER_TTM','PER_ANNUAL','FORWARD_PER','PBR','DIVIDEND_YIELD'].includes(x[0])),['REVENUE_QUARTER','분기 매출','억원'],['OPERATING_INCOME_QUARTER','분기 영업이익','억원'],['NET_INCOME_QUARTER','분기 순이익','억원']];
 for(const [k,label] of opts){const option=make('option',label);option.value=k;select.append(option);}
 select.setAttribute('aria-label','재무 그래프 지표');block.append(make('h3','재무 추이'),select,canvas,meta);area.append(block);
 const owners=make('div','','owners');owners.append(make('h3','주주 구성'),make('p',d.ownership.period||'기준일 미확인','muted'));
 for(const o of d.ownership.holders){const r=make('div','','owner-row');r.append(make('span',o.name||'—'),make('b',number(o.pct)?fmt(o.pct)+'%':'N/A'));owners.append(r);if(number(o.pct)&&o.pct>=0&&o.pct<=100){const bar=make('div','','owner-bar'),p=make('progress');p.max=100;p.value=o.pct;bar.append(p);owners.append(bar);}}
 if(!d.ownership.holders.length)owners.append(make('p','확인된 주주 정보 없음','muted'));area.append(owners);
 if(!$('#detail').open)$('#detail').showModal();
 let points=[];const redraw=()=>{const def=opts.find(x=>x[0]===select.value);points=d.chart.map(r=>({date:r.PERIOD_END,value:r.STATUS==='OK'&&number(r[def[0]])?r[def[0]]/(def[2]==='억원'?1e8:1):null}));draw(canvas,points,def[2]);meta.textContent='그래프를 터치하면 해당 분기 수치가 표시됩니다.';};
 if(window.MobileFeatures){
  const interactive=make('div');canvas.replaceWith(interactive);meta.remove();
  const paint=()=>{const def=opts.find(x=>x[0]===select.value);interactive.replaceChildren();MobileFeatures.chart(interactive,d.chart.map(r=>({date:r.PERIOD_END,value:r.STATUS==='OK'&&number(r[def[0]])?r[def[0]]/(def[2]==='억원'?1e8:1):null})), 'quarter');};select.onchange=paint;paint();return;
 }
 select.onchange=redraw;canvas.onpointerdown=ev=>{const rect=canvas.getBoundingClientRect(),idx=Math.round((ev.clientX-rect.left-48)/(rect.width-60)*Math.max(1,points.length-1)),p=points[Math.max(0,Math.min(points.length-1,idx))];if(p)meta.textContent=p.date+' · '+fmt(p.value)+(opts.find(x=>x[0]===select.value)[2]);};requestAnimationFrame(redraw);
}
function draw(canvas,points,unit){
 const w=canvas.clientWidth,h=210,ratio=Math.min(devicePixelRatio||1,3);
 canvas.width=w*ratio;canvas.height=h*ratio;const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);ctx.font='11px sans-serif';ctx.fillStyle='#687d75';
 const valid=points.filter(p=>number(p.value));if(!valid.length){ctx.fillText('확인된 데이터 없음',12,30);return;}
 let min=Math.min(...valid.map(p=>p.value)),max=Math.max(...valid.map(p=>p.value));if(min===max){min-=1;max+=1;}
 const L=48,R=w-12,T=14,B=h-28, X=i=>L+i*(R-L)/Math.max(1,points.length-1),Y=v=>B-(v-min)/(max-min)*(B-T);
 for(let i=0;i<=4;i++){const y=T+(B-T)*i/4,v=max-(max-min)*i/4;ctx.strokeStyle='#e4ece8';ctx.beginPath();ctx.moveTo(L,y);ctx.lineTo(R,y);ctx.stroke();ctx.fillText(fmt(v,1),0,y+4);}
 ctx.strokeStyle='#126a60';ctx.lineWidth=2;ctx.beginPath();let prev=false;points.forEach((p,i)=>{if(!number(p.value)){prev=false;return;}const x=X(i),y=Y(p.value);if(prev)ctx.lineTo(x,y);else ctx.moveTo(x,y);prev=true;});ctx.stroke();
 points.forEach((p,i)=>{if(number(p.value)){ctx.fillStyle='#126a60';ctx.beginPath();ctx.arc(X(i),Y(p.value),2,0,Math.PI*2);ctx.fill();}});
 ctx.fillStyle='#687d75';ctx.fillText(points[0].date||'',L,h-7);ctx.textAlign='right';ctx.fillText(points.at(-1).date||'',R,h-7);
}
async function syncQuotes(auto=false){
 if(!db||!snap||syncing||importing)return;
 if(auto&&(!remembered||!marketKey||!navigator.onLine||document.visibilityState!=='visible'))return;
 const targetDay=MobileQuotes.target();
 $('#quote-day').max=targetDay.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
 const lastDate=activeOverlay()?.date||snap.date;
 if(auto&&lastDate>=targetDay)return;
 // Prevent simultaneous timer, foreground, and manual requests during storage lookup.
 syncing=true;
 if(auto){
  const stamp=await get('quote-attempt').catch(()=>null);
  if(!MobileQuotes.shouldAuto(snap,activeOverlay(),stamp)){syncing=false;return;}
 }
 const base=snap,typed=$('#market-key').value.trim(),key=typed||marketKey;
 const state=$('#quote-state');
 if(!key){syncing=false;if(!auto)state.textContent='공공데이터 인증키를 입력해 주세요.';return;}
 if(!base.stocks.some(r=>r.quote_anchor)){state.textContent='증권 식별정보가 없습니다. PC에서 새 전체 평가 파일을 내보내고 다시 가져오세요.';syncing=false;return;}
 syncing=true;$('#sync-quotes').disabled=true;$('#import').disabled=true;
 try{
  if(!auto){
   $('#market-key').value='';marketKey=key;
   remembered=$('#remember-key').checked;
   await put('market-key',remembered?key:null);
  }
  await put('quote-attempt',{base_id:base.id,target:targetDay,time:Date.now()});
  const requested=auto?null:($('#quote-day').value.replaceAll('-','')||null);
  state.textContent='시세 확인 중…';
  const next=await MobileQuotes.latest(base,key,activeOverlay(),(kind,count,total)=>{state.textContent=kind.toUpperCase()+' '+fmt(count,0)+' / '+fmt(total,0);},requested);
  if(!next){state.textContent='목표 '+dateText(targetDay)+' 자료 미제공 또는 미완료 · 기존 '+dateText(activeOverlay()?.date||base.date)+' 유지 · 제공 후 자동 갱신 · 10~30분 간격 확인';return;}
  if(snap.id!==base.id)throw Error('평가 데이터가 바뀌었습니다. 다시 실행하세요.');
  await put('quote-overlay',next);quoteOverlay=next;render();
  if(window.MobileFeatures)try{await MobileFeatures.record(next);}catch(e){console.warn('Local chart history save failed');}
  if($('#detail').open)$('#detail').close();
  state.textContent='저장 완료: '+dateText(next.date)+' · '+fmt(next.matched,0)+'개 · 주식수 검토 '+fmt(next.review,0)+'개 · '+(next.preview?'잠정 재평가 '+fmt(next.preview.ready,0)+'개 / 보류 '+fmt(next.preview.hold,0)+'개':'기존 평가 점수 유지');
 }catch(e){state.textContent='업데이트 보류: '+e.message+' (기존 데이터 유지)';}
 finally{syncing=false;$('#sync-quotes').disabled=false;$('#import').disabled=false;}
}
$('#sync-quotes').onclick=()=>syncQuotes(false);
$('#clear-key').onclick=async()=>{if(syncing)return;try{await put('market-key',null);marketKey='';remembered=false;$('#remember-key').checked=false;$('#market-key').value='';$('#quote-state').textContent='저장 인증키 삭제 완료';}catch(e){$('#quote-state').textContent='키 삭제 실패';}};
function autoQuoteCheck(){if(document.visibilityState==='visible')syncQuotes(true).catch(()=>{});}
document.addEventListener('visibilitychange',autoQuoteCheck);
window.addEventListener('pageshow',autoQuoteCheck);
window.addEventListener('online',autoQuoteCheck);
// iOS can suspend a background web app; this timer only checks while visible.
// The attempt timestamp limits actual calls to once per 10–30 minutes per target.
setInterval(autoQuoteCheck,60000);
(async()=>{
 try{db=await openDB();saved=new Set(await get('watch')||[]);snap=await get('snapshot')||null;quoteOverlay=await get('quote-overlay')||null;marketKey=await get('market-key')||'';remembered=!!marketKey;$('#remember-key').checked=remembered;render();if(window.MobileFeatures)await MobileFeatures.init();if(remembered)syncQuotes(true).catch(()=>{});}catch(e){notify('기기 저장소 오류: '+e.message);}
 if('serviceWorker' in navigator&&isSecureContext){
  const state=$('#offline-state');
  let manual=false;
  navigator.serviceWorker.addEventListener('message',e=>{if(e.data?.type==='STOCK_SHELL_READY')state.textContent='앱 화면 버전 '+e.data.version+' · 기기 데이터 유지';});
  navigator.serviceWorker.addEventListener('controllerchange',()=>{state.textContent='새 화면 설치 완료. 창을 닫고 다시 열면 적용됩니다.';if(manual&&!syncing&&!importing)location.reload();});
  try{
   const reg=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
   await navigator.serviceWorker.ready;
   state.textContent='앱 화면 버전 v10 · 오프라인 준비 완료';
   navigator.serviceWorker.controller?.postMessage({type:'STOCK_SHELL_VERSION'});
   reg.update().catch(()=>{});
   $('#refresh-shell').onclick=async()=>{
    if(syncing||importing){state.textContent='파일 가져오기 또는 종가 갱신이 끝난 후 다시 시도하세요.';return;}
    manual=true;state.textContent='새 화면 확인 중…';
    try{await reg.update();if(reg.installing||reg.waiting)state.textContent='새 화면 설치 중…';else{manual=false;location.reload();}}catch(e){manual=false;state.textContent='화면 갱신 확인 실패 · 기존 데이터 유지';}
   };
  }catch(e){state.textContent='오프라인 설치 실패: '+e.message;}
 }else $('#offline-state').textContent='오프라인 설치는 HTTPS 주소에서 지원됩니다.';
})();
