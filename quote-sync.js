/* Direct, read-only public-market API access. QUOTE_RETRY_V10 */
'use strict';
(function(root){
 const BASE='https://apis.data.go.kr/1160100/';
 const ENDPOINTS={price:'GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3',listed:'GetKrxListedInfoService_V3/getItemInfo_V3',issue:'GetStocIssuInfoService_V3/getItemBasiInfo_V3'};
 const okDay=d=>typeof d==='string'&&/^\d{8}$/.test(d);
 const int=x=>/^-?\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))?Number(x):null;
 const decimal=x=>/^-?\d+(\.\d+)?$/.test(String(x??''))&&Number.isFinite(Number(x))?Number(x):null;
 const code=x=>String(x??'').replace(/^A(?=\d{6}$)/,'');
 const validISIN=x=>typeof x==='string'&&/^[A-Z0-9]{12}$/.test(x);
 function previousWeekday(day){
  if(!okDay(day))throw Error('기준일 오류');
  const d=new Date(Date.UTC(+day.slice(0,4),+day.slice(4,6)-1,+day.slice(6,8)));
  if(d.toISOString().slice(0,10).replaceAll('-','')!==day)throw Error('기준일 오류');
  do{d.setUTCDate(d.getUTCDate()-1);}while([0,6].includes(d.getUTCDay()));
  return d.toISOString().slice(0,10).replaceAll('-','');
 }
 function target(now=new Date()){
  const k=new Date(now.getTime()+9*3600000), today=k.toISOString().slice(0,10).replaceAll('-','');
  // Next-business-day release begins at 13:00 KST. Never probe today's close.
  const released=!([0,6].includes(k.getUTCDay()))&&k.getUTCHours()>=13;
  const publicationDay=released?today:previousWeekday(today);
  return previousWeekday(publicationDay);
 }
 function shouldAuto(snapshot,existing,stamp,now=new Date()){
  if(!snapshot)return false;
  const eligible=target(now),floor=existing?.base_id===snapshot.id?existing.date:snapshot.date;
  if(floor>=eligible)return false;
  const age=now.getTime()-stamp?.time;
  const k=new Date(now.getTime()+9*3600000),hour=k.getUTCHours();
  const interval=(hour>=13&&hour<16?10:30)*60*1000;
  return !(stamp?.base_id===snapshot.id&&stamp.target===eligible&&age>=0&&age<interval);
 }
 async function available(kind,day,key,request=fetch){
  if(!Object.hasOwn(ENDPOINTS,kind)||!okDay(day)||typeof key!=='string'||!key.trim())throw Error('조회 설정 오류');
  const url=new URL(BASE+ENDPOINTS[kind]);url.search=new URLSearchParams({serviceKey:key,resultType:'json',basDt:day,numOfRows:'1',pageNo:'1'}).toString();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),35000);
  let j;
  try{
   const response=await request(url.toString(),{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
   if(!response.ok)throw Error('HTTP');j=await response.json();
  }catch(e){throw Error(kind.toUpperCase()+' 연결 또는 응답 실패');}
  finally{clearTimeout(timer);}
  const status=String(j?.response?.header?.resultCode),body=j?.response?.body;
  if(['03','3'].includes(status))return 0;
  if(status!=='00'||!body)throw Error(kind.toUpperCase()+' API 응답 오류');
  const n=int(body.totalCount);
  if(n===null||n<0||n>100000||int(body.pageNo)!==1)throw Error('제공 여부 확인 실패');
  if(n===0)return 0;
  let batch=body.items?.item??[];if(!Array.isArray(batch))batch=[batch];
  if(int(body.numOfRows)!==1||batch.length!==1||batch[0]?.basDt!==day)throw Error('제공 기준일 또는 데이터 확인 실패');
  return n;
 }
 async function allRows(kind,day,key,request=fetch,onPage=()=>{}){
  if(!Object.hasOwn(ENDPOINTS,kind)||!okDay(day)||typeof key!=='string'||!key.trim())throw Error('조회 설정 오류');
  let total=null,size=null,rows=[];
  for(let page=1;page<=100;page++){
   const url=new URL(BASE+ENDPOINTS[kind]);url.search=new URLSearchParams({serviceKey:key,resultType:'json',basDt:day,numOfRows:'1000',pageNo:String(page)}).toString();
   let response,j;const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),35000);
   try{
    response=await request(url.toString(),{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok)throw Error('HTTP');
    j=await response.json();
   }catch(e){throw Error(kind.toUpperCase()+' 연결 또는 응답 실패');}
   finally{clearTimeout(timer);}
   const header=j?.response?.header,body=j?.response?.body;
   if(String(header?.resultCode)!=='00'||!body)throw Error(kind.toUpperCase()+' API 응답 오류');
   const n=int(body.totalCount),p=int(body.pageNo),step=int(body.numOfRows);
   if(n===null||n<0||n>100000||p!==page||step===null||step<1||step>1000)throw Error('페이지 정보 오류');
   if(total===null){total=n;size=step;}
   if(total!==n||size!==step)throw Error('페이지 정보 변경');
   let batch=body.items?.item??[];if(!Array.isArray(batch))batch=[batch];
   if(batch.length!==Math.min(size,total-rows.length)||batch.some(x=>!x||x.basDt!==day))throw Error('페이지 누락 또는 시세 날짜 오류');
   rows.push(...batch);onPage(kind,rows.length,total);
   if(rows.length===total)return rows;
  }
  throw Error('페이지 한도 초과');
 }
 function group(rows,k){
  const map=new Map();
  for(const x of rows){const key=k(x);if(!key)continue;const a=map.get(key)||[];a.push(x);map.set(key,a);}
  return map;
 }
 function build(snapshot,day,price,listed,issue){
  if(!okDay(day)||day<snapshot.date||!price.length||!listed.length||!issue.length)throw Error('완전한 데이터가 없습니다.');
  const prices=group(price,x=>code(x.srtnCd)),listedMap=group(listed,x=>x.isinCd),issueMap=group(issue,x=>x.isinCd),quotes={};
  let matched=0,review=0,missing=0;
  for(const s of snapshot.stocks){
   const a=s.quote_anchor, p=prices.get(s.code)||[];
   if(!a||!validISIN(a.isin)||!Number.isSafeInteger(a.listed_shares)||a.listed_shares<=0||p.length!==1){missing++;continue;}
   const q=p[0],l=listedMap.get(a.isin)||[],i=issueMap.get(a.isin)||[];
   if(q.isinCd!==a.isin||q.mrktCtg!==s.market||l.length!==1||code(l[0].srtnCd)!==s.code||l[0].mrktCtg!==s.market||i.length!==1||code(i[0].itmsShrtnCd)!==s.code||i[0].scrsItmsKcdNm!=='보통주'||i[0].lstgAbolDt){missing++;continue;}
   const shares=int(q.lstgStCnt),issued=int(i[0].issuStckCnt),close=int(q.clpr),cap=int(q.mrktTotAmt),change=decimal(q.fltRt);
   if(shares===null||shares<=0||issued===null||issued<=0||close===null||close<=0||cap===null||cap<=0||close*shares!==cap||!Number.isSafeInteger(close*shares)||change===null){missing++;continue;}
   const flags=[];
   if(shares!==a.listed_shares)flags.push('상장주식수 변경');
   if(issued!==shares)flags.push('발행·상장주식수 차이');
   if(flags.length)review++;
   const o=int(q.mkp),h=int(q.hipr),low=int(q.lopr),vol=int(q.trqu);
   const good=o>0&&h>0&&low>0&&vol>0&&low<=Math.min(o,close)&&h>=Math.max(o,close);
   quotes[s.code]={price:close,change,market_cap:cap,listed_shares:shares,review:flags,isin:a.isin,
      quality:good?1:vol===0?2:0,open:good?o:null,high:good?h:null,low:good?low:null,volume:good?vol:0};matched++;
  }
  if(!matched)throw Error('검증된 시세 없음 (기존 데이터 유지)');
  return {base_id:snapshot.id,date:day,quotes,matched,review,missing};
 }
 async function latest(snapshot,key,existing,onPage=()=>{},requested=null,request=fetch){
  const eligible=target(), floor=existing?.base_id===snapshot.id?existing.date:snapshot.date;
  let day=requested||eligible;
  if(!okDay(day)||day>eligible||day<snapshot.date||day<floor)throw Error('기존 평가일 이후, 제공 가능 기준일만 선택하세요.');
  if(!requested&&day<=floor)return null;
  for(let tries=0;tries<10&&day>=floor;tries++,day=previousWeekday(day)){
   if(!requested&&day<=floor)return null;
   let ready=true;
   for(const kind of Object.keys(ENDPOINTS)){
    const count=await available(kind,day,key,request);
    onPage(kind+' 확인',count?1:0,count);
    if(!count){ready=false;break;}
   }
   if(!ready){if(requested)return null;continue;}
   const price=await allRows('price',day,key,request,onPage);
   if(!price.length){if(requested)return null;continue;}
   const listed=await allRows('listed',day,key,request,onPage),issue=await allRows('issue',day,key,request,onPage);
   if(!listed.length||!issue.length){if(requested)return null;continue;}
   const overlay=build(snapshot,day,price,listed,issue);
   if(root.MobileValuation)overlay.preview=root.MobileValuation.build(snapshot,overlay,price,listed,issue);
   return overlay;
  }
  return null;
 }
 const API={previousWeekday,target,shouldAuto,available,allRows,build,latest};
 if(typeof module!=='undefined'&&module.exports)module.exports=API;else root.MobileQuotes=API;
})(globalThis);
