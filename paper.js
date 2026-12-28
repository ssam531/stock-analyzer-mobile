'use strict';
(function(root){
const validInt=x=>Number.isSafeInteger(x)&&x>0, money=x=>Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER, req=(x,m)=>{if(!x)throw Error(m)};
function replay(account,history,end){
 req(account&&validInt(account.capital)&&Array.isArray(account.trades),'계좌 데이터 오류');
 req(/^\d{8}$/.test(end)&&end>=account.start,'평가일 오류');
 let cash=account.capital,realized=0;const pos={},series=[],warnings=[];
 const trades=account.trades.filter(t=>t.date<=end);let previous='';for(const t of account.trades){req(t.date>=previous&&t.date>=account.start,'거래 날짜 순서 오류');previous=t.date;}
 const codes=[...new Set(trades.map(t=>t.code))],maps=Object.fromEntries(codes.map(c=>[c,new Map((history[c]||[]).map(r=>[r.date,r]))]));
 const dates=[...new Set([...Object.values(history).flatMap(r=>r.map(x=>x.date)),...trades.map(t=>t.date)])].filter(d=>d>=account.start&&d<=end).sort();
 for(const date of dates){
  const blocked=new Set();
  for(const [c,p] of Object.entries(pos)){
   const r=maps[c].get(date);
   if(!r||r.isin!==p.isin||!validInt(r.shares)||r.review?.length){p.blocked=true;}
   else if(r.shares!==p.shares){
    const sp=r.split, adjusted=sp?p.qty*sp[0]/sp[1]:null;
    if(!p.blocked&&sp&&sp.every(validInt)&&r.shares*sp[1]===p.shares*sp[0]&&validInt(adjusted)){p.qty=adjusted;p.shares=r.shares;}
    else p.blocked=true;
   }
   if(p.blocked)blocked.add(c);
  }
  for(const t of trades.filter(x=>x.date===date)){
   const r=maps[t.code]?.get(date);req(r&&r.quality===1&&!r.review?.length&&r.isin===t.isin&&r.close===t.price&&validInt(r.shares)&&validInt(t.qty)&&validInt(t.price),'체결가·종목 확인 실패');
   req(!blocked.has(t.code),'주식수 변경 또는 시세 누락으로 거래 보류');
   const cost=t.qty*t.price;req(money(cost),'금액 범위 초과');
   let p=pos[t.code];if(p)req(p.isin===t.isin&&p.shares===r.shares,'종목 식별/주식수 변경');
   if(t.side==='BUY'){
    req(cash>=cost,'현금이 부족합니다.');cash-=cost;
    if(!p)p=pos[t.code]={qty:0,cost:0,isin:t.isin,shares:r.shares,name:t.name,blocked:false};
    p.qty+=t.qty;p.cost+=cost;req(validInt(p.qty)&&money(p.cost),'금액 범위 초과');
   }else if(t.side==='SELL'){
    req(p&&p.qty>=t.qty,'보유 수량이 부족합니다.');const book=p.cost*t.qty/p.qty;
    p.qty-=t.qty;p.cost-=book;cash+=cost;realized+=cost-book;req(money(cash)&&money(realized),'금액 범위 초과');if(!p.qty)delete pos[t.code];
   }else throw Error('거래 유형 오류');
  }
  let total=cash,good=true;
  for(const [c,p] of Object.entries(pos)){const r=maps[c].get(date);p.mark=r&&(r.quality===1||r.quality===2)&&validInt(r.close)?r.close:null;if(p.blocked||!p.mark){good=false;}else total+=p.qty*p.mark;}
  series.push({date,value:good&&money(total)?total:null});
 }
 // Show unavailable rather than carrying stale prices to a newer evaluation date.
 let total=cash;for(const [c,p] of Object.entries(pos)){const r=maps[c].get(end);if(p.blocked||!r||r.isin!==p.isin||r.shares!==p.shares||!validInt(r.close)||r.review?.length||![1,2].includes(r.quality)){warnings.push(c+' 기업행위 또는 종가 검토 필요');p.mark=null;}else{p.mark=r.close;total+=p.qty*p.mark;}}
 return {cash,positions:pos,realized,total:warnings.length||!money(total)?null:total,series,warnings};
}
const api={replay};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobilePaper=api;
})(globalThis);
