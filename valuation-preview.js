/* Generic interpolation and valuation preview. Model coefficients live only in imported private data. */
'use strict';
(function(root){
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const keys=['PER_TTM','PBR','DIVIDEND_YIELD'];
const scoreKey={PER_TTM:'PER_SCORE',PBR:'PBR_SCORE',DIVIDEND_YIELD:'DIVIDEND_SCORE'};
const int=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))?Number(x):null;
const code=x=>String(x??'').replace(/^A(?=\d{6}$)/,'');
function ruleOK(r){return r&&Array.isArray(r.points)&&r.points.length>=2&&r.points.length<=100&&typeof r.nonpositive_zero==='boolean'&&finite(r.missing_score)&&r.points.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(finite)&&(!i||p[0]>r.points[i-1][0]));}
function interpolate(x,r){
 if(!ruleOK(r))throw Error('Invalid private score rule');
 if(x===null||x===undefined)return r.missing_score;
 if(!finite(x))throw Error('Invalid metric');
 if(r.nonpositive_zero&&x<=0)return 0;
 const p=r.points;
 if(x<=p[0][0])return p[0][1];if(x>=p.at(-1)[0])return p.at(-1)[1];
 for(let i=1;i<p.length;i++){const [a,u]=p[i-1],[b,v]=p[i];if(x<=b)return u+(v-u)*(x-a)/(b-a);}
 throw Error('Interpolation range');
}
function group(rows,key){const map=new Map();for(const r of rows){const k=key(r),list=map.get(k)||[];list.push(r);map.set(k,list);}return map;}
function verifyClasses(model,price,listed,issue){
 if(!model||!/^\d{13}$/.test(model.crno)||/^0+$/.test(model.crno)||!Array.isArray(model.classes)||!model.classes.length||!finite(model.issuer_cap)||model.issuer_cap<=0||!finite(model.common_price)||model.common_price<=0)return null;
 const {prices,listings,issues,issuer,listedIssuer}=price;
 const cls=new Map(model.classes.map(x=>[x.isin,x]));
 if(cls.size!==model.classes.length||model.classes.filter(x=>x.kind==='COMMON').length!==1)return null;
 const records=issuer.get(model.crno)||[];
 let positive=0;
 for(const r of records){const n=int(r.issuStckCnt);if(n===null)return null;if(n===0)continue;positive++;if(!cls.has(r.isinCd))return null;}
 if(positive!==cls.size||(listedIssuer.get(model.crno)||[]).some(r=>!cls.has(r.isinCd)))return null;
 let cap=0,commonPrice=null;
 for(const a of model.classes){
  const pp=prices.get(a.isin)||[],ll=listings.get(a.isin)||[],ii=issues.get(a.isin)||[];
  if(pp.length!==1||ii.length!==1||ll.length>1||!Number.isSafeInteger(a.count)||a.count<=0)return null;
  const p=pp[0],i=ii[0],l=ll[0];
  if(i.crno!==model.crno||code(p.srtnCd)!==a.code||code(i.itmsShrtnCd)!==a.code||!['KOSPI','KOSDAQ'].includes(p.mrktCtg)||!i.lstgDt||i.lstgAbolDt||int(i.issuStckCnt)!==a.count||int(p.lstgStCnt)!==a.count)return null;
  const type=String(i.scrsItmsKcdNm??'').replace(/\s/g,'');
  if(a.kind==='COMMON'){if(type!=='보통주'||!l)return null;}
  else if(a.kind==='PREFERRED_OR_OTHER_EQUITY'){if(!(type.includes('우선주')||type.includes('종류주')||(!type&&a.evidence==='KRX_BASELINE_PREFERRED_ISSUE_PRICE')))return null;}
  else return null;
  if(l){if(l.crno!==model.crno||code(l.srtnCd)!==a.code||l.mrktCtg!==p.mrktCtg)return null;}
  else if(a.evidence!=='KRX_BASELINE_PREFERRED_ISSUE_PRICE')return null;
  const close=int(p.clpr),v=int(p.mrktTotAmt);if(!close||!v||close*a.count!==v||!Number.isSafeInteger(close*a.count))return null;
  cap+=v;if(!Number.isSafeInteger(cap))return null;if(a.kind==='COMMON')commonPrice=close;
 }
 return commonPrice&&cap>0?{cap,commonPrice}:null;
}
function build(snapshot,overlay,price,listed,issue){
 const rules=snapshot.price_score_rules;if(!rules||!keys.every(k=>ruleOK(rules[k])))return null;
 const index={prices:group(price,x=>x.isinCd),listings:group(listed,x=>x.isinCd),issues:group(issue,x=>x.isinCd),issuer:group(issue,x=>x.crno),listedIssuer:group(listed,x=>x.crno)};
 const results={};let hold=0,ready=0;
 for(const s of snapshot.stocks){
  if(s.status!=='PROVISIONAL')continue;
  const d=snapshot.details[s.code],model=s.reprice_model,q=overlay.quotes[s.code];
  let reason='기존 평가 모델 미확인';let next=null;
  if(model&&d&&q){
   reason='주식수 또는 주식종류 검토 필요';
   const v=verifyClasses(model,index,listed,issue);
   if(v&&q.price===v.commonPrice&&!q.review.length){
    reason='기존 점수 또는 산식 불일치';
    try{
     const values={},scores={...d.scores};
     if(!finite(s.score)||!finite(v.commonPrice/model.common_price)||!finite(v.cap/model.issuer_cap))throw Error();
     for(const k of keys){
      const old=d.metrics[k]??null,mode=model.modes[k],oldScore=d.scores[scoreKey[k]],rule=rules[k];
      if(!finite(oldScore)||Math.abs(interpolate(old,rule)-oldScore)>1e-7)throw Error();
      let x=old;
      if(mode!=='unchanged'){
       if(!finite(old))throw Error();
       if(mode==='common')x=old*v.commonPrice/model.common_price;
       else if(mode==='issuer')x=old*v.cap/model.issuer_cap;
       else if(mode==='inverse_common')x=old*model.common_price/v.commonPrice;
       else throw Error();
      }
      values[k]=x;scores[scoreKey[k]]=interpolate(x,rule);
     }
     const valuesScore=Object.values(scores);if(valuesScore.length!==13||!valuesScore.every(finite))throw Error();
     const total=valuesScore.reduce((a,b)=>a+b,0);
     const base=Object.values(d.scores).reduce((a,b)=>a+b,0);
     if(!finite(total)||Math.abs(base-s.score)>1e-7)throw Error();
     next={status:'PREVIEW',total,metrics:values,scores};
    }catch(e){/* Keep baseline, never invent scores. */}
   }
  }
  if(next){results[s.code]=next;ready++;}else{results[s.code]={status:'HOLD',reason};hold++;}
 }
 return {date:overlay.date,base_id:snapshot.id,results,ready,hold};
}
const api={interpolate,build,verifyClasses};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobileValuation=api;
})(globalThis);
