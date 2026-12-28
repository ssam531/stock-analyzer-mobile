'use strict';
(function(root){
const SIZE=36, day=s=>typeof s==='string'&&/^\d{8}$/.test(s), integer=x=>Number.isSafeInteger(x)&&x>=0;
async function readHeader(blob){
 if(!blob||blob.size<8||blob.size>250e6)throw Error('지원하지 않는 주가 파일 크기');
 const b=await blob.slice(0,8).arrayBuffer(),v=new DataView(b);
 if(v.getUint32(0,false)!==0x53415031)throw Error('주가 파일 형식 오류');
 const n=v.getUint32(4,true);if(!n||n>32e6||8+n>blob.size)throw Error('주가 정보 영역 오류');
 const h=JSON.parse(await blob.slice(8,8+n).text());
 if(h.schema!==1||h.record_size!==SIZE||!day(h.date)||!Array.isArray(h.dates)||!h.dates.length||h.dates.length>65535||h.dates.some((d,i)=>!day(d)||(i&&d<=h.dates[i-1]))||h.dates.at(-1)!==h.date||!integer(h.records)||blob.size!==8+n+h.records*SIZE||!h.stocks||typeof h.stocks!=='object')throw Error('주가 파일 구조 오류');
 let next=0;for(const [code,s] of Object.entries(h.stocks).sort((a,b)=>a[1][1]-b[1][1])){
  if(!/^\d{6}$/.test(code)||!Array.isArray(s)||s.length!==3||!(/^[A-Z0-9]{12}$/).test(s[0])||s[1]!==next||!integer(s[2])||s[2]<=0||s[2]>h.dates.length)throw Error('주가 종목 색인 오류');next+=s[2];
 }
 if(next!==h.records)throw Error('주가 기록 수 오류');
 return {...h,body:8+n};
}
async function rows(blob,h,code,isin){
 const s=h?.stocks?.[code];if(!s||s[0]!==isin)return [];
 const b=await blob.slice(h.body+s[1]*SIZE,h.body+(s[1]+s[2])*SIZE).arrayBuffer(),v=new DataView(b),out=[];
 let prev=-1;
 for(let i=0;i<s[2];i++){
  const a=i*SIZE,d=v.getUint16(a,true),q=v.getUint8(a+2),o=v.getUint32(a+4,true),hi=v.getUint32(a+8,true),l=v.getUint32(a+12,true),c=v.getUint32(a+16,true),vol=v.getFloat64(a+20,true),shares=v.getFloat64(a+28,true);
  if(d<=prev||d>=h.dates.length||q>2||!integer(vol)||!integer(shares)||(q===1&&(!o||!hi||!l||!c||l>Math.min(o,c)||hi<Math.max(o,c)||!vol||!shares))||(q===2&&!c))throw Error('주가 기록 검증 실패');prev=d;
  const split=h.events?.[code]?.[h.dates[d]];
  if(split&&(!Array.isArray(split)||split.length!==2||!split.every(x=>integer(x)&&x>0)))throw Error('기업행위 기록 오류');
  out.push({date:h.dates[d],split,quality:q,open:o||null,high:hi||null,low:l||null,close:c||null,volume:vol,shares,isin});
 }
 return out;
}
function latestRows(dates,code,isin){
 return Object.entries(dates||{}).sort().flatMap(([date,record])=>{const q=record.quotes?.[code];if(!q||q.isin!==isin||!integer(q.listed_shares)||!q.listed_shares)return [];return [{date,isin,quality:q.quality||0,open:q.open??null,high:q.high??null,low:q.low??null,close:q.price,volume:q.volume??0,shares:q.listed_shares,review:q.review||[]}];});
}
function combine(a,b){return [...new Map([...a,...b].map(r=>[r.date,r])).values()].sort((x,y)=>x.date.localeCompare(y.date));}
const api={readHeader,rows,latestRows,combine,SIZE};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobileHistory=api;
})(globalThis);
