'use strict';
(function(){
const H=window.MobileHistory,P=window.MobilePaper;
let pack=null,header=null,recent={},accounts=[],selected=null,paperBusy=false,initialized=false,initPromise=null;
const fields=[
 ['ttm_revenue','4분기 매출 ≥ (억)',1e8,'min'],['ttm_per','TTM PER ≤ (배)',1,'max'],['pbr','PBR ≤ (배)',1,'max'],['dividend_yield','배당률 ≥ (%)',1,'min'],['quick_ratio','당좌비율 ≥ (%)',1,'min'],['debt_ratio','부채비율 ≤ (%)',1,'max'],['score','총점 ≥ (점)',1,'min']
];
const values={};const controls=$('#filter-fields');
for(const [k,label] of fields){const box=make('label',label),input=make('input');input.type='number';input.min=k==='score'?'-1000':'0';input.step='any';input.placeholder='제한 없음';input.setAttribute('aria-label',label);input.oninput=()=>{values[k]=input.value;limit=50;renderList();};box.append(input);controls.append(box);}
$('#filter-reset').onclick=()=>{for(const i of controls.querySelectorAll('input'))i.value='';for(const k in values)delete values[k];$('#cap').value='';limit=50;renderList();};
function hasFilters(){return Object.values(values).some(v=>v!=='');}
function matches(s){
 const result=usingPreview()?activePreview()?.results[s.code]:null;
 const live=result?.status==='PREVIEW'?{ttm_per:result.metrics.PER_TTM,pbr:result.metrics.PBR,dividend_yield:result.metrics.DIVIDEND_YIELD}:{};
 return fields.every(([k,,scale,op])=>{
  if(values[k]===undefined||values[k]==='')return true;
  const v=Object.hasOwn(live,k)?live[k]:s[k],bound=Number(values[k])*scale;
  return number(v)&&Number.isFinite(bound)&&(k==='score'||bound>=0)&&(!['pbr','ttm_per'].includes(k)||v>0)&&(op==='min'?v>=bound:v<=bound);
 });
}
function historyStatus(){ $('#history-state').textContent=header?'저장 완료: '+dateText(header.date)+' · '+fmt(header.dates.length,0)+'거래일 · '+fmt(pack.size/1e6,1)+' MB':'주가 이력 파일 없음 (앱에서 갱신한 종가만 사용)';}
async function init(){
 if(initPromise)return initPromise;
 initPromise=(async()=>{
  if(!db)return;
  try{const stored=await get('history-pack');if(stored){header=await H.readHeader(stored);pack=stored;}}
  catch(e){header=null;pack=null;}
  recent=await get('history-recent').catch(()=>null)||{};
  accounts=await get('paper-accounts').catch(()=>null)||[];
  if(!Array.isArray(accounts))accounts=[];
  historyStatus();initialized=true;
 })();return initPromise;
}
$('#import-history').onclick=()=>$('#history-file').click();
$('#history-file').onchange=async()=>{
 const f=$('#history-file').files[0];$('#history-file').value='';if(!f||!db)return;
 $('#history-state').textContent='파일 검증 및 저장 중…';
 try{
  await init();const h=await H.readHeader(f);if(header&&h.date<header.date)throw Error('기존보다 오래된 파일');
  await put('history-pack',f);pack=f;header=h;historyStatus();
 }catch(e){$('#history-state').textContent='가져오기 실패: '+e.message+' (기존 파일 유지)';}
};
async function record(next){
 await init();if(!next?.date||!next.quotes)return;
 const scores={};for(const [c,r] of Object.entries(next.preview?.results||{}))if(r.status==='PREVIEW'&&number(r.total))scores[c]=r.total;
 const fresh={...recent,[next.date]:{quotes:next.quotes,scores}};
 const keys=Object.keys(fresh).sort();for(const d of keys.slice(0,Math.max(0,keys.length-260)))delete fresh[d];
 await put('history-recent',fresh);recent=fresh;
}
function stockFor(c){return snap?.stocks.find(s=>s.code===c);}
async function stockRows(c,isin){
 await init();const a=pack&&header?await H.rows(pack,header,c,isin):[];
 const r=H.latestRows(recent,c,isin).filter(x=>!header||x.date>header.date);
 const q=activeOverlay();if(q?.quotes[c]?.isin===isin&&(!header||q.date>header.date))r.push(...H.latestRows({[q.date]:{quotes:q.quotes}},c,isin));
 return H.combine(a,r);
}
function chart(parent,rows,kind='price'){
 const box=make('div','','plot-container'),canvas=make('canvas','','interactive-chart'),bar=make('div','','range-tools'),meta=make('p','','muted'),slider=make('input');slider.type='range';slider.setAttribute('aria-label','차트 구간 이동');
 let size=Math.min(rows.length,kind==='price'?120:rows.length),start=Math.max(0,rows.length-size),selectedIndex=null,drag=null;
 function range(n){size=Math.min(rows.length,Math.max(2,n));start=Math.max(0,rows.length-size);selectedIndex=null;drawChart();}
 for(const [label,n] of (kind==='price'?[['1개월',22],['3개월',66],['6개월',132],['1년',250],['5년',rows.length]]:kind==='quarter'?[['1년',4],['3년',12],['전체',rows.length]]:[['30개',30],['90개',90],['전체',rows.length]])){
  const b=make('button',label);b.onclick=()=>range(n);bar.append(b);
 }
 box.append(bar,canvas,slider,meta);parent.append(box);
 slider.min='0';slider.step='1';slider.oninput=()=>{start=Number(slider.value);selectedIndex=null;drawChart();};
 function drawChart(){
  if(!canvas.isConnected)return;const w=canvas.clientWidth||300,h=kind==='price'?242:210,dpr=Math.min(devicePixelRatio||1,2),ctx=canvas.getContext('2d');
  canvas.width=w*dpr;canvas.height=h*dpr;ctx.scale(dpr,dpr);ctx.font='11px sans-serif';const show=rows.slice(start,start+size);
  slider.max=String(Math.max(0,rows.length-size));slider.value=String(start);slider.disabled=rows.length<=size;
  const vals=show.flatMap(r=>kind==='price'?[r.low,r.high,r.close].filter(number):[r.value].filter(number));if(!vals.length){ctx.fillText('확인된 데이터 없음',12,30);return;}
  let min=Math.min(...vals),max=Math.max(...vals);if(min===max){min-=1;max+=1;}
  const L=52,R=w-12,T=15,B=h-26,X=i=>L+(R-L)*i/Math.max(1,show.length-1),Y=v=>B-(B-T)*(v-min)/(max-min);
  ctx.fillStyle='#687d75';ctx.strokeStyle='#e1e9e5';for(let i=0;i<=4;i++){const y=T+(B-T)*i/4;ctx.beginPath();ctx.moveTo(L,y);ctx.lineTo(R,y);ctx.stroke();ctx.fillText(fmt(max-(max-min)*i/4,1),0,y+4);}
  if(kind==='price'&&show.length<=180){
   show.forEach((r,i)=>{if(r.quality!==1)return;const x=X(i);ctx.strokeStyle=ctx.fillStyle=r.close>=r.open?'#bd3035':'#1c62af';ctx.beginPath();ctx.moveTo(x,Y(r.high));ctx.lineTo(x,Y(r.low));ctx.stroke();const bw=Math.max(1,Math.min(8,(R-L)/show.length*.7));ctx.fillRect(x-bw/2,Math.min(Y(r.open),Y(r.close)),bw,Math.max(1,Math.abs(Y(r.open)-Y(r.close))));});
  } else {ctx.strokeStyle='#126a60';ctx.lineWidth=1.7;ctx.beginPath();let prior=false;show.forEach((r,i)=>{const v=kind==='price'?r.close:r.value;if(!number(v)){prior=false;return;}if(prior)ctx.lineTo(X(i),Y(v));else ctx.moveTo(X(i),Y(v));prior=true;});ctx.stroke();}
  if(kind==='price')show.forEach((r,i)=>{if(i&&r.shares&&show[i-1].shares&&r.shares!==show[i-1].shares){ctx.strokeStyle='#b28226';ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(X(i),T);ctx.lineTo(X(i),B);ctx.stroke();ctx.setLineDash([]);}});
  ctx.fillStyle='#687d75';ctx.fillText(dateText(show[0].date),L,h-6);ctx.textAlign='right';ctx.fillText(dateText(show.at(-1).date),R,h-6);
  if(selectedIndex!==null&&show[selectedIndex]){const r=show[selectedIndex],x=X(selectedIndex),v=kind==='price'?r.close:r.value;ctx.strokeStyle='#526b63';ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(x,T);ctx.lineTo(x,B);if(number(v)){ctx.moveTo(L,Y(v));ctx.lineTo(R,Y(v));}ctx.stroke();ctx.setLineDash([]);meta.textContent=dateText(r.date)+' · '+(kind==='price'?'종가 '+fmt(r.close,0)+'원 / 거래량 '+fmt(r.volume,0):fmt(v));}
  else meta.textContent=dateText(show[0].date)+' ~ '+dateText(show.at(-1).date);
 }
 function select(e){let x=e.clientX-canvas.getBoundingClientRect().left;selectedIndex=Math.max(0,Math.min(size-1,Math.round((x-52)/Math.max(1,canvas.clientWidth-64)*(size-1))));drawChart();}
 canvas.onpointerdown=e=>{drag={x:e.clientX,start};canvas.setPointerCapture(e.pointerId);select(e);};
 canvas.onpointermove=e=>{if(drag&&Math.abs(e.clientX-drag.x)>8){start=Math.max(0,Math.min(rows.length-size,Math.round(drag.start+(drag.x-e.clientX)*size/Math.max(1,canvas.clientWidth-64))));selectedIndex=null;drawChart();}else select(e);};
 canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
 canvas.onwheel=e=>{e.preventDefault();const old=size;size=Math.min(rows.length,Math.max(2,Math.round(size*(e.deltaY>0?1.25:.8))));start=Math.max(0,Math.min(rows.length-size,start+Math.round((old-size)/2)));selectedIndex=null;drawChart();};
 requestAnimationFrame(drawChart);
 return box;
}
async function detail(area,s){
 const block=make('section','','chart-block');block.append(make('h3','주가 추이'),make('p','주가 확인 중…','muted'));area.append(block);
 try{
  await init();if(!block.isConnected)return;
  const rows=await stockRows(s.code,s.quote_anchor?.isin);
  if(!block.isConnected)return;
  block.replaceChildren(make('h3','주가 추이'));
  if(rows.length){
   const note=make('p','원주가 · 노란 점선은 상장주식수 변경.','muted'),wrap=make('div');let adjusted=false;
   const toggle=make('button','검증된 분할 수정주가 보기','more');toggle.onclick=()=>{
    adjusted=!adjusted;wrap.replaceChildren();let factor=1;
    const rr=adjusted?[...rows].reverse().map(r=>{const v={...r};for(const k of ['open','high','low','close'])if(number(v[k]))v[k]*=factor;if(r.split)factor*=r.split[1]/r.split[0];return v;}).reverse():rows;
    chart(wrap,rr);toggle.textContent=adjusted?'원주가 보기':'검증된 분할 수정주가 보기';note.textContent=adjusted?'검증된 분할·병합만 수정. 배당·미확인 기업행위 미조정.':'원주가 · 노란 점선은 상장주식수 변경.';
   };
   block.append(toggle,wrap,note);chart(wrap,rows);toggle.hidden=!rows.some(r=>r.split);
  }
  else block.append(make('p','주가 이력 파일을 가져오거나 종가를 갱신해 주세요.','muted'));
  const pc=header?.stocks?.[s.code]?.[0]===s.quote_anchor?.isin?(header.scores?.[s.code]||[]):[];
  const points=H.combine(pc.map(([date,value])=>({date,value})),Object.entries(recent).flatMap(([date,r])=>number(r.scores?.[s.code])&&r.quotes?.[s.code]?.isin===s.quote_anchor?.isin?[{date,value:r.scores[s.code]}]:[]));
  if(points.length){const sb=make('section','','chart-block');sb.append(make('h3','평가 점수 이력'));chart(sb,points,'score');sb.append(make('p','PC 실제 저장 평가 + 아이폰 잠정 종가 평가. 과거 미수집 날짜는 추정하지 않음.','muted'));block.after(sb);}
  const b=make('button','모의투자에 추가','more');b.onclick=()=>{if($('#detail').open)$('#detail').close();openPaper(s.code);};block.append(b);
 }catch(e){block.replaceChildren(make('h3','주가 추이'),make('p','주가 이력 조회 실패: '+e.message,'muted'));}
}
function latestDate(){return [snap?.date,header?.date,activeOverlay()?.date,...Object.keys(recent)].filter(Boolean).sort().at(-1)||'';}
function field(label,type='text',value=''){const l=make('label',label),i=make('input');i.type=type;i.value=value;l.append(i);return [l,i];}
function safeDate(d){return d.replaceAll('-','');}
async function historyFor(account,extra){
 const ids=new Map(account.trades.map(t=>[t.code,t.isin]));if(extra)ids.set(extra.code,extra.isin);
 const out={};for(const [c,isin] of ids)out[c]=await stockRows(c,isin);
 // Add known complete market dates, so missing observations in held positions are flagged.
 out._calendar=(header?.dates||[]).map(date=>({date}));return out;
}
async function saveAccounts(next){await put('paper-accounts',next);accounts=next;}
async function openPaper(pref=''){
 if(!db||!snap){alert('평가 데이터를 먼저 가져오세요.');return;}
 if(!$('#paper').open)$('#paper').showModal();await init();await renderPaper(pref);
}
$('#paper-tab').onclick=()=>openPaper();
async function renderPaper(pref=''){
 const area=$('#paper-content');area.replaceChildren();
 const select=make('select');for(const a of accounts){const o=make('option',a.name);o.value=a.id;select.append(o);}
 if(!accounts.some(a=>a.id===selected))selected=accounts.at(-1)?.id||null;
 if(selected)select.value=selected;select.onchange=()=>{selected=select.value;renderPaper();};
 if(accounts.length)area.append(select);
 const create=make('details','','paper-card');create.append(make('summary','새 모의계좌 만들기'));
 const [nl,n]=field('계좌 이름','text','나의 모의투자'),[cl,c]=field('시작 현금 (원)','number','10000000'),[sl,st]=field('시작일','date',latestDate().replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'));
 const cb=make('button','계좌 생성','primary');create.append(nl,cl,sl,cb);area.append(create);if(!accounts.length)create.open=true;
 cb.onclick=async()=>{
  if(paperBusy)return;paperBusy=true;
  try{const capital=Number(c.value),start=safeDate(st.value);if(!n.value.trim()||!Number.isSafeInteger(capital)||capital<=0||capital>1e12||!/^\d{8}$/.test(start)||start>latestDate())throw Error('계좌 이름, 현금, 시작일을 확인하세요.');
   const a={id:crypto.randomUUID(),name:n.value.trim().slice(0,60),capital,start,trades:[]};await saveAccounts([...accounts,a]);selected=a.id;await renderPaper(pref);
  }catch(e){alert(e.message);}finally{paperBusy=false;}
 };
 const a=accounts.find(x=>x.id===selected);if(!a)return;
 const info=make('p','확인된 종가에 가상 체결하며 수수료·세금·배당은 제외합니다. 미확인 기업행위/누락 시세는 보류됩니다. 앱을 열지 않은 거래일은 PC 이력을 가져와 보완하세요.','muted');area.append(info);
 const [el,end]=field('평가 종료일','date',latestDate().replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3'));area.append(el);
 const summary=make('section','','paper-card');area.append(summary);
 const trade=make('section','','paper-card');trade.append(make('h3','가상 매매'));
 const [dl,d]=field('체결 거래일','date',end.value),[kl,k]=field('종목코드 (6자리)','text',pref),[ql,q]=field('수량 (주)','number','1');const side=make('select');for(const [v,l] of [['BUY','매수'],['SELL','매도']]){const o=make('option',l);o.value=v;side.append(o);}
 const preview=make('p','거래일과 종목코드 입력','muted'),priceButton=make('button','체결가 확인','more'),submit=make('button','모의 매매 기록','primary');
 trade.append(dl,kl,ql,side,preview,priceButton,submit);area.append(trade);
 let cache=await historyFor(a);
 async function mark(){
  try{
   const ed=safeDate(end.value);if(ed>latestDate())throw Error('평가일 이후 시세 없음');
   const rr=P.replay(a,cache,ed),gain=rr.total===null?null:rr.total-a.capital;
   summary.replaceChildren(make('small',a.name+' · '+dateText(ed)),make('h2',rr.total===null?'평가 보류':fmt(rr.total,0)+'원'),make('p',gain===null?'수익률 N/A':fmt(gain,0)+'원 · '+fmt(gain/a.capital*100)+'%',gain>=0?'up':'down'));
   const g=make('div','','paper-grid');for(const [l,v] of [['시작 현금',a.capital],['보유 현금',rr.cash],['실현 손익',rr.realized]]){const box=make('div','','metric');box.append(make('small',l),make('strong',fmt(v,0)+'원'));g.append(box);}summary.append(g);
   if(rr.warnings.length)summary.append(make('p',rr.warnings.join(' / '),'muted'));
   for(const [code,p] of Object.entries(rr.positions)){const line=make('div','','paper-position');line.append(make('b',p.name+' '+fmt(p.qty,0)+'주'),make('span','평단 '+fmt(p.cost/p.qty,0)+' · 평가 '+(p.mark?fmt(p.qty*p.mark,0)+'원':'보류')));summary.append(line);}
   if(rr.series.some(r=>number(r.value))){const b=make('div','','chart-block');b.append(make('h3','자산 변화'));chart(b,rr.series,'score');summary.append(b);}
  }catch(e){summary.replaceChildren(make('p',e.message,'muted'));}
 }
 end.onchange=mark;await mark();
 async function requestTrade(){
  const s=stockFor(k.value.trim()),dt=safeDate(d.value),qty=Number(q.value);
  if(!s?.quote_anchor||!Number.isSafeInteger(qty)||qty<=0||dt<a.start||dt>latestDate()||dt<(a.trades.at(-1)?.date||a.start))throw Error('종목코드, 수량, 거래일을 확인하세요. 기존 기록보다 이전 매매는 추가할 수 없습니다.');
  const h=await historyFor(a,{code:s.code,isin:s.quote_anchor.isin}),r=h[s.code].find(x=>x.date===dt);
  if(!r||r.quality!==1||r.review?.length||!r.close)throw Error('해당 거래일의 검증된 체결가 없음');
  const t={code:s.code,name:s.name,isin:s.quote_anchor.isin,date:dt,qty,side:side.value,price:r.close};
  const next={...a,trades:[...a.trades,t]};P.replay(next,h,dt);return {next,t};
 }
 priceButton.onclick=async()=>{try{const {t}=await requestTrade();preview.textContent=t.name+' · '+fmt(t.price,0)+'원 × '+t.qty+'주 = '+fmt(t.price*t.qty,0)+'원';}catch(e){preview.textContent=e.message;}};
 submit.onclick=async()=>{if(paperBusy)return;paperBusy=true;try{const {next,t}=await requestTrade();if(!confirm(t.name+' '+t.qty+'주 '+(t.side==='BUY'?'매수':'매도')+' · '+fmt(t.price,0)+'원에 기록할까요?'))return;await saveAccounts(accounts.map(x=>x.id===a.id?next:x));await renderPaper();}catch(e){alert(e.message);}finally{paperBusy=false;}};
 const ledger=make('section','','paper-card');ledger.append(make('h3','거래 내역'));for(const t of [...a.trades].reverse()){const l=make('p',dateText(t.date)+' · '+t.name+' · '+(t.side==='BUY'?'매수':'매도')+' '+t.qty+'주 / '+fmt(t.price,0)+'원');ledger.append(l);}
 if(a.trades.length){const undo=make('button','마지막 거래 취소','more');undo.onclick=async()=>{if(paperBusy||!confirm('마지막 거래 한 건을 취소할까요?'))return;paperBusy=true;try{await saveAccounts(accounts.map(x=>x.id===a.id?{...a,trades:a.trades.slice(0,-1)}:x));await renderPaper();}catch(e){alert(e.message);}finally{paperBusy=false;}};ledger.append(undo);}area.append(ledger);
}
$('#index-history').onclick=async()=>{
 await init();const area=$('#index-content');area.replaceChildren();
 if(!$('#index-dialog').open)$('#index-dialog').showModal();
 for(const [i,name] of ['KOSPI','KOSDAQ'].entries()){
  const b=make('section','','chart-block');b.append(make('h3',name));area.append(b);
  const points=Object.entries(header?.indices||{}).sort().flatMap(([date,v])=>number(v[i])?[{date,value:v[i]}]:[]);
  if(points.length)chart(b,points,'score');else b.append(make('p','PC 주가 이력 파일에서 지수 데이터 확인','muted'));
 }
};
window.MobileFeatures={init,record,detail,matches,hasFilters,chart};
if(db)init().then(()=>render()).catch(()=>{});
})();
