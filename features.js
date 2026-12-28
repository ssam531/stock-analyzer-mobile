'use strict';
/* PAPER_UI_V8 */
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
function isoDate(d){return d.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');}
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
$('#paper-tab').onclick=()=>openPaper().catch(e=>alert('모의투자 열기 실패: '+e.message));
async function renderPaper(pref=''){
 const area=$('#paper-content');area.replaceChildren();
 const token=Symbol();area.paperToken=token;
 const alive=()=>area.paperToken===token;
 const select=make('select');select.setAttribute('aria-label','모의계좌 선택');
 for(const a of accounts){const o=make('option',a.name);o.value=a.id;select.append(o);}
 if(!accounts.some(a=>a.id===selected))selected=accounts.at(-1)?.id||null;
 if(selected)select.value=selected;select.onchange=()=>{selected=select.value;renderPaper().catch(e=>alert(e.message));};
 const accountBar=make('div','','paper-account-bar');
 if(accounts.length)accountBar.append(select);
 const create=make('details','','paper-create');create.append(make('summary',accounts.length?'+ 새 계좌':'모의계좌 만들기'));
 const [nl,n]=field('계좌 이름','text','나의 모의투자'),[cl,c]=field('시작 현금 (원)','text','10,000,000'),[sl,st]=field('시작일','date',isoDate(latestDate()));
 c.inputMode='numeric';st.max=isoDate(latestDate());const cb=make('button','계좌 생성','primary');create.append(nl,cl,sl,cb);accountBar.append(create);area.append(accountBar);if(!accounts.length)create.open=true;
 cb.onclick=async()=>{
  if(paperBusy)return;paperBusy=true;
  try{const capital=P.parseOrderInteger(c.value),start=safeDate(st.value);if(!n.value.trim()||capital>1e12||!/^\d{8}$/.test(start)||start>latestDate())throw Error('계좌 이름, 현금, 시작일을 확인하세요.');
   const a={id:crypto.randomUUID(),name:n.value.trim().slice(0,60),capital,start,trades:[]};await saveAccounts([...accounts,a]);selected=a.id;await renderPaper(pref);
  }catch(e){alert(e.message);}finally{paperBusy=false;}
 };
 const a=accounts.find(x=>x.id===selected);if(!a)return;
 const summary=make('section','','paper-asset'),[el,end]=field('평가일','date',isoDate(latestDate()));
 end.min=isoDate(a.start);end.max=isoDate(latestDate());el.className='paper-date';
 const assetHead=make('div','','paper-section-head');assetHead.append(make('h3','내 자산'),el);summary.append(assetHead);
 const balance=make('div','','paper-balance');balance.append(make('p','평가 중…'));summary.append(balance);area.append(summary);
 const holdings=make('section','','paper-card');holdings.append(make('h3','보유 종목'));const holdingList=make('div');holdings.append(holdingList);area.append(holdings);
 const trade=make('section','','paper-card paper-order');trade.append(make('h3','주문'));
 const sides=make('div','','paper-segments side-segments'),buy=make('button','매수'),sell=make('button','매도');sides.append(buy,sell);trade.append(sides);
 const [kl,k]=field('종목명 또는 종목코드','search','');k.placeholder='예: 삼성전자, 005930';k.autocomplete='off';k.spellcheck=false;
 const results=make('div','','paper-search-results');results.setAttribute('aria-label','종목 검색 결과');
 const picked=make('div','','paper-picked');picked.hidden=true;trade.append(kl,results,picked);
 const [dl,d]=field('체결 거래일','date',end.value);d.min=isoDate(a.trades.at(-1)?.date||a.start);d.max=isoDate(latestDate());trade.append(dl);
 const modeBar=make('div','','paper-segments'),amountMode=make('button','금액 주문'),qtyMode=make('button','수량 주문');modeBar.append(amountMode,qtyMode);
 const [ql,q]=field('주문 금액 (원)','text','');q.inputMode='numeric';q.placeholder='금액 입력';trade.append(modeBar,ql);
 const quick=make('div','','paper-quick');trade.append(quick);
 const preview=make('div','','paper-estimate');preview.setAttribute('role','status');
 const retry=make('button','체결가 다시 확인','more');retry.type='button';
 const quoteActions=make('div','','paper-quote-actions');quoteActions.append(retry);
 const dataLink=make('button','주가 데이터 관리','more');dataLink.type='button';dataLink.onclick=()=>{$('#paper').close();openSettings();};quoteActions.append(dataLink);
 const submit=make('button','매수 기록','primary paper-submit');submit.disabled=true;trade.append(preview,quoteActions,submit);area.append(trade);
 const chartCard=make('details','','paper-card');chartCard.append(make('summary','자산 변화 그래프'));const chartArea=make('div');chartCard.append(chartArea);area.append(chartCard);
 const ledger=make('section','','paper-card');ledger.append(make('h3','거래 내역'));
 for(const t of [...a.trades].reverse()){const row=make('div','','paper-ledger-row'),left=make('div'),right=make('div');left.append(make('b',t.name),make('small',dateText(t.date)+' · '+fmt(t.qty,0)+'주 × '+fmt(t.price,0)+'원'));right.append(make('b',(t.side==='BUY'?'매수 ':'매도 ')+fmt(t.qty*t.price,0)+'원',t.side==='BUY'?'up':'down'));row.append(left,right);ledger.append(row);}
 if(!a.trades.length)ledger.append(make('p','아직 거래 내역이 없습니다.','muted'));
 else {const undo=make('button','마지막 거래 취소','more');undo.onclick=async()=>{if(paperBusy||!confirm('마지막 거래 한 건을 취소할까요?'))return;paperBusy=true;try{await saveAccounts(accounts.map(x=>x.id===a.id?{...a,trades:a.trades.slice(0,-1)}:x));await renderPaper();}catch(e){alert(e.message);}finally{paperBusy=false;}};ledger.append(undo);}
 area.append(ledger,make('p','확인된 종가로 가상 체결합니다. 수수료·세금·배당 제외. 미확인 기업행위 및 누락 시세는 보류됩니다.','muted'));
 let cache={},cacheError=null;
 try{cache=await historyFor(a);}catch(e){cacheError=e.message;}
 if(!alive())return;
 let side='BUY',mode='amount',chosen=null,context=null,quoteSeq=0,renderedTrade=null,quoteState={message:'',loading:false,nearest:null};
 const info=(label,value)=>{const row=make('div','','paper-estimate-row');row.append(make('span',label),make('b',value));return row;};
 const signed=(v,n=0)=>number(v)?(v>0?'+':'')+fmt(v,n):'N/A';
 const tone=v=>v>0?'up':v<0?'down':'';
 function renderAsset(){
  try{
   if(cacheError)throw Error('주가 이력 읽기 실패: '+cacheError);
   const ed=safeDate(end.value);if(ed>latestDate())throw Error('평가일 이후 시세 없음');
   const rr=P.replay(a,cache,ed),gain=rr.total===null?null:rr.total-a.capital;
   balance.replaceChildren(make('small','총 평가자산'),make('h2',rr.total===null?'평가 보류':fmt(rr.total,0)+'원'),make('p',gain===null?'수익률 N/A':signed(gain)+'원 ('+signed(gain/a.capital*100,2)+'%)','paper-profit '+tone(gain)));
   const g=make('div','','paper-grid');for(const [l,v] of [['보유 현금',rr.cash],['주식 평가액',rr.total===null?null:rr.total-rr.cash],['실현 손익',rr.realized],['시작 현금',a.capital]]){const box=make('div','','metric');box.append(make('small',l),make('strong',v===null?'N/A':fmt(v,0)+'원'));g.append(box);}balance.append(g);
   if(rr.warnings.length)balance.append(make('p',rr.warnings.join(' / '),'muted'));
   holdingList.replaceChildren();
   for(const [code,p] of Object.entries(rr.positions)){
    const row=make('div','','paper-holding'),l=make('div'),r=make('div','','paper-holding-value'),actions=make('div','','paper-holding-actions');
    const value=p.mark?p.qty*p.mark:null,pnl=value===null?null:value-p.cost;
    l.append(make('b',p.name),make('small',fmt(p.qty,0)+'주 · 평단 '+fmt(p.cost/p.qty,0)+'원'));
    r.append(make('b',value===null?'평가 보류':fmt(value,0)+'원'),make('small',pnl===null?'N/A':signed(pnl)+'원 ('+signed(pnl/p.cost*100,2)+'%)',tone(pnl)));
    for(const [v,label] of [['BUY','매수'],['SELL','매도']]){const b=make('button',label,v==='BUY'?'up':'down');b.onclick=()=>{setSide(v);choose(stockFor(code));trade.scrollIntoView({block:'start',behavior:'smooth'});};actions.append(b);}
    row.append(l,r,actions);holdingList.append(row);
   }
   if(!Object.keys(rr.positions).length)holdingList.append(make('p','보유 종목이 없습니다. 아래에서 종목을 검색하고 주문하세요.','muted'));
   chartArea.replaceChildren();if(rr.series.some(r=>number(r.value))){chart(chartArea,rr.series,'score');}else chartArea.append(make('p','평가 가능한 자산 이력이 없습니다.','muted'));
  }catch(e){balance.replaceChildren(make('p',e.message,'muted'));holdingList.replaceChildren();chartArea.replaceChildren();}
 }
 end.onchange=renderAsset;chartCard.ontoggle=()=>{if(chartCard.open)renderAsset();};renderAsset();
 function setSide(v){side=v;buy.setAttribute('aria-pressed',String(v==='BUY'));sell.setAttribute('aria-pressed',String(v==='SELL'));submit.textContent=v==='BUY'?'매수 기록':'매도 기록';submit.classList.toggle('sell-order',v==='SELL');renderEstimate();}
 function setMode(v){if(mode!==v)q.value='';mode=v;amountMode.setAttribute('aria-pressed',String(v==='amount'));qtyMode.setAttribute('aria-pressed',String(v==='qty'));ql.firstChild.textContent=v==='amount'?'주문 금액 (원)':'주문 수량 (주)';q.placeholder=v==='amount'?'금액 입력':'수량 입력';renderQuick();renderEstimate();}
 function renderQuick(){quick.replaceChildren();for(const [label,value] of mode==='amount'?[['10만',100000],['50만',500000],['100만',1000000],['500만',5000000]]:[['1주',1],['10주',10],['50주',50],['100주',100]]){const b=make('button',label);b.onclick=()=>{q.value=fmt(value,0);renderEstimate();};quick.append(b);}const all=make('button','최대');all.onclick=()=>{if(!context)return;const max=side==='BUY'?Math.floor(context.cash/context.price):context.available;const val=mode==='amount'?max*context.price:max;if(val>0&&Number.isSafeInteger(val))q.value=fmt(val,0);renderEstimate();};quick.append(all);}
 function choose(s){if(!s){preview.textContent='종목 정보가 없습니다.';return;}chosen=s;k.value=s.name;results.replaceChildren();picked.hidden=false;picked.replaceChildren(make('b',s.name),make('small',s.code+' · '+s.market));loadQuote();}
 function searchStocks(){
  chosen=null;context=null;++quoteSeq;renderedTrade=null;quoteState={message:'',loading:false,nearest:null};picked.hidden=true;results.replaceChildren();
  const found=P.searchStocks(snap.stocks,k.value).slice(0,12);
  for(const s of found){const row=make('button','','paper-search-option');const l=make('span');l.append(make('b',s.name),make('small',s.code+' · '+s.market));row.append(l,make('span',s.quote_anchor?'선택':'거래 검토','muted'));row.onclick=()=>choose(s);results.append(row);}
  if(k.value.trim()&&!found.length)results.append(make('p','검색 결과 없음','muted'));renderEstimate();
 }
 k.oninput=searchStocks;k.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const found=P.searchStocks(snap.stocks,k.value);if(found.length===1||found[0]?.code===k.value.trim()||found[0]?.name===k.value.trim())choose(found[0]);}};
 async function loadQuote(){
  const seq=++quoteSeq,s=chosen,dt=safeDate(d.value);context=null;
  quoteState={message:'체결가 확인 중…',loading:true,nearest:null};renderEstimate();
  if(!s){quoteState={message:'',loading:false,nearest:null};renderEstimate();return;}
  try{
   const minDate=a.trades.at(-1)?.date||a.start;
   if(!s.quote_anchor?.isin)throw Error('이 종목의 증권 식별정보가 없습니다. PC 평가 데이터를 새로 가져오세요.');
   if(!/^\d{8}$/.test(dt)||dt<a.start||dt>latestDate()||dt<minDate)throw Error('거래 가능 날짜: '+dateText(minDate)+' ~ '+dateText(latestDate()));
   const h=await historyFor(a,{code:s.code,isin:s.quote_anchor.isin});if(!alive()||seq!==quoteSeq)return;
   const check=P.quoteAvailability(h[s.code],dt,minDate);
   if(!check.row){
    quoteState={message:check.reason,loading:false,nearest:check.nearest};
    renderEstimate();return;
   }
   const r=check.row,rr=P.replay(a,h,dt);
   context={h,price:r.close,cash:rr.cash,available:rr.positions[s.code]?.qty||0,s,dt};quoteState={message:'',loading:false,nearest:null};renderEstimate();
  }catch(e){if(alive()&&seq===quoteSeq){context=null;quoteState={message:e.message,loading:false,nearest:null};renderEstimate();}}
 }
 function renderEstimate(){
  renderedTrade=null;submit.disabled=true;preview.replaceChildren();
  retry.disabled=!chosen||quoteState.loading;
  quoteActions.hidden=!!context;
  if(!context){
   preview.append(make('p',chosen?(quoteState.message||'체결가 다시 확인을 눌러 주세요.'):'종목명 또는 코드를 검색한 후 선택하세요.',chosen&&!quoteState.loading?'paper-order-error':'muted'));
   if(chosen&&quoteState.nearest&&quoteState.nearest!==safeDate(d.value)){
    const nearest=quoteState.nearest,b=make('button',dateText(nearest)+' 종가로 주문일 변경','more');b.type='button';b.onclick=()=>{d.value=isoDate(nearest);loadQuote();};preview.append(b);
   }
   return;
  }
  const {price,cash,available,s,dt,h}=context;
  preview.append(info('체결일',dateText(dt)),info('체결 기준 종가',fmt(price,0)+'원'),info(side==='BUY'?'주문 가능 현금':'매도 가능 수량',side==='BUY'?fmt(cash,0)+'원':fmt(available,0)+'주'));
  if(!q.value.trim())return;
  try{
   const order=P.orderQuantity(q.value,mode,price);
   preview.append(info('예상 체결 수량',fmt(order.qty,0)+'주'),info('예상 체결 금액',fmt(order.total,0)+'원'));
   if(mode==='amount')preview.append(info('입력 금액 중 미체결분',fmt(order.remainder,0)+'원'));
   const t={code:s.code,name:s.name,isin:s.quote_anchor.isin,date:dt,qty:order.qty,side,price};
   const next={...a,trades:[...a.trades,t]};P.replay(next,h,dt);renderedTrade={next,t};submit.disabled=false;
  }catch(e){preview.append(make('p',e.message,'paper-order-error'));}
 }
 buy.onclick=()=>setSide('BUY');sell.onclick=()=>setSide('SELL');amountMode.onclick=()=>setMode('amount');qtyMode.onclick=()=>setMode('qty');d.onchange=loadQuote;retry.onclick=loadQuote;q.oninput=renderEstimate;
 q.onblur=()=>{try{q.value=fmt(P.parseOrderInteger(q.value),0);}catch(e){}};
 submit.onclick=async()=>{if(paperBusy||!renderedTrade)return;if(safeDate(d.value)!==renderedTrade.t.date){await loadQuote();return;}paperBusy=true;try{const {next,t}=renderedTrade;if(!confirm(t.name+' '+fmt(t.qty,0)+'주 '+(t.side==='BUY'?'매수':'매도')+' · '+fmt(t.price*t.qty,0)+'원에 기록할까요?'))return;await saveAccounts(accounts.map(x=>x.id===a.id?next:x));await renderPaper(t.code);}catch(e){alert(e.message);}finally{paperBusy=false;}};
 setSide('BUY');setMode('amount');if(pref&&stockFor(pref))choose(stockFor(pref));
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
