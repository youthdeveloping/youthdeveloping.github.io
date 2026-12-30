const PAGES_ORIGIN = "https://youthdeveloping.github.io";
const cors = {"Access-Control-Allow-Origin":PAGES_ORIGIN,"Access-Control-Allow-Methods":"GET, POST, PUT, PATCH, DELETE, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization","Vary":"Origin"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...cors}});
const readStoredArray=async(env,key)=>{const raw=await env.URL_SHORTER_KV.get(key);if(raw===null)return [];try{const value=JSON.parse(raw);return Array.isArray(value)&&value.every(item=>item&&typeof item==="object"&&!Array.isArray(item))?value:null;}catch{return null;}};
const makeKey=()=>{const a="abcdefghjkmnpqrstuvwxyz23456789";const b=new Uint8Array(8);crypto.getRandomValues(b);return Array.from(b,x=>a[x%a.length]).join("");};
const validUrl=v=>{try{const u=new URL(v);return (u.protocol==="http:"||u.protocol==="https:")&&u.hostname.includes(".");}catch{return false;}};
const isRateLimited=async(env,request,scope,limit,windowSeconds)=>{const ip=request.headers.get("CF-Connecting-IP");if(!ip)return false;const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(scope+":"+ip));const key="security:rate:"+scope+":"+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");const count=Number(await env.URL_SHORTER_KV.get(key)||0);if(count>=limit)return true;await env.URL_SHORTER_KV.put(key,String(count+1),{expirationTtl:windowSeconds});return false;};
const listKvAll=async(env,prefix,maxPages=100)=>{const keys=[];let cursor;for(let page=0;page<maxPages;page++){const batch=await env.URL_SHORTER_KV.list({prefix,limit:1000,...(cursor?{cursor}:{})});keys.push(...batch.keys);if(batch.list_complete===true)return keys;if(!batch.cursor||batch.cursor===cursor)throw new Error("KV 목록 페이지 커서가 유효하지 않습니다: "+prefix);cursor=batch.cursor;}throw new Error("KV 목록이 최대 조회 페이지를 초과했습니다: "+prefix);};
const getRecord=async(env,key)=>{const data=await env.URL_SHORTER_KV.get("link:"+key);if(data){try{return {record:JSON.parse(data),storageKey:"link:"+key};}catch{}}const legacy=await env.URL_SHORTER_KV.get(key);if(!legacy)return null;try{const p=JSON.parse(legacy);if(p&&p.url)return {record:p,storageKey:key};}catch{}return {record:{url:legacy,createdAt:null,clicks:0,legacy:true},storageKey:key};};
const b64url=s=>btoa(s).split("+").join("-").split("/").join("_").replace(/=+$/,"");const tokenSig=async(v,k)=>{const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(k),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(v));return b64url(String.fromCharCode(...new Uint8Array(sig)));};const makeAdminToken=async(k,u)=>{const p=b64url(JSON.stringify({uid:u.id,ver:Number(u.tokenVersion||0),exp:Date.now()+28800000}));const v="v1."+p;return v+"."+await tokenSig(v,k);};const getAdminUser=async(r,e)=>{const raw=(r.headers.get("Authorization")||"");const t=raw.startsWith("Bearer ")?raw.slice(7).trim().split("."):[];if(!e.URL_SHORT_KEY||t.length!==3||t[0]!=="v1")return null;const sig=await tokenSig(t[0]+"."+t[1],e.URL_SHORT_KEY);if(sig!==t[2])return null;try{const payload=JSON.parse(atob(t[1].replace(/-/g,"+").replace(/_/g,"/")));if(payload.exp<=Date.now()||!payload.uid)return null;const saved=await e.URL_SHORTER_KV.get("chat:user:"+payload.uid);if(!saved)return null;const u=JSON.parse(saved);if(u.role!=="admin"||u.suspended===true||Number(payload.ver||0)!==Number(u.tokenVersion||0))return null;return u;}catch{return null;}};const isAdmin=async(r,e)=>!!(await getAdminUser(r,e));

const conversationCall = async (env, name, payload) => {
 const id = env.YOUTHTALK_CONVERSATIONS.idFromName(name);
 const stub = env.YOUTHTALK_CONVERSATIONS.get(id);
 const response = await stub.fetch("https://youthtalk-conversation.internal/", {
  method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)
 });
 const data = await response.json().catch(()=>({error:"대화 저장소 응답을 읽을 수 없어."}));
 if (!response.ok) throw new Error(data.error || "대화 저장소 요청에 실패했어.");
 return data;
};

export class YouthTalkConversation {
 constructor(state, env) { this.state = state; this.env = env; }
 async fetch(request) {
  if (request.method !== "POST") return new Response("Method Not Allowed", {status:405});
  let input;
  try { input = await request.json(); } catch { return new Response("Bad Request", {status:400}); }
  const validMessages = value => Array.isArray(value) && value.every(item => item && typeof item === "object" && !Array.isArray(item));
  const initialized = await this.state.storage.get("initialized");
  if (!initialized) {
   const seed = input.seed === undefined ? [] : input.seed;
   if (!validMessages(seed)) return Response.json({error:"대화 초기 데이터가 올바르지 않아."},{status:500});
   await this.state.storage.put({messages:seed.slice(-500),initialized:true});
  }
  if (input.action === "read") {
   const userId = String(input.userId || "");
   if (!userId) return Response.json({error:"사용자 정보가 없어."},{status:400});
   const messages = await this.state.storage.get("messages") || [];
   let unread = 0;
   for (const item of messages) {
    if (item.senderId === userId) continue;
    item.readBy = Array.isArray(item.readBy) ? item.readBy : [];
    if (!item.readBy.includes(userId)) { unread++; item.readBy.push(userId); }
   }
   await this.state.storage.put("messages", messages);
   return Response.json({messages:messages.slice(-500),unread});
  }
  if (input.action === "send") {
   const senderId = String(input.senderId || "");
   const clientMessageId = String(input.clientMessageId || "");
   const item = input.message;
   if (!senderId || !/^[0-9a-f-]{36}$/i.test(clientMessageId) || !item || typeof item !== "object" || Array.isArray(item) || item.senderId !== senderId || item.clientMessageId !== clientMessageId) return Response.json({error:"메시지 요청 데이터가 올바르지 않아."},{status:400});
   const messages = await this.state.storage.get("messages") || [];
   const duplicate = messages.find(value => value.senderId === senderId && value.clientMessageId === clientMessageId);
   if (duplicate) return Response.json({message:duplicate,deduplicated:true});
   messages.push(item);
   await this.state.storage.put("messages", messages.slice(-500));
   return Response.json({message:item}, {status:201});
  }
  if (input.action === "purge") {
   await this.state.storage.deleteAll();
   await this.state.storage.put("initialized",true);
   return Response.json({ok:true,purged:true});
  }
  if (input.action === "delete") {
   const messageId = String(input.messageId || "");
   if (!/^[0-9a-f-]{36}$/i.test(messageId)) return Response.json({error:"메시지 ID가 올바르지 않아."},{status:400});
   const messages = await this.state.storage.get("messages") || [];
   const index = messages.findIndex(item => item.id === messageId);
   if (index < 0) return Response.json({error:"메시지를 찾을 수 없어."},{status:404});
   if (input.senderId && messages[index].senderId !== input.senderId) return Response.json({error:"내가 보낸 메시지만 삭제할 수 있어."},{status:403});
   messages.splice(index,1);
   await this.state.storage.put("messages",messages);
   return Response.json({ok:true,deletedId:messageId});
  }
  if (input.action === "snapshot") {
   return Response.json({messages:(await this.state.storage.get("messages") || []).slice(-500)});
  }
  return Response.json({error:"지원하지 않는 저장소 요청이야."},{status:400});
 }
}

export default {async fetch(request,env){try{let signingKey=await env.URL_SHORTER_KV.get("youthtalk:api-signing-key:v2");if(!signingKey){signingKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");await env.URL_SHORTER_KV.put("youthtalk:api-signing-key:v2",signingKey);}env={...env,URL_SHORT_KEY:signingKey};const url=new URL(request.url);const path=url.pathname.split("/").filter(Boolean);if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
if(path[0]==="api"&&path[1]==="poker"){const K=c=>"poker:room:"+c,read=async c=>{try{return JSON.parse(await env.URL_SHORTER_KV.get(K(c))||"null")}catch{return null}},save=async r=>env.URL_SHORTER_KV.put(K(r.code),JSON.stringify(r),{expirationTtl:21600}),body=async()=>{try{return await request.json()}catch{return {}}},chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789",newCode=()=>{let a=new Uint8Array(6);crypto.getRandomValues(a);return Array.from(a,x=>chars[x%chars.length]).join("")},view=(r,id)=>({code:r.code,phase:r.phase,host:r.host,players:r.players.map(p=>({id:p.id===id?p.id:undefined,name:p.name,done:p.done,hand:r.phase==="done"?p.hand:[]})),myHand:r.players.find(p=>p.id===id)?.hand||[],turn:r.turn,turnName:r.players[r.turn]?.name||"",winner:r.winner||[]}),deck=()=>{let a=["♠","♥","♦","♣"].flatMap(s=>Array.from({length:13},(_,i)=>({s,r:i+2})));for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a},ev=h=>{let v=h.map(c=>c.r).sort((a,b)=>b-a),m={};v.forEach(x=>m[x]=(m[x]||0)+1);let g=Object.entries(m).map(([r,n])=>({r:+r,n})).sort((a,b)=>b.n-a.n||b.r-a.r),f=h.every(c=>c.s===h[0].s),u=[...new Set(v)].sort((a,b)=>a-b),st=u.length===5&&u[4]-u[0]===4?u[4]:0;if(u.join(",")==="2,3,4,5,14")st=5;let s=0,t=[];if(f&&st===14){s=9;t=[14]}else if(f&&st){s=8;t=[st]}else if(g[0].n===4){s=7;t=[g[0].r,g[1].r]}else if(g[0].n===3&&g[1].n===2){s=6;t=g.map(x=>x.r)}else if(f){s=5;t=v}else if(st){s=4;t=[st]}else if(g[0].n===3){s=3;t=[g[0].r,...g.slice(1).map(x=>x.r)]}else if(g[0].n===2&&g[1].n===2){s=2;t=[g[0].r,g[1].r,g[2].r].sort((a,b)=>b-a)}else if(g[0].n===2){s=1;t=[g[0].r,...g.slice(1).map(x=>x.r)]}else t=v;return [s,...t]},cmp=(a,b)=>{let x=ev(a),y=ev(b);for(let i=0;i<Math.max(x.length,y.length);i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0);return 0};if(request.method==="POST"&&path[2]==="create"){let b=await body(),name=String(b.name||"").trim().slice(0,16);if(!name)return json({error:"닉네임을 입력해 주세요."},400);let code;for(let i=0;i<8;i++){let c=newCode();if(!await read(c)){code=c;break}}if(!code)return json({error:"초대 코드 생성 실패"},503);let id=crypto.randomUUID(),r={code,host:id,phase:"lobby",players:[{id,name,hand:[],done:false}],turn:0};await save(r);return json({room:view(r,id),playerId:id},201)}if(request.method==="POST"&&path[2]==="join"){let b=await body(),code=String(b.code||"").toUpperCase().replace(/[^A-Z0-9]/g,""),name=String(b.name||"").trim().slice(0,16),r=await read(code);if(!r)return json({error:"방을 찾을 수 없습니다."},404);if(r.phase!=="lobby"||r.players.length>=6)return json({error:"입장할 수 없는 방입니다."},409);if(!name)return json({error:"닉네임을 입력해 주세요."},400);let id=crypto.randomUUID();r.players.push({id,name,hand:[],done:false});await save(r);return json({room:view(r,id),playerId:id},201)}if(path[2]==="room"&&request.method==="GET"){let c=url.searchParams.get("code"),id=url.searchParams.get("playerId"),r=await read(c);if(!r)return json({error:"방이 종료되었거나 없습니다."},404);if(!r.players.some(p=>p.id===id))return json({error:"참가자 인증 실패"},403);return json({room:view(r,id)})}if(path[2]==="action"&&request.method==="POST"){let b=await body(),r=await read(String(b.code||"").toUpperCase()),id=String(b.playerId||""),i=r?.players.findIndex(p=>p.id===id);if(!r)return json({error:"방을 찾을 수 없습니다."},404);if(i<0)return json({error:"참가자 인증 실패"},403);if(b.action==="leave"){if(r.phase!=="lobby")return json({error:"게임 시작 후에는 나갈 수 없습니다."},409);r.players=r.players.filter(p=>p.id!==id);if(!r.players.length){await env.URL_SHORTER_KV.delete(K(r.code));return json({left:true})}if(r.host===id)r.host=r.players[0].id;await save(r);return json({left:true})}if(b.action==="start"){if(id!==r.host)return json({error:"방장만 시작할 수 있습니다."},403);if(r.phase!=="lobby"||r.players.length<2)return json({error:"2명 이상 모여야 시작할 수 있습니다."},400);r.deck=deck();r.players.forEach(p=>{p.hand=r.deck.splice(0,5);p.done=false});r.phase="draw";r.turn=0}else if(b.action==="draw"||b.action==="hold"){if(r.phase!=="draw"||r.turn!==i)return json({error:"현재 차례가 아닙니다."},409);let ids=b.action==="hold"?[]:[...new Set((Array.isArray(b.selected)?b.selected:[]).map(Number).filter(x=>Number.isInteger(x)&&x>=0&&x<5))];if(ids.length>3)return json({error:"최대 3장까지 교환할 수 있습니다."},400);ids.forEach(n=>r.players[i].hand[n]=r.deck.pop());r.players[i].done=true;let next=r.players.findIndex((p,j)=>j>i&&!p.done);if(next<0)next=r.players.findIndex(p=>!p.done);if(next>=0)r.turn=next;else{r.phase="done";let best=r.players.reduce((a,p,j)=>cmp(p.hand,r.players[a].hand)>0?j:a,0);r.winner=r.players.filter(p=>cmp(p.hand,r.players[best].hand)===0).map(p=>p.name)}}else return json({error:"잘못된 동작"},400);await save(r);return json({room:view(r,id)})}return json({error:"지원하지 않는 포커 요청"},404)}

if(path[0]==="api"&&path[1]==="shorten"&&request.method==="POST"){try{const body=await request.json();const longUrl=String(body.longUrl||"").trim();const alias=String(body.alias||"").trim().toLowerCase();if(!validUrl(longUrl))return json({error:"올바른 http:// 또는 https:// 주소를 입력해 주세요."},400);if(alias&&!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(alias))return json({error:"사용자 지정 코드는 영문 소문자·숫자·밑줄·하이픈으로 3~32자여야 합니다."},400);let key=alias;if(key){if(await env.URL_SHORTER_KV.get("link:"+key)||await env.URL_SHORTER_KV.get(key))return json({error:"이미 사용 중인 코드입니다. 다른 코드를 입력해 주세요."},409);}else{for(let i=0;i<6;i++){const c=makeKey();if(!(await env.URL_SHORTER_KV.get("link:"+c))&&!(await env.URL_SHORTER_KV.get(c))){key=c;break;}}if(!key)return json({error:"코드 생성에 실패했습니다. 다시 시도해 주세요."},503);}await env.URL_SHORTER_KV.put("link:"+key,JSON.stringify({url:longUrl,createdAt:new Date().toISOString(),clicks:0,alias:Boolean(alias)}));return json({shortKey:key,shortUrl:PAGES_ORIGIN+"/s/"+encodeURIComponent(key),destination:longUrl});}catch{return json({error:"요청을 처리하지 못했습니다. 주소를 확인하고 다시 시도해 주세요."},400);}}
if(path[0]==="api"&&path[1]==="resolve"&&path.length===3&&request.method==="GET"){const key=decodeURIComponent(path[2]);const found=await getRecord(env,key);if(!found||!validUrl(found.record.url))return json({error:"링크를 찾을 수 없습니다."},404);if(!found.record.legacy){const next={...found.record,clicks:Number(found.record.clicks||0)+1,lastClickedAt:new Date().toISOString()};await env.URL_SHORTER_KV.put(found.storageKey,JSON.stringify(next));}return json({url:found.record.url});}



if(path[0]==="api"&&path[1]==="analytics"&&path[2]==="event"&&request.method==="POST"){try{const b=await request.json(),type=String(b.type||""),today=new Date().toISOString().slice(0,10);if(!["visit","service"].includes(type))return json({error:"잘못된 이벤트"},400);const dayKey="analytics:day:"+today,allKey="analytics:total",servicesKey="analytics:services";let day={visits:0,services:0};try{day=JSON.parse(await env.URL_SHORTER_KV.get(dayKey)||JSON.stringify(day))}catch{}if(type==="visit"){day.visits=Number(day.visits||0)+1;let total=Number(await env.URL_SHORTER_KV.get(allKey)||0)+1;await env.URL_SHORTER_KV.put(allKey,String(total));}else{const service=String(b.service||"").slice(0,40);if(!/^[a-z0-9_-]+$/i.test(service))return json({error:"서비스 값 오류"},400);day.services=Number(day.services||0)+1;let counts={};try{counts=JSON.parse(await env.URL_SHORTER_KV.get(servicesKey)||"{}")}catch{}counts[service]=Number(counts[service]||0)+1;await env.URL_SHORTER_KV.put(servicesKey,JSON.stringify(counts));}await env.URL_SHORTER_KV.put(dayKey,JSON.stringify(day),{expirationTtl:7776000});return json({ok:true},202);}catch{return json({error:"통계 이벤트 처리 실패"},400);}}
if(path[0]==="api"&&path[1]==="search"&&request.method==="GET"){const q=String(url.searchParams.get("q")||"").trim().toLocaleLowerCase("ko-KR");if(q.length<2||q.length>80)return json({results:[]});const pages=[{title:"YouthDeveloper",url:"/",desc:"홈페이지와 프로젝트 소개"},{title:"YouthCraft",url:"/youthcraft/",desc:"창작 도구 모음"},{title:"PhotoCraft",url:"/youthcraft/photocraft.html",desc:"사진 편집 도구"},{title:"고객지원 FAQ",url:"/help/",desc:"도움말과 자주 묻는 질문"},{title:"업데이트 기록",url:"/updates/",desc:"버전 및 릴리스 소식"},{title:"문의하기",url:"/contact.html",desc:"서비스 문의 및 오류 제보"},{title:"내 계정",url:"/account/",desc:"회원 계정 관리"},{title:"YouthOS Buddy",url:"/YouthOS/web/",desc:"운영체제 웹 데모"},{title:"운영체제 설치 가이드",url:"/install-os/",desc:"운영체제와 설치 안내"},{title:"개발 가이드",url:"/guides/",desc:"프로그래밍 학습 자료"},{title:"놀구로",url:"/nolguro/",desc:"청소년 활동과 프로젝트"}];try{const ar=await fetch(PAGES_ORIGIN+"/data/apps.json");if(ar.ok){const ad=await ar.json(),list=Array.isArray(ad)?ad:ad.apps||[];for(const x of list){if(x&&x.name&&x.url)pages.push({title:String(x.name),url:String(x.url),desc:String(x.desc||"웹 도구")});}}}catch{}return json({results:pages.filter(x=>(x.title+" "+x.desc).toLocaleLowerCase("ko-KR").includes(q)).slice(0,50)});}if(path[0]==="api"&&path[1]==="public"&&path[2]==="notices"&&request.method==="GET"){const raw=await env.URL_SHORTER_KV.get("tool:notices");let notices=[];try{const parsed=JSON.parse(raw||"[]");if(Array.isArray(parsed))notices=parsed;}catch{}notices=notices.filter(x=>x&&x.title&&x.body&&(!x.publishAt||new Date(x.publishAt).getTime()<=Date.now())).sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));return json({notices,updatedAt:new Date().toISOString()});}
if(path[0]==="api"&&path[1]==="chat"&&path[2]==="admin"){
 if(!(await isAdmin(request,env)))return json({error:"관리자 로그인이 필요합니다."},401);
 const sub=path[3]||"";
 if(sub==="messages"&&request.method==="GET"){
  const messages=[],users=await listKvAll(env,"chat:user:"),seen=new Set();
  for(const entry of users){const uid=entry.name.slice("chat:user:".length);let inbox=[];try{inbox=JSON.parse(await env.URL_SHORTER_KV.get("chat:inbox:"+uid)||"[]")}catch{}
   for(const peer of inbox){if(!peer?.userId)continue;const pair=[uid,peer.userId].sort(),room="dm:"+pair.join(":");if(seen.has(room))continue;seen.add(room);
    let seed=[];try{seed=await readStoredArray(env,"chat:conversation:"+pair[0]+":"+pair[1]);if(!seed)continue;const data=await conversationCall(env,room,{action:"snapshot",seed});for(const m of data.messages.slice(-100))messages.push({...m,conversation:pair.join(":")});}catch{}
   }
  }
  const groupKeys=await listKvAll(env,"youthtalk:group:");for(const entry of groupKeys){const id=entry.name.slice("youthtalk:group:".length);try{const g=JSON.parse(await env.URL_SHORTER_KV.get(entry.name)||"null");if(!g)continue;const data=await conversationCall(env,"group:"+id,{action:"snapshot",seed:Array.isArray(g.messages)?g.messages:[]});for(const m of data.messages.slice(-100))messages.push({...m,conversation:"group:"+id});}catch{}}
  messages.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return json({messages:messages.slice(0,300)});
 }
 if(sub==="messages"&&path[4]&&request.method==="DELETE"){
  const id=decodeURIComponent(path[4]);if(!/^[0-9a-f-]{36}$/i.test(id))return json({error:"메시지 ID가 올바르지 않습니다."},400);
  const users=await listKvAll(env,"chat:user:");for(const entry of users){const uid=entry.name.slice("chat:user:".length);let inbox=[];try{inbox=JSON.parse(await env.URL_SHORTER_KV.get("chat:inbox:"+uid)||"[]")}catch{}for(const peer of inbox){if(!peer?.userId)continue;const pair=[uid,peer.userId].sort();if(pair[0]!==uid)continue;const seed=await readStoredArray(env,"chat:conversation:"+pair[0]+":"+pair[1]);if(!seed)continue;const data=await conversationCall(env,"dm:"+pair.join(":"),{action:"snapshot",seed});if(data.messages.some(m=>m.id===id)){const result=await conversationCall(env,"dm:"+pair.join(":"),{action:"delete",messageId:id});return json(result);}}}
  const groups=await listKvAll(env,"youthtalk:group:");for(const k of groups){let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null")}catch{}if(!g)continue;const idGroup=k.name.slice("youthtalk:group:".length);const data=await conversationCall(env,"group:"+idGroup,{action:"snapshot",seed:Array.isArray(g.messages)?g.messages:[]});if(data.messages.some(m=>m.id===id)){const result=await conversationCall(env,"group:"+idGroup,{action:"delete",messageId:id});return json(result);}}
  return json({error:"메시지를 찾을 수 없습니다."},404);
 }if(sub==="overview"&&request.method==="GET"){const l=await listKvAll(env,"chat:user:");let totalMessages=0;const conv=await (async()=>{const keys=[];let cursor;for(let page=0;page<100;page++){const batch=await env.URL_SHORTER_KV.list({prefix:"chat:conversation:",limit:1000,...(cursor?{cursor}:{})});keys.push(...batch.keys);if(batch.list_complete)return keys;if(!batch.cursor||batch.cursor===cursor)throw new Error("대화 목록 페이지 커서가 유효하지 않습니다.");cursor=batch.cursor;}throw new Error("대화 목록이 최대 조회 페이지를 초과했습니다.");})();for(const k of conv){try{totalMessages+=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"[]").length}catch{}}return json({users:l.length,conversations:conv.length,messages:totalMessages});}
 if(sub==="users"&&request.method==="GET"){const l=await listKvAll(env,"chat:user:"),users=[];for(const k of l){try{const u=JSON.parse(await env.URL_SHORTER_KV.get(k.name));users.push({id:u.id,nickname:u.nickname,createdAt:u.createdAt})}catch{}}users.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return json({users});}
 if(sub==="users"&&path[4]&&request.method==="DELETE"){return json({error:"이전 삭제 API는 데이터 정합성 보호를 위해 비활성화했어. 회원 관리에서 계정 정지를 사용해 줘."},410);}

 return json({error:"지원하지 않는 관리자 요청입니다."},404);
}


if(path[0]==="api"&&path[1]==="auth"&&path[2]==="google"&&path[3]==="start"&&request.method==="GET"){
 if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET){const missing=new URL("/account/",PAGES_ORIGIN);missing.searchParams.set("google_error","not_configured");return Response.redirect(missing.toString(),302);}
 const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
 await env.URL_SHORTER_KV.put("oauth:google:state:"+state,"1",{expirationTtl:600});
 const redirect="https://web.youthdeveloper-github.workers.dev/api/auth/google/callback";
 const authUrl=new URL("https://accounts.google.com/o/oauth2/v2/auth");
 authUrl.searchParams.set("client_id",env.GOOGLE_CLIENT_ID);authUrl.searchParams.set("redirect_uri",redirect);
 authUrl.searchParams.set("response_type","code");authUrl.searchParams.set("scope","openid email profile");
 authUrl.searchParams.set("state",state);authUrl.searchParams.set("prompt","select_account");
 return Response.redirect(authUrl.toString(),302);
}
if(path[0]==="api"&&path[1]==="auth"&&path[2]==="google"&&path[3]==="callback"&&request.method==="GET"){
 const fail=code=>{const u=new URL("/account/",PAGES_ORIGIN);u.searchParams.set("google_error",code);return Response.redirect(u.toString(),302);};
 const state=url.searchParams.get("state")||"",code=url.searchParams.get("code")||"";
 if(!state||!code||!await env.URL_SHORTER_KV.get("oauth:google:state:"+state))return fail("invalid_state");
 await env.URL_SHORTER_KV.delete("oauth:google:state:"+state);
 if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET||!env.URL_SHORT_KEY)return fail("not_configured");
 try{
  const redirect="https://web.youthdeveloper-github.workers.dev/api/auth/google/callback";
  const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:redirect,grant_type:"authorization_code"})});
  if(!tokenResponse.ok)return fail("token_exchange_failed");
  const tokenData=await tokenResponse.json();
  const profileResponse=await fetch("https://www.googleapis.com/oauth2/v3/userinfo",{headers:{Authorization:"Bearer "+tokenData.access_token}});
  if(!profileResponse.ok)return fail("profile_failed");
  const profile=await profileResponse.json();
  if(!profile.sub||!profile.email||profile.email_verified!==true)return fail("email_not_verified");
  const encodeKey=s=>b64url(Array.from(new TextEncoder().encode(s),b=>String.fromCharCode(b)).join(""));
  const googleKey="chat:google:"+encodeKey(String(profile.sub));
  let uid=await env.URL_SHORTER_KV.get(googleKey),u=null;
  if(uid){const saved=await env.URL_SHORTER_KV.get("chat:user:"+uid);if(saved)u=JSON.parse(saved);}
  if(!u){
   let base=String(profile.name||"Google 사용자").normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,16);
   if(base.length<2)base="Google 사용자";
   let nickname=base,nk="chat:nick:"+encodeKey(nickname.normalize("NFKC").trim().toLocaleLowerCase("ko-KR"));
   if(await env.URL_SHORTER_KV.get(nk)){nickname=(base.slice(0,14)+"-"+String(profile.sub).slice(-4)).slice(0,20);nk="chat:nick:"+encodeKey(nickname.normalize("NFKC").trim().toLocaleLowerCase("ko-KR"));}
   for(let i=0;await env.URL_SHORTER_KV.get(nk)&&i<8;i++){nickname=(base.slice(0,13)+"-"+Math.random().toString(36).slice(2,7)).slice(0,20);nk="chat:nick:"+encodeKey(nickname.normalize("NFKC").trim().toLocaleLowerCase("ko-KR"));}
   if(await env.URL_SHORTER_KV.get(nk))return fail("nickname_conflict");
   u={id:crypto.randomUUID(),nickname,googleSub:String(profile.sub),googleEmail:String(profile.email),authProviders:["google"],createdAt:new Date().toISOString()};
   await env.URL_SHORTER_KV.put(nk,u.id);await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(u));await env.URL_SHORTER_KV.put(googleKey,u.id);
  }
  const payload=b64url(JSON.stringify({uid:u.id,nick:u.nickname,ver:Number(u.tokenVersion||0),exp:Date.now()+604800000})),value="c1."+payload;
  const token=value+"."+await tokenSig(value,env.URL_SHORT_KEY);
  const destination=new URL("/account/",PAGES_ORIGIN);destination.searchParams.set("google_token",token);
  return Response.redirect(destination.toString(),302);
 }catch{return fail("oauth_failed");}
}

if(path[0]==="api"&&path[1]==="chat"){
 const enc=new TextEncoder(),norm=s=>String(s||"").normalize("NFKC").trim().toLocaleLowerCase("ko-KR");
 const keyOf=s=>b64url(Array.from(enc.encode(s),b=>String.fromCharCode(b)).join(""));
 const hash=async(p,s)=>{const k=await crypto.subtle.importKey("raw",enc.encode(p),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:enc.encode(s),iterations:100000,hash:"SHA-256"},k,256);return b64url(Array.from(new Uint8Array(bits),b=>String.fromCharCode(b)).join(""));};
 const issue=async(u)=>{const p=b64url(JSON.stringify({uid:u.id,nick:u.nickname,ver:Number(u.tokenVersion||0),exp:Date.now()+604800000})),v="c1."+p;return v+"."+await tokenSig(v,env.URL_SHORT_KEY);};
 const auth=async()=>{const h=request.headers.get("Authorization")||"",p=h.startsWith("Bearer ")?h.slice(7).split("."):[];if(!env.URL_SHORT_KEY||p.length!==3||p[0]!=="c1")return null;const v=p[0]+"."+p[1];if(await tokenSig(v,env.URL_SHORT_KEY)!==p[2])return null;try{const d=JSON.parse(atob(p[1].replace(/-/g,"+").replace(/_/g,"/")));if(d.exp<Date.now())return null;const raw=await env.URL_SHORTER_KV.get("chat:user:"+d.uid);if(!raw)return null;const u=JSON.parse(raw);if(Number(d.ver||0)!==Number(u.tokenVersion||0))return null;return {id:u.id,youthTalkId:"YT"+String(u.id).replace(/-/g,"").slice(0,10).toUpperCase(),nickname:u.nickname,displayName:u.displayName||u.name||u.nickname,preferredName:u.preferredName||"",email:u.email||"",phone:u.phone||"",avatar:u.avatar||"",role:u.role||"member",suspended:u.suspended===true,suspendedReason:u.suspendedReason||"",suspensionAppeal:u.suspensionAppeal||null};}catch{return null;}};
 const body=async()=>{try{return await request.json()}catch{return null}};const listAll=async(prefix,maxPages=100)=>{const keys=[];let cursor;for(let page=0;page<maxPages;page++){const batch=await env.URL_SHORTER_KV.list({prefix,limit:1000,...(cursor?{cursor}:{})});keys.push(...batch.keys);if(batch.list_complete)return keys;if(!batch.cursor||batch.cursor===cursor)throw new Error("KV 목록 페이지 커서가 유효하지 않습니다: "+prefix);cursor=batch.cursor;}throw new Error("KV 목록이 최대 조회 페이지를 초과했습니다: "+prefix);};
 if(path[2]==="register"&&request.method==="POST"){if(await isRateLimited(env,request,"chat-register",5,3600))return json({error:"가입 요청이 너무 많아. 잠시 후 다시 시도해 줘."},429);const b=await body();if(!b)return json({error:"요청 형식이 올바르지 않습니다."},400);const email=String(b.email||"").trim().toLowerCase(),displayName=String(b.displayName||b.name||"").normalize("NFKC").trim(),password=String(b.password||"");if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:"올바른 이메일 주소를 입력해 주세요."},400);if(email&&(displayName.length<1||displayName.length>30||/[\u0000-\u001f\u007f]/.test(displayName)))return json({error:"이름은 1~30자로 입력해 주세요."},400);if(password.length<8||password.length>128)return json({error:"비밀번호는 8~128자로 입력해 주세요."},400);let nickname=String(b.nickname||"").normalize("NFKC").trim();if(!nickname&&email){nickname="brief-"+crypto.randomUUID().replace(/-/g,"").slice(0,10);}if(nickname.length<2||nickname.length>20||/[\u0000-\u001f\u007f]/.test(nickname))return json({error:"닉네임은 2~20자로 입력해 주세요."},400);const nk="chat:nick:"+keyOf(norm(nickname));if(await env.URL_SHORTER_KV.get(nk))return json({error:"이미 사용 중인 닉네임입니다."},409);const ek=email?"chat:email:"+keyOf(norm(email)):"";if(ek&&await env.URL_SHORTER_KV.get(ek))return json({error:"이미 가입된 이메일 주소입니다."},409);const u={id:crypto.randomUUID(),nickname,displayName:displayName||nickname,preferredName:String(b.nickname||"").normalize("NFKC").trim(),email,salt:crypto.randomUUID()+crypto.randomUUID(),createdAt:new Date().toISOString()};u.passwordHash=await hash(password,u.salt);await env.URL_SHORTER_KV.put(nk,u.id);if(ek)await env.URL_SHORTER_KV.put(ek,u.id);await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(u));return json({token:await issue(u),user:{id:u.id,nickname,displayName:u.displayName,email:u.email}},201);}
 if(path[2]==="login"&&request.method==="POST"){if(await isRateLimited(env,request,"chat-login",10,600))return json({error:"로그인 시도가 너무 많아. 10분 뒤 다시 시도해 줘."},429);const b=await body();if(!b)return json({error:"요청 형식이 올바르지 않습니다."},400);const identifier=String(b.email||b.nickname||"").normalize("NFKC").trim(),emailKey="chat:email:"+keyOf(norm(identifier)),emailId=identifier.includes("@")?await env.URL_SHORTER_KV.get(emailKey):null,id=emailId||await env.URL_SHORTER_KV.get("chat:nick:"+keyOf(norm(identifier))),raw=id?await env.URL_SHORTER_KV.get("chat:user:"+id):null;if(!raw)return json({error:"이메일 또는 비밀번호가 올바르지 않습니다."},401);const u=JSON.parse(raw);if(await hash(String(b.password||""),u.salt)!==u.passwordHash)return json({error:"이메일 또는 비밀번호가 올바르지 않습니다."},401);return json({token:await issue(u),user:{id:u.id,nickname:u.nickname,displayName:u.displayName||u.name||u.nickname,preferredName:u.preferredName||"",email:u.email||"",phone:u.phone||"",avatar:u.avatar||"",role:u.role||"member",suspended:u.suspended===true,suspendedReason:u.suspendedReason||"",suspensionAppeal:u.suspensionAppeal||null}});}
 if(path[2]==="me"&&request.method==="GET"){const u=await auth();return u?json({user:u}):json({error:"로그인이 필요합니다."},401);}if(path[2]==="profiles"&&path[3]&&request.method==="GET"){const viewer=await auth();if(!viewer)return json({error:"로그인이 필요합니다."},401);if(viewer.suspended)return json({error:"정지된 계정은 프로필을 조회할 수 없습니다."},403);const id=decodeURIComponent(path[3]);const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(!raw)return json({error:"사용자를 찾을 수 없습니다."},404);const p=JSON.parse(raw),v=p.publicProfile&&typeof p.publicProfile==="object"?p.publicProfile:{};return json({profile:{id:p.id,nickname:p.nickname,displayName:String(v.publicName||p.displayName||p.nickname||"").slice(0,30),status:String(v.status||"").slice(0,80),bio:String(v.bio||"").slice(0,500),avatar:String(v.avatar||p.avatar||"").slice(0,2400000),cover:String(v.cover||"").slice(0,2400000)}});}
 if(path[2]==="me"&&request.method==="PUT"){
  const u=await auth();
  if(!u)return json({error:"로그인이 필요합니다."},401);
  if(u.suspended)return json({error:"정지된 계정은 정보를 변경할 수 없습니다."},403);
  const b=await body();
  if(!b)return json({error:"요청 형식이 올바르지 않습니다."},400);
  const rawUser=await env.URL_SHORTER_KV.get("chat:user:"+u.id);
  if(!rawUser)return json({error:"계정을 찾을 수 없습니다."},404);
  const member=JSON.parse(rawUser);
  const nickname=String(b.nickname||"").normalize("NFKC").trim();
  const email=String(b.email||"").trim().toLowerCase();
  const phone=String(b.phone||"").trim();
  if(nickname.length<2||nickname.length>20||Array.from(nickname).some(ch=>{const n=ch.charCodeAt(0);return n<32||n===127;}))return json({error:"이름은 2~20자로 입력해 주세요."},400);
  if(email&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254))return json({error:"올바른 이메일 주소를 입력해 주세요."},400);
  if(phone.length>25||(phone&&!/^[0-9+() .-]{7,25}$/.test(phone)))return json({error:"전화번호 형식을 확인해 주세요."},400);
  const nextNick="chat:nick:"+keyOf(norm(nickname));
  const oldNick="chat:nick:"+keyOf(norm(member.nickname||""));
  const nickOwner=await env.URL_SHORTER_KV.get(nextNick);
  if(nickOwner&&nickOwner!==u.id)return json({error:"이미 사용 중인 이름입니다."},409);
  const nextEmail=email?"chat:email:"+keyOf(norm(email)):"";
  const oldEmail=member.email?"chat:email:"+keyOf(norm(member.email)):"";
  if(nextEmail){const emailOwner=await env.URL_SHORTER_KV.get(nextEmail);if(emailOwner&&emailOwner!==u.id)return json({error:"이미 사용 중인 이메일 주소입니다."},409);}
  if(oldNick!==nextNick){await env.URL_SHORTER_KV.delete(oldNick);await env.URL_SHORTER_KV.put(nextNick,u.id);}
  if(oldEmail&&oldEmail!==nextEmail)await env.URL_SHORTER_KV.delete(oldEmail);
  if(nextEmail)await env.URL_SHORTER_KV.put(nextEmail,u.id);
  const profile=b.profile&&typeof b.profile==="object"&&!Array.isArray(b.profile)?b.profile:{};
  const publicName=String(profile.publicName||"").trim(),status=String(profile.status||"").trim(),bio=String(profile.bio||"").trim(),avatar=String(profile.avatar||"").trim(),cover=String(profile.cover||"").trim();
  if(publicName.length>30||status.length>80||bio.length>500||avatar.length>2400000||cover.length>2400000||((avatar&&!/^https?:\/\//i.test(avatar)&&!/^data:image\/(png|jpeg|webp);base64,/i.test(avatar))||(cover&&!/^https?:\/\//i.test(cover)&&!/^data:image\/(png|jpeg|webp);base64,/i.test(cover))))return json({error:"프로필 정보 형식 또는 크기가 올바르지 않습니다."},400);
  member.publicProfile={publicName,status,bio,avatar,cover,updatedAt:new Date().toISOString()};
  member.nickname=nickname;
  member.displayName=nickname;
  member.preferredName=nickname;
  member.email=email;
  member.phone=phone;
  member.updatedAt=new Date().toISOString();
  await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(member));
  return json({ok:true,token:await issue(member),user:{id:member.id,youthTalkId:"YT"+String(member.id).replace(/-/g,"").slice(0,10).toUpperCase(),nickname:member.nickname,displayName:member.displayName,preferredName:member.preferredName,email:member.email,phone:member.phone,avatar:member.avatar||"",role:member.role||"member",suspended:member.suspended===true}});
 }
if(path[2]==="preferences"&&(request.method==="GET"||request.method==="PUT")){const u=await auth();if(!u)return json({error:"로그인이 필요합니다."},401);if(u.suspended)return json({error:"정지된 계정은 설정을 변경할 수 없습니다."},403);const key="brief:preferences:"+u.id;if(request.method==="GET"){let preferences={};try{preferences=JSON.parse(await env.URL_SHORTER_KV.get(key)||"{}")}catch{}return json({preferences});}try{const b=await request.json(),p=b&&b.preferences;if(!p||typeof p!=="object"||Array.isArray(p))return json({error:"설정 형식이 올바르지 않습니다."},400);const allowedCards=["weather","activity","calendar","schedule","travel","dday","goals","recommend","news","drive","alarms","mindful","currency","stocks","fortune","video","evening"];const clean={version:1,updatedAt:new Date().toISOString()};if(p.theme==="light"||p.theme==="dark")clean.theme=p.theme;if(p.cards&&typeof p.cards==="object"&&!Array.isArray(p.cards)){clean.cards={};for(const k of allowedCards)if(typeof p.cards[k]==="boolean")clean.cards[k]=p.cards[k];}const serialized=JSON.stringify(clean);if(serialized.length>12000)return json({error:"설정 데이터가 너무 큽니다."},413);await env.URL_SHORTER_KV.put(key,serialized);return json({ok:true,preferences:clean});}catch{return json({error:"설정을 저장하지 못했습니다."},400);}}

 if(path[0]==="api"&&path[1]==="chat"&&path[2]==="helper"){
  const accountUser=await auth(),adminSession=await isAdmin(request,env);
  if(!adminSession&&(!accountUser||!["helper","admin"].includes(accountUser.role)||accountUser.suspended))return json({error:"도우미 또는 관리자 권한이 필요합니다."},403);
  const actor=accountUser||{id:"admin",nickname:"youthdeveloper",role:"admin"};
  const audit=async(action,detail={})=>env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action,actorId:actor.id,actorNickname:actor.nickname,detail,at:new Date().toISOString()}),{expirationTtl:31536000});
  if(path[3]==="inquiries"&&request.method==="GET"){
   const batch=await env.URL_SHORTER_KV.list({prefix:"support:inquiry:",limit:1000}),inquiries=[];
   for(const entry of batch.keys){try{const item=JSON.parse(await env.URL_SHORTER_KV.get(entry.name)||"null");if(item)inquiries.push({id:item.id,userId:item.userId||null,nickname:item.nickname||"회원",service:item.service||"other",serviceName:item.serviceName||"",subject:item.subject||"",message:item.message||"",status:item.status||"접수",createdAt:item.createdAt||null,updatedAt:item.updatedAt||null,replies:Array.isArray(item.replies)?item.replies:[]});}catch{}}
   inquiries.sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
   return json({inquiries,total:inquiries.length,role:adminSession?"admin":accountUser.role});
  }
  if(path[3]==="inquiries"&&path[4]){
   const id=decodeURIComponent(path[4]),key="support:inquiry:"+id,raw=await env.URL_SHORTER_KV.get(key);
   if(!raw)return json({error:"문의를 찾을 수 없습니다."},404);
   const item=JSON.parse(raw);
   if(request.method==="PATCH"){
    const b=await request.json(),state=String(b.status||"");
    if(!["접수","검토 중","완료","답변 완료"].includes(state))return json({error:"허용되지 않은 처리 상태입니다."},400);
    item.status=state;item.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(item));
    await audit("helper.inquiry_status_changed",{inquiryId:id,status:state});
    return json({ok:true,status:state});
   }
   if(request.method==="POST"&&path[5]==="reply"){
    const b=await request.json(),message=String(b.reply||"").trim();
    if(message.length<2||message.length>5000)return json({error:"답변은 2~5000자로 입력해 주세요."},400);
    item.replies=Array.isArray(item.replies)?item.replies:[];
    item.replies.push({message,admin:actor.nickname||"도우미",role:adminSession?"admin":accountUser.role,createdAt:new Date().toISOString()});
    item.status="답변 완료";item.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(item));
    if(item.userId){const nk="member:notifications:"+item.userId;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}notices.unshift({id:crypto.randomUUID(),title:"문의 답변이 도착했어.",message:String(item.subject||"문의")+" 문의에 답변이 등록됐어.",createdAt:new Date().toISOString(),readAt:null});await env.URL_SHORTER_KV.put(nk,JSON.stringify(notices.slice(0,100)));}
    await audit("helper.inquiry_replied",{inquiryId:id,userId:item.userId||null});
    return json({ok:true,status:item.status});
   }
  }
  return json({error:"지원하지 않는 Helper 요청입니다."},404);
 }

 const u=await auth();if(!u)return json({error:"채팅 로그인이 필요합니다."},401);

 if(u.suspended){if(path[2]==="appeal"&&request.method==="POST"){try{const b=await body(),message=String(b?.message||"").trim();if(message.length<10||message.length>1000)return json({error:"이의제기는 10~1000자로 입력해 주세요."},400);const raw=await env.URL_SHORTER_KV.get("chat:user:"+u.id);if(!raw)return json({error:"계정을 찾을 수 없습니다."},404);const member=JSON.parse(raw);if(member.suspensionAppeal)return json({error:"이 계정은 이미 이의제기를 제출했어. 추가 제출은 할 수 없어."},409);member.suspensionAppeal={message,submittedAt:new Date().toISOString(),status:"접수"};await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(member));return json({ok:true,appeal:member.suspensionAppeal});}catch{return json({error:"이의제기를 제출하지 못했습니다."},400);}}return json({error:"이 계정은 정지되어 있어. 이의제기 외의 기능은 사용할 수 없어.",suspended:true},403);}
 if(path[2]==="appeal"&&request.method==="POST")return json({error:"정지된 계정만 이의제기를 제출할 수 있습니다."},403);
const friendIds=async(owner)=>{try{return JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friends:"+owner)||"[]")}catch{return []}};
 if(path[2]==="friends"&&["hidden","blocked"].includes(path[3])&&(request.method==="GET"||request.method==="POST"||request.method==="DELETE")){
  const kind=path[3],key="youthtalk:"+kind+":"+u.id;
  let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}
  if(request.method==="GET"){
   const friends=[];for(const id of ids){const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(raw){const p=JSON.parse(raw);friends.push({id:p.id,nickname:p.nickname,avatar:p.avatar||""})}}
   return json({ids,friends});
  }
  if(request.method==="POST"){
   const b=await body(),target=String(b?.userId||"");
   if(!target||target===u.id)return json({error:"대상을 확인해 줘."},400);
   const raw=await env.URL_SHORTER_KV.get("chat:user:"+target);if(!raw)return json({error:"회원을 찾을 수 없어."},404);
   if(kind==="hidden"&&!((await friendIds(u.id)).includes(target)))return json({error:"친구만 숨길 수 있어."},409);
   ids=[...new Set([...ids,target])].slice(-500);await env.URL_SHORTER_KV.put(key,JSON.stringify(ids));
   if(kind==="blocked"){
    for(const owner of [u.id,target]){let friends=[];try{friends=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friends:"+owner)||"[]")}catch{}friends=friends.filter(x=>x!==(owner===u.id?target:u.id));await env.URL_SHORTER_KV.put("youthtalk:friends:"+owner,JSON.stringify(friends));}
    for(const owner of [u.id,target]){let pending=[];try{pending=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+owner)||"[]")}catch{}pending=pending.filter(x=>x.from!==(owner===u.id?target:u.id));await env.URL_SHORTER_KV.put("youthtalk:friend-requests:"+owner,JSON.stringify(pending));}
    const fileKeys=await listKvAll(env,"youthtalk:file:");for(const item of fileKeys){let file;try{file=JSON.parse(await env.URL_SHORTER_KV.get(item.name)||"null")}catch{}if(!file||!Array.isArray(file.sharedWith))continue;const revoke=file.owner===u.id?target:file.owner===target?u.id:null;if(revoke&&file.sharedWith.includes(revoke)){file.sharedWith=file.sharedWith.filter(x=>x!==revoke);await env.URL_SHORTER_KV.put(item.name,JSON.stringify(file),{expirationTtl:2592000});}}
   }
   return json({ok:true,ids});
  }
  const target=decodeURIComponent(path[4]||"");if(!target)return json({error:"대상을 확인해 줘."},400);
  ids=ids.filter(x=>x!==target);await env.URL_SHORTER_KV.put(key,JSON.stringify(ids));
  return json({ok:true,ids});
 }
 if(path[2]==="friends"&&request.method==="GET"){let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friends:"+u.id)||"[]")}catch{}let hidden=[],blocked=[];try{hidden=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:hidden:"+u.id)||"[]")}catch{}try{blocked=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}const excluded=new Set([...hidden,...blocked]);const friends=[];for(const id of ids){if(excluded.has(id))continue;const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(raw){const p=JSON.parse(raw);friends.push({id:p.id,nickname:p.nickname,avatar:p.avatar||""})}}return json({friends});}
 if(path[2]==="friends"&&request.method==="POST"){const b=await body(),target=String(b?.userId||"");if(!target||target===u.id)return json({error:"친구를 선택해 줘."},400);const tr=await env.URL_SHORTER_KV.get("chat:user:"+target);if(!tr)return json({error:"회원을 찾을 수 없어."},404);const targetUser=JSON.parse(tr);if(targetUser.suspended===true)return json({error:"정지된 계정에는 친구 요청을 보낼 수 없어."},403);let myBlocked=[],theirBlocked=[];try{myBlocked=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}try{theirBlocked=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+target)||"[]")}catch{}if(myBlocked.includes(target)||theirBlocked.includes(u.id))return json({error:"차단 설정으로 인해 친구 요청을 보낼 수 없어."},403);let requests=[];try{requests=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+target)||"[]")}catch{}const myFriends=await friendIds(u.id),theirFriends=await friendIds(target);if(myFriends.includes(target))return json({ok:true,alreadyFriend:true});if(requests.some(x=>x.from===u.id))return json({ok:true,already:true});requests.unshift({id:crypto.randomUUID(),from:u.id,nickname:u.nickname,createdAt:new Date().toISOString()});await env.URL_SHORTER_KV.put("youthtalk:friend-requests:"+target,JSON.stringify(requests.slice(0,100)));const nk="member:notifications:"+target;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}notices.unshift({id:crypto.randomUUID(),title:"새 친구 요청",message:u.nickname+"님이 친구 요청을 보냈어.",createdAt:new Date().toISOString(),readAt:null});await env.URL_SHORTER_KV.put(nk,JSON.stringify(notices.slice(0,100)));return json({ok:true},201);}
 if(path[2]==="friend-requests"&&path[3]==="all"&&request.method==="GET"){let incoming=[];try{incoming=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+u.id)||"[]")}catch{}const sent=[];const page=await listAll("chat:user:");for(const k of page){if(k.name==="chat:user:"+u.id)continue;try{const target=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null");if(!target)continue;const reqs=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+target.id)||"[]");for(const req of reqs){if(req.from===u.id)sent.push({id:req.id,userId:target.id,nickname:target.nickname,createdAt:req.createdAt});}}catch{}}return json({incoming,sent});}
 if(path[2]==="friend-requests"&&request.method==="GET"){let requests=[];try{requests=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+u.id)||"[]")}catch{}return json({requests});}
 if(path[2]==="friend-requests"&&path[3]&&request.method==="DELETE"){const id=decodeURIComponent(path[3]),b=await body(),targetId=String(b?.userId||"");if(!targetId)return json({error:"요청 상대를 확인해 줘."},400);const key="youthtalk:friend-requests:"+targetId;let reqs=[];try{reqs=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}const req=reqs.find(x=>x.id===id&&x.from===u.id);if(!req)return json({error:"보낸 친구 요청을 찾을 수 없어."},404);await env.URL_SHORTER_KV.put(key,JSON.stringify(reqs.filter(x=>x.id!==id)));return json({ok:true,cancelled:true});}if(path[2]==="friend-requests"&&path[3]&&request.method==="POST"){const b=await body(),id=decodeURIComponent(path[3]);let requests=[];try{requests=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friend-requests:"+u.id)||"[]")}catch{}const req=requests.find(x=>x.id===id);if(!req)return json({error:"친구 요청을 찾을 수 없어."},404);if(b?.accept===true){const senderRaw=await env.URL_SHORTER_KV.get("chat:user:"+req.from);if(!senderRaw)return json({error:"요청을 보낸 계정을 찾을 수 없어."},409);if(JSON.parse(senderRaw).suspended===true)return json({error:"정지된 계정의 친구 요청은 수락할 수 없어."},403);let blockedByReceiver=[],blockedBySender=[];try{blockedByReceiver=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}try{blockedBySender=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+req.from)||"[]")}catch{}if(blockedByReceiver.includes(req.from)||blockedBySender.includes(u.id))return json({error:"차단 설정으로 인해 친구 요청을 수락할 수 없어."},403);}requests=requests.filter(x=>x.id!==id);await env.URL_SHORTER_KV.put("youthtalk:friend-requests:"+u.id,JSON.stringify(requests));if(b?.accept===true){for(const owner of [u.id,req.from]){let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friends:"+owner)||"[]")}catch{}const other=owner===u.id?req.from:u.id;if(!ids.includes(other))ids.push(other);await env.URL_SHORTER_KV.put("youthtalk:friends:"+owner,JSON.stringify(ids.slice(-500)));}}return json({ok:true,accepted:b?.accept===true});}
 if(path[2]==="friends"&&path[3]&&request.method==="DELETE"){const target=decodeURIComponent(path[3]);for(const owner of [u.id,target]){let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:friends:"+owner)||"[]")}catch{}ids=ids.filter(x=>x!==(owner===u.id?target:u.id));await env.URL_SHORTER_KV.put("youthtalk:friends:"+owner,JSON.stringify(ids));}return json({ok:true});}
 if(path[2]==="groups"&&!path[3]&&request.method==="GET"){let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:group-members:"+u.id)||"[]")}catch{}const groups=[];for(const id of ids){try{const g=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:group:"+id)||"null");if(g)groups.push({id:g.id,name:g.name,memberCount:g.members.length,updatedAt:g.updatedAt,lastMessage:g.lastMessage||""})}catch{}}groups.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));return json({groups});}
 if(path[2]==="groups"&&request.method==="POST"){const b=await body(),name=String(b?.name||"").trim().slice(0,40),members=Array.isArray(b?.members)?[...new Set(b.members.map(String).filter(x=>x!==u.id))].slice(0,49):[];if(!name)return json({error:"그룹 이름을 입력해 줘."},400);for(const id of members){const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(!raw)return json({error:"초대할 회원을 찾을 수 없어."},404);const invited=JSON.parse(raw);if(invited.suspended===true)return json({error:"정지된 계정은 그룹에 초대할 수 없어."},403);let blockedByOwner=[],blockedByInvitee=[];try{blockedByOwner=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}try{blockedByInvitee=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+id)||"[]")}catch{}if(blockedByOwner.includes(id)||blockedByInvitee.includes(u.id))return json({error:"차단 설정으로 인해 그룹에 초대할 수 없어."},403);}const g={id:crypto.randomUUID(),name,owner:u.id,members:[u.id,...members],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),messages:[]};await env.URL_SHORTER_KV.put("youthtalk:group:"+g.id,JSON.stringify(g));for(const id of g.members){let list=[];try{list=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:group-members:"+id)||"[]")}catch{}list.unshift(g.id);await env.URL_SHORTER_KV.put("youthtalk:group-members:"+id,JSON.stringify([...new Set(list)].slice(0,100)));}return json({group:{id:g.id,name:g.name,members:g.members}},201);}
 if(path[2]==="groups"&&path[3]&&path[4]==="members"&&request.method==="POST"){const id=decodeURIComponent(path[3]),key="youthtalk:group:"+id;let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(key)||"null")}catch{}if(!g||g.owner!==u.id)return json({error:"그룹 방장만 초대할 수 있어."},403);const b=await body(),target=String(b?.userId||"");if(!target||g.members.includes(target))return json({error:"초대할 회원을 확인해 줘."},400);const targetRaw=await env.URL_SHORTER_KV.get("chat:user:"+target);if(!targetRaw)return json({error:"회원을 찾을 수 없어."},404);if(JSON.parse(targetRaw).suspended===true)return json({error:"정지된 계정은 그룹에 초대할 수 없어."},403);let blockedByOwner=[],blockedByTarget=[];try{blockedByOwner=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}try{blockedByTarget=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+target)||"[]")}catch{}if(blockedByOwner.includes(target)||blockedByTarget.includes(u.id))return json({error:"차단 설정으로 인해 초대할 수 없어."},403);if(g.members.length>=50)return json({error:"그룹은 최대 50명까지 참여할 수 있어."},400);g.members.push(target);g.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(g));let list=[];try{list=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:group-members:"+target)||"[]")}catch{}list.unshift(id);await env.URL_SHORTER_KV.put("youthtalk:group-members:"+target,JSON.stringify([...new Set(list)].slice(0,100)));const nk="member:notifications:"+target;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}notices.unshift({id:crypto.randomUUID(),title:"그룹 초대",message:u.nickname+"님이 "+g.name+" 그룹에 초대했어.",createdAt:new Date().toISOString(),readAt:null,groupId:id});await env.URL_SHORTER_KV.put(nk,JSON.stringify(notices.slice(0,100)));return json({ok:true,members:g.members});}if(path[2]==="groups"&&path[3]&&!path[4]&&request.method==="GET"){
  const id=decodeURIComponent(path[3]);let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:group:"+id)||"null")}catch{}
  if(!g||!Array.isArray(g.members)||!g.members.includes(u.id))return json({error:"그룹에 접근할 수 없어."},403);
  const members=[];for(const memberId of g.members){const raw=await env.URL_SHORTER_KV.get("chat:user:"+memberId);if(raw){const p=JSON.parse(raw);members.push({id:p.id,nickname:p.nickname,avatar:p.avatar||""})}}
  return json({id:g.id,name:g.name,owner:g.owner,members});
 }
 if(path[2]==="groups"&&path[3]&&path[4]==="leave"&&request.method==="POST"){
  const id=decodeURIComponent(path[3]),key="youthtalk:group:"+id;let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(key)||"null")}catch{}
  if(!g||!Array.isArray(g.members)||!g.members.includes(u.id))return json({error:"그룹을 찾을 수 없거나 참여 중이 아니야."},404);
  g.members=g.members.filter(x=>x!==u.id);let transferred=false;
  if(g.owner===u.id&&g.members.length){g.owner=g.members[0];transferred=true;}
  const ownKey="youthtalk:group-members:"+u.id;let own=[];try{own=JSON.parse(await env.URL_SHORTER_KV.get(ownKey)||"[]")}catch{}await env.URL_SHORTER_KV.put(ownKey,JSON.stringify(own.filter(x=>x!==id)));
  if(!g.members.length){await conversationCall(env,"group:"+id,{action:"purge"});await env.URL_SHORTER_KV.delete(key);return json({ok:true,deleted:true});}
  g.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(g));return json({ok:true,owner:g.owner,transferred});
 }
 if(path[2]==="groups"&&path[3]&&path[4]==="members"&&path[5]&&request.method==="DELETE"){
  const id=decodeURIComponent(path[3]),target=decodeURIComponent(path[5]),key="youthtalk:group:"+id;let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(key)||"null")}catch{}
  if(!g||g.owner!==u.id)return json({error:"그룹 방장만 멤버를 내보낼 수 있어."},403);
  if(target===u.id)return json({error:"방장은 멤버 내보내기 대신 그룹을 나가야 해."},400);
  if(!g.members.includes(target))return json({error:"그룹 멤버를 찾을 수 없어."},404);
  g.members=g.members.filter(x=>x!==target);g.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(g));
  const mk="youthtalk:group-members:"+target;let list=[];try{list=JSON.parse(await env.URL_SHORTER_KV.get(mk)||"[]")}catch{}await env.URL_SHORTER_KV.put(mk,JSON.stringify(list.filter(x=>x!==id)));
  return json({ok:true,members:g.members});
 }
 if(path[2]==="groups"&&path[3]&&request.method==="DELETE"&&!path[4]){
  const id=decodeURIComponent(path[3]),key="youthtalk:group:"+id;let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(key)||"null")}catch{}
  if(!g||g.owner!==u.id)return json({error:"그룹 방장만 삭제할 수 있어."},403);
  for(const memberId of g.members||[]){const mk="youthtalk:group-members:"+memberId;let list=[];try{list=JSON.parse(await env.URL_SHORTER_KV.get(mk)||"[]")}catch{}await env.URL_SHORTER_KV.put(mk,JSON.stringify(list.filter(x=>x!==id)));}
  await conversationCall(env,"group:"+id,{action:"purge"});
  await env.URL_SHORTER_KV.delete(key);return json({ok:true,deleted:true});
 }
 if(path[2]==="groups"&&path[3]&&path[4]==="messages"&&(request.method==="GET"||request.method==="POST")){
  const id=decodeURIComponent(path[3]),key="youthtalk:group:"+id;let g;try{g=JSON.parse(await env.URL_SHORTER_KV.get(key)||"null")}catch{}
  if(!g||!Array.isArray(g.members)||!g.members.includes(u.id))return json({error:"그룹에 접근할 수 없어."},403);
  if(!Array.isArray(g.messages||[]))return json({error:"그룹 메시지 데이터가 손상되어 접근을 중단했어."},500);
  const seed=g.messages||[];
  if(request.method==="GET"){
   const result=await conversationCall(env,"group:"+id,{action:"read",userId:u.id,seed});
   const messages=result.messages.map(m=>({...m,unreadCount:g.members.filter(memberId=>memberId!==m.senderId&&!(Array.isArray(m.readBy)&&m.readBy.includes(memberId))).length}));
   const noticeKey="member:notifications:"+u.id;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(noticeKey)||"[]")}catch{}
   let changed=false;for(const n of notices)if(n.groupId===id&&!n.readAt){n.readAt=new Date().toISOString();changed=true;}if(changed)await env.URL_SHORTER_KV.put(noticeKey,JSON.stringify(notices));
   return json({messages,unread:result.unread,group:{id:g.id,name:g.name,members:g.members}});
  }
  const b=await body(),message=String(b?.message||"").trim(),attachment=b?.attachment,clientMessageId=String(b?.clientMessageId||"");
  if(!/^[0-9a-f-]{36}$/i.test(clientMessageId))return json({error:"메시지 요청 ID가 올바르지 않습니다."},400);
  if(!message&&!attachment)return json({error:"메시지나 파일을 추가해 줘."},400);
  if(message.length>2000)return json({error:"메시지는 2000자까지 보낼 수 있어."},400);
  if(attachment){const fileId=String(attachment.id||"");let file=null;try{file=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:file:"+fileId)||"null")}catch{}
   if(!file||file.owner!==u.id)return json({error:"내가 올린 파일만 전송할 수 있어."},403);
   file.sharedWith=[...new Set([...(Array.isArray(file.sharedWith)?file.sharedWith:[]),...g.members])];await env.URL_SHORTER_KV.put("youthtalk:file:"+fileId,JSON.stringify(file),{expirationTtl:2592000});
  }
  const item={id:crypto.randomUUID(),senderId:u.id,senderNickname:u.nickname,message,attachment:attachment&&typeof attachment==="object"?attachment:null,clientMessageId,createdAt:new Date().toISOString(),readBy:[u.id]};
  const result=await conversationCall(env,"group:"+id,{action:"send",senderId:u.id,clientMessageId,message:item,seed});
  if(!result.deduplicated){g.updatedAt=item.createdAt;g.lastMessage=message||"파일";await env.URL_SHORTER_KV.put(key,JSON.stringify(g));
   for(const memberId of g.members)if(memberId!==u.id){const nk="member:notifications:"+memberId;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}
    notices.unshift({id:crypto.randomUUID(),title:g.name+" 새 메시지",message:u.nickname+": "+(message||"파일을 보냈어."),createdAt:item.createdAt,readAt:null,groupId:g.id});await env.URL_SHORTER_KV.put(nk,JSON.stringify(notices.slice(0,100)));
   }
  }
  return json({message:result.message},result.deduplicated?200:201);
 }
 if(path[2]==="attachments"&&request.method==="POST"){const b=await body(),name=String(b?.name||"file").split("/").join("_").split("\\").join("_").slice(0,120),type=String(b?.type||"application/octet-stream"),data=String(b?.data||"");const allowed=["image/png","image/jpeg","image/webp","image/gif","application/pdf","text/plain","application/zip"];if(!allowed.includes(type)||!data.startsWith("data:"+type+";base64,"))return json({error:"지원하지 않는 파일 형식이야."},400);const encoded=data.split(",")[1]||"";let decodedBytes=0;try{decodedBytes=atob(encoded).length}catch{return json({error:"파일 데이터가 올바른 Base64 형식이 아니야."},400);}if(decodedBytes>5*1024*1024)return json({error:"파일은 5MB 이하로 올려 줘."},413);const id=crypto.randomUUID(),record={id,name,type,data,owner:u.id,createdAt:new Date().toISOString()};await env.URL_SHORTER_KV.put("youthtalk:file:"+id,JSON.stringify(record),{expirationTtl:2592000});return json({attachment:{id,name,type,url:"/api/chat/attachments/"+id}},201);}
 if(path[2]==="attachments"&&path[3]&&request.method==="GET"){const id=decodeURIComponent(path[3]);let f;try{f=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:file:"+id)||"null")}catch{}if(!f)return json({error:"파일을 찾을 수 없어."},404);if(f.owner!==u.id&&!(Array.isArray(f.sharedWith)&&f.sharedWith.includes(u.id)))return json({error:"이 파일에 접근할 권한이 없어."},403);const binary=atob((f.data.split(",")[1]||"")),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));return new Response(bytes,{headers:{"Content-Type":f.type,"X-Content-Type-Options":"nosniff","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(f.name),"Cache-Control":"private, no-store",...cors}});}
 if(path[2]==="read"&&request.method==="POST"){
  const b=await body(),oid=String(b?.with||"");if(!oid||oid===u.id)return json({error:"대화 상대를 확인해 줘."},400);
  const pair=[u.id,oid].sort(),key="chat:conversation:"+pair[0]+":"+pair[1],seed=await readStoredArray(env,key);
  if(!seed)return json({error:"대화 데이터가 손상되어 읽기를 중단했어."},500);
  await conversationCall(env,"dm:"+pair.join(":"),{action:"read",userId:u.id,seed});
  return json({ok:true});
 }
 if(path[2]==="notifications"&&request.method==="GET"){const key="member:notifications:"+u.id;let items=[];try{items=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}return json({notifications:items,unread:items.filter(x=>!x.readAt).length});}
 if(path[2]==="notifications"&&path[3]&&request.method==="PATCH"){const key="member:notifications:"+u.id;let items=[];try{items=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}const item=items.find(x=>x.id===decodeURIComponent(path[3]));if(!item)return json({error:"알림을 찾을 수 없습니다."},404);item.readAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(items));return json({ok:true});}
 if(path[2]==="change-password"&&request.method==="POST"){const b=await body(),raw=await env.URL_SHORTER_KV.get("chat:user:"+u.id);if(!b||!raw)return json({error:"요청을 확인해 주세요."},400);const member=JSON.parse(raw),current=String(b.currentPassword||""),next=String(b.newPassword||"");if(await hash(current,member.salt)!==member.passwordHash)return json({error:"현재 비밀번호가 올바르지 않습니다."},401);if(next.length<8||next.length>128)return json({error:"새 비밀번호는 8~128자로 입력해 주세요."},400);member.salt=crypto.randomUUID()+crypto.randomUUID();member.passwordHash=await hash(next,member.salt);member.tokenVersion=Number(member.tokenVersion||0)+1;member.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(member));return json({ok:true,token:await issue(member),message:"비밀번호가 변경됐어. 다른 기기의 세션은 종료됐어."});}
 if(path[2]==="revoke-sessions"&&request.method==="POST"){const b=await body(),raw=await env.URL_SHORTER_KV.get("chat:user:"+u.id);if(!b||!raw)return json({error:"요청을 확인해 줘."},400);const member=JSON.parse(raw);if(await hash(String(b.password||""),member.salt)!==member.passwordHash)return json({error:"비밀번호가 올바르지 않아."},401);member.tokenVersion=Number(member.tokenVersion||0)+1;await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(member));return json({ok:true,token:await issue(member)});}if(path[2]==="account"&&request.method==="DELETE"){
 const b=await body(),raw=await env.URL_SHORTER_KV.get("chat:user:"+u.id);if(!b||!raw)return json({error:"요청을 확인해 주세요."},400);
 const member=JSON.parse(raw);if(String(b.confirmNickname||"")!==member.nickname)return json({error:"계정 닉네임을 정확히 입력해 줘."},400);
 if(await hash(String(b.password||""),member.salt)!==member.passwordHash)return json({error:"비밀번호가 올바르지 않아."},401);
 const nickKey="chat:nick:"+keyOf(norm(member.nickname)),emailKey=member.email?"chat:email:"+keyOf(norm(member.email)):"";
 const users=await listAll("chat:user:");
 for(const k of users){if(k.name==="chat:user:"+u.id)continue;try{const other=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null");if(!other)continue;
  const fk="youthtalk:friends:"+other.id,fr=JSON.parse(await env.URL_SHORTER_KV.get(fk)||"[]");if(fr.includes(u.id))await env.URL_SHORTER_KV.put(fk,JSON.stringify(fr.filter(x=>x!==u.id)));
  const rk="youthtalk:friend-requests:"+other.id,rr=JSON.parse(await env.URL_SHORTER_KV.get(rk)||"[]");if(rr.some(x=>x.from===u.id))await env.URL_SHORTER_KV.put(rk,JSON.stringify(rr.filter(x=>x.from!==u.id)));
  const ik="chat:inbox:"+other.id,ib=JSON.parse(await env.URL_SHORTER_KV.get(ik)||"[]");if(ib.some(x=>x.userId===u.id))await env.URL_SHORTER_KV.put(ik,JSON.stringify(ib.filter(x=>x.userId!==u.id)));
 }catch{}}
 const groups=await listAll("youthtalk:group:");
 for(const k of groups){try{const g=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null");if(!g||!Array.isArray(g.members)||!g.members.includes(u.id))continue;g.members=g.members.filter(x=>x!==u.id);g.messages=(g.messages||[]).filter(m=>m.senderId!==u.id);
  if(!g.members.length){await env.URL_SHORTER_KV.delete(k.name);}else{if(g.owner===u.id)g.owner=g.members[0];await env.URL_SHORTER_KV.put(k.name,JSON.stringify(g));}
  for(const mid of g.members){const mk="youthtalk:group-members:"+mid;let ids=JSON.parse(await env.URL_SHORTER_KV.get(mk)||"[]");if(!ids.includes(g.id)){ids.push(g.id);await env.URL_SHORTER_KV.put(mk,JSON.stringify(ids));}}
 }catch{}}
 for(const k of await listAll("chat:conversation:"))if(k.name.includes(u.id))await env.URL_SHORTER_KV.delete(k.name);
 for(const k of await listAll("youthtalk:file:")){try{const f=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null");if(!f)continue;if(f.owner===u.id)await env.URL_SHORTER_KV.delete(k.name);else if(Array.isArray(f.sharedWith)&&f.sharedWith.includes(u.id)){f.sharedWith=f.sharedWith.filter(x=>x!==u.id);await env.URL_SHORTER_KV.put(k.name,JSON.stringify(f));}}catch{}}
 for(const key of [nickKey,emailKey,"chat:user:"+u.id,"member:notifications:"+u.id,"youthtalk:friends:"+u.id,"youthtalk:friend-requests:"+u.id,"youthtalk:group-members:"+u.id,"chat:inbox:"+u.id])if(key)await env.URL_SHORTER_KV.delete(key);
 return json({ok:true,cleanup:"completed"});
}
  if(path[2]==="profile"&&request.method==="PATCH"){try{const b=await body(),raw=await env.URL_SHORTER_KV.get("chat:user:"+u.id);if(!raw)return json({error:"계정을 찾을 수 없습니다."},404);const member=JSON.parse(raw);if(b.avatar!==undefined){const avatar=String(b.avatar||"");if(avatar&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar)||avatar.length>100000))return json({error:"프로필 이미지는 JPG, PNG, WEBP 형식으로 70KB 이하로 등록해 주세요."},400);member.avatar=avatar;}if(b.nickname!==undefined){const nickname=String(b.nickname||"").normalize("NFKC").trim();if(nickname.length<2||nickname.length>20||/[\u0000-\u001f\u007f]/.test(nickname))return json({error:"닉네임은 2~20자로 입력해 주세요."},400);const nextKey="chat:nick:"+keyOf(norm(nickname)),existing=await env.URL_SHORTER_KV.get(nextKey);if(existing&&existing!==u.id)return json({error:"이미 사용 중인 닉네임입니다."},409);const oldKey="chat:nick:"+keyOf(norm(member.nickname));if(oldKey!==nextKey&&await env.URL_SHORTER_KV.get(oldKey)===u.id)await env.URL_SHORTER_KV.delete(oldKey);await env.URL_SHORTER_KV.put(nextKey,u.id);member.nickname=nickname;}if(b.newPassword!==undefined){const current=String(b.currentPassword||""),next=String(b.newPassword||"");if(await hash(current,member.salt)!==member.passwordHash)return json({error:"현재 비밀번호가 올바르지 않습니다."},401);if(next.length<8||next.length>128)return json({error:"새 비밀번호는 8~128자로 입력해 주세요."},400);member.salt=crypto.randomUUID()+crypto.randomUUID();member.passwordHash=await hash(next,member.salt);member.tokenVersion=Number(member.tokenVersion||0)+1;}member.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(member));return json({ok:true,token:await issue(member),user:{id:member.id,nickname:member.nickname,avatar:member.avatar||"",role:member.role||"member",suspended:member.suspended===true}});}catch(e){return json({error:e?.message||"계정 정보를 저장하지 못했습니다."},400);}}
 if(path[2]==="inquiries"&&request.method==="GET"){const batch=await env.URL_SHORTER_KV.list({prefix:"support:inquiry:",limit:1000}),items=[];for(const item of batch.keys){try{const v=JSON.parse(await env.URL_SHORTER_KV.get(item.name)||"null");if(v&&v.userId===u.id)items.push(v);}catch{}}items.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return json({inquiries:items});}
 if(path[2]==="inquiries"&&request.method==="POST"){const b=await body(),service=String(b?.service||""),serviceName=String(b?.serviceName||""),subject=String(b?.subject||"").trim(),message=String(b?.message||"").trim();if(!["website","youthcraft","webtools","server","ai","other"].includes(service))return json({error:"문의할 서비스를 선택해 줘."},400);if(subject.length<2||subject.length>100||message.length<10||message.length>5000)return json({error:"제목은 2~100자, 내용은 10~5000자로 입력해 줘."},400);const id=crypto.randomUUID(),record={id,userId:u.id,nickname:u.nickname,service,serviceName,subject,message,createdAt:new Date().toISOString(),status:"접수",replies:[]};await env.URL_SHORTER_KV.put("support:inquiry:"+id,JSON.stringify(record));return json({ok:true,inquiry:{id,status:record.status,createdAt:record.createdAt}},201);}
 if(path[2]==="friends"&&request.method==="GET"){let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get("chat:friends:"+u.id)||"[]")}catch{}const friends=[];for(const id of ids){const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(raw){const p=JSON.parse(raw);friends.push({id:p.id,nickname:p.nickname})}}return json({friends});}
 if(path[2]==="friends"&&request.method==="POST"){const b=await body(),oid=String(b&&b.userId||"");if(!oid||oid===u.id)return json({error:"추가할 회원을 선택해 주세요."},400);const raw=await env.URL_SHORTER_KV.get("chat:user:"+oid);if(!raw)return json({error:"사용자를 찾을 수 없습니다."},404);const ownKey="chat:friends:"+u.id,otherKey="chat:friends:"+oid;let own=[],other=[];try{own=JSON.parse(await env.URL_SHORTER_KV.get(ownKey)||"[]")}catch{}try{other=JSON.parse(await env.URL_SHORTER_KV.get(otherKey)||"[]")}catch{}if(!own.includes(oid))own.push(oid);if(!other.includes(u.id))other.push(u.id);await Promise.all([env.URL_SHORTER_KV.put(ownKey,JSON.stringify(own.slice(-500))),env.URL_SHORTER_KV.put(otherKey,JSON.stringify(other.slice(-500)))]);return json({ok:true,friend:{id:oid,nickname:JSON.parse(raw).nickname}});}
 if(path[2]==="friends"&&path[3]&&request.method==="DELETE"){const oid=path[3];for(const owner of [u.id,oid]){const k="chat:friends:"+owner;let ids=[];try{ids=JSON.parse(await env.URL_SHORTER_KV.get(k)||"[]")}catch{}ids=ids.filter(x=>x!==(owner===u.id?oid:u.id));await env.URL_SHORTER_KV.put(k,JSON.stringify(ids))}return json({ok:true});}
 
 if(path[2]==="contacts"&&path[3]==="match"&&request.method==="POST"){const b=await body(),emails=Array.isArray(b?.emails)?[...new Set(b.emails.map(x=>String(x||"").trim().toLowerCase()).filter(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)))].slice(0,100):[];if(!emails.length)return json({users:[],matched:0});const wanted=new Set(emails),l=await env.URL_SHORTER_KV.list({prefix:"chat:user:",limit:1000}),users=[];for(const x of l.keys){const raw=await env.URL_SHORTER_KV.get(x.name);if(!raw)continue;try{const v=JSON.parse(raw);if(v.id!==u.id&&v.email&&wanted.has(String(v.email).trim().toLowerCase()))users.push({id:v.id,youthTalkId:"YT"+String(v.id).replace(/-/g,"").slice(0,10).toUpperCase(),nickname:v.nickname,avatar:v.avatar||""});}catch{}}return json({users,matched:users.length});}if(path[2]==="recommendations"&&request.method==="GET"){const mine=await friendIds(u.id),scores=new Map();for(const fid of mine){const peers=await friendIds(fid);for(const pid of peers)if(pid!==u.id&&!mine.includes(pid))scores.set(pid,(scores.get(pid)||0)+1);}const candidates=[];if(scores.size){for(const [id,mutualFriends] of scores){const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(raw){const p=JSON.parse(raw);candidates.push({id:p.id,youthTalkId:"YT"+String(p.id).replace(/-/g,"").slice(0,10).toUpperCase(),nickname:p.nickname,avatar:p.avatar||"",mutualFriends});}}}else{const l=await env.URL_SHORTER_KV.list({prefix:"chat:user:",limit:1000});for(const x of l.keys){if(x.name==="chat:user:"+u.id)continue;const raw=await env.URL_SHORTER_KV.get(x.name);if(!raw)continue;try{const p=JSON.parse(raw);if(!mine.includes(p.id))candidates.push({id:p.id,youthTalkId:"YT"+String(p.id).replace(/-/g,"").slice(0,10).toUpperCase(),nickname:p.nickname,avatar:p.avatar||"",mutualFriends:0});}catch{}}}candidates.sort((a,b)=>b.mutualFriends-a.mutualFriends||a.nickname.localeCompare(b.nickname,"ko"));return json({users:candidates.slice(0,12)});}if(path[2]==="users"&&request.method==="GET"){const q=norm(url.searchParams.get("q"));if(!q)return json({users:[]});const l=await listAll("chat:user:"),users=[];for(const x of l){const raw=await env.URL_SHORTER_KV.get(x.name);if(!raw)continue;try{const v=JSON.parse(raw),yid="YT"+String(v.id).replace(/-/g,"").slice(0,10).toUpperCase();if(v.id!==u.id&&(norm(v.nickname).includes(q)||yid.toLowerCase().includes(q)))users.push({id:v.id,youthTalkId:yid,nickname:v.nickname,avatar:v.avatar||""});}catch{}}users.sort((a,b)=>a.nickname.localeCompare(b.nickname,"ko"));return json({users:users.slice(0,30)});}
 if(path[2]==="conversations"&&request.method==="GET"){let c=[];try{c=JSON.parse(await env.URL_SHORTER_KV.get("chat:inbox:"+u.id)||"[]")}catch{}for(const item of c){const pair=[u.id,item.userId].sort(),key="chat:conversation:"+pair[0]+":"+pair[1];let messages=[];try{messages=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}item.unreadCount=messages.filter(m=>m.senderId!==u.id&&!(Array.isArray(m.readBy)&&m.readBy.includes(u.id))).length;}c.sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));return json({conversations:c});}
 if(path[2]==="messages"&&path[3]&&request.method==="DELETE"){
  const messageId=decodeURIComponent(path[3]);if(!/^[0-9a-f-]{36}$/i.test(messageId))return json({error:"메시지 ID가 올바르지 않습니다."},400);
  const inbox=JSON.parse(await env.URL_SHORTER_KV.get("chat:inbox:"+u.id)||"[]");
  for(const item of inbox){const pair=[u.id,item.userId].sort(),key="chat:conversation:"+pair[0]+":"+pair[1];const seed=await readStoredArray(env,key);if(!seed)return json({error:"대화 데이터가 손상되어 삭제를 중단했어."},500);const data=await conversationCall(env,"dm:"+pair.join(":"),{action:"snapshot",seed});if(data.messages.some(m=>m.id===messageId)){const result=await conversationCall(env,"dm:"+pair.join(":"),{action:"delete",messageId,senderId:u.id});return json(result);}}
  return json({error:"메시지를 찾을 수 없습니다."},404);
 }
 if(path[2]==="messages"&&request.method==="GET"){
  const oid=String(url.searchParams.get("with")||"");
  if(!oid||oid===u.id)return json({error:"대화 상대를 선택해 주세요."},400);
  const otherRaw=await env.URL_SHORTER_KV.get("chat:user:"+oid);
  if(!otherRaw)return json({error:"사용자를 찾을 수 없습니다."},404);
  const other=JSON.parse(otherRaw),pair=[u.id,oid].sort(),key="chat:conversation:"+pair[0]+":"+pair[1];
  const seed=await readStoredArray(env,key);if(!seed)return json({error:"대화 데이터가 손상되어 읽기를 중단했어. 기존 데이터를 보호했어."},500);
  const result=await conversationCall(env,"dm:"+pair.join(":"),{action:"read",userId:u.id,seed});
  const noticeKey="member:notifications:"+u.id;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(noticeKey)||"[]")}catch{}
  let changed=false;for(const n of notices)if(n.chatUserId===oid&&!n.readAt){n.readAt=new Date().toISOString();changed=true;}
  if(changed)await env.URL_SHORTER_KV.put(noticeKey,JSON.stringify(notices));
  return json({with:{id:other.id,nickname:other.nickname,avatar:other.avatar||"",youthTalkId:"YT"+String(other.id).replace(/-/g,"").slice(0,10).toUpperCase()},messages:result.messages});
 }
 if(path[2]==="messages"&&request.method==="POST"){
  const b=await body();if(!b)return json({error:"요청 형식이 올바르지 않습니다."},400);
  const oid=String(b.with||""),message=String(b.message||"").trim(),attachment=b.attachment&&typeof b.attachment==="object"?b.attachment:null,clientMessageId=String(b.clientMessageId||"");
  if(!/^[0-9a-f-]{36}$/i.test(clientMessageId))return json({error:"메시지 요청 ID가 올바르지 않습니다."},400);
  if(!oid||oid===u.id)return json({error:"대화 상대를 선택해 주세요."},400);
  if((!message&&!attachment)||message.length>2000)return json({error:"메시지는 2000자까지, 파일은 첨부 후 전송해 주세요."},400);
  const otherRaw=await env.URL_SHORTER_KV.get("chat:user:"+oid);if(!otherRaw)return json({error:"사용자를 찾을 수 없습니다."},404);
  const other=JSON.parse(otherRaw);let myBlocked=[],theirBlocked=[];
  try{myBlocked=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+u.id)||"[]")}catch{}
  try{theirBlocked=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:blocked:"+oid)||"[]")}catch{}
  if(myBlocked.includes(oid)||theirBlocked.includes(u.id))return json({error:"차단 설정으로 인해 메시지를 보낼 수 없어."},403);
  if(attachment){const fileId=String(attachment.id||"");let file=null;try{file=JSON.parse(await env.URL_SHORTER_KV.get("youthtalk:file:"+fileId)||"null")}catch{}
   if(!file||file.owner!==u.id)return json({error:"내가 올린 파일만 전송할 수 있어."},403);
   file.sharedWith=[...new Set([...(Array.isArray(file.sharedWith)?file.sharedWith:[]),oid])];await env.URL_SHORTER_KV.put("youthtalk:file:"+fileId,JSON.stringify(file),{expirationTtl:2592000});
  }
  const pair=[u.id,oid].sort(),key="chat:conversation:"+pair[0]+":"+pair[1];
  const seed=await readStoredArray(env,key);if(!seed)return json({error:"대화 데이터가 손상되어 전송을 중단했어. 기존 데이터를 보호했어."},500);
  const createdAt=new Date().toISOString(),item={id:crypto.randomUUID(),senderId:u.id,senderNickname:u.nickname,senderAvatar:u.avatar||"",message,attachment,clientMessageId,readBy:[u.id],createdAt};
  const result=await conversationCall(env,"dm:"+pair.join(":"),{action:"send",senderId:u.id,clientMessageId,message:item,seed});
  if(!result.deduplicated){
   const inbox=async(owner,peer)=>{let a=[];try{a=JSON.parse(await env.URL_SHORTER_KV.get("chat:inbox:"+owner)||"[]")}catch{}a=a.filter(x=>x.userId!==peer.id);a.unshift({userId:peer.id,nickname:peer.nickname,lastMessage:item.message||"파일",updatedAt:item.createdAt});await env.URL_SHORTER_KV.put("chat:inbox:"+owner,JSON.stringify(a.slice(0,200)));};
   await Promise.all([inbox(u.id,{id:other.id,nickname:other.nickname}),inbox(other.id,{id:u.id,nickname:u.nickname})]);
   const nk="member:notifications:"+other.id;let notices=[];try{notices=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}
   notices.unshift({id:crypto.randomUUID(),title:u.nickname+"님의 메시지",message:message||"파일을 보냈어.",createdAt:item.createdAt,readAt:null,chatUserId:u.id});await env.URL_SHORTER_KV.put(nk,JSON.stringify(notices.slice(0,100)));
  }
  return json({message:result.message},result.deduplicated?200:201);
 }
 return json({error:"지원하지 않는 채팅 요청입니다."},404);
}

if(path[0]==="api"&&path[1]==="tools"){
 if(!(await isAdmin(request,env)))return json({error:"서버 인증이 필요합니다."},401);
 const app=path[2]||"";
 const allowedTools=new Set(["chat","ledger","suggestions","notices","status","stats"]);
 if(!allowedTools.has(app))return json({error:"지원하지 않는 도구입니다."},404);
 const key="tool:"+app;
 const load=async()=>{const raw=await env.URL_SHORTER_KV.get(key);if(raw){try{return JSON.parse(raw)}catch{}}return app==="status"?{state:"정상",message:"모든 기능이 정상 작동 중입니다.",updatedAt:new Date().toISOString()}:[]};
 const save=async value=>{await env.URL_SHORTER_KV.put(key,JSON.stringify(value));};
 if(app==="stats"&&request.method==="GET"){const out={};for(const n of ["chat","ledger","suggestions","notices"]){const raw=await env.URL_SHORTER_KV.get("tool:"+n);try{const v=JSON.parse(raw||"[]");out[n]=Array.isArray(v)?v.length:0}catch{out[n]=0}}return json({stats:out,storage:"Cloudflare KV",generatedAt:new Date().toISOString()});}
 if(request.method==="GET")return json({data:await load()});
 if(app==="status"&&request.method==="PUT"){try{const b=await request.json();const state=String(b.state||"");const message=String(b.message||"").trim();if(!["정상","점검 중","장애"].includes(state)||!message||message.length>1000)return json({error:"상태 또는 설명이 올바르지 않습니다."},400);const v={state,message,updatedAt:new Date().toISOString()};await save(v);return json({ok:true,data:v})}catch{return json({error:"요청 형식이 올바르지 않습니다."},400)}}
 if(app==="status")return json({error:"상태 변경은 PUT을 사용하세요."},405);
 const items=await load();if(!Array.isArray(items))return json({error:"저장 데이터 형식 오류"},500);
 if(request.method==="POST"){try{const b=await request.json();let item={id:crypto.randomUUID(),createdAt:new Date().toISOString()};
 if(app==="chat"){item.name=String(b.name||"").trim().slice(0,30);item.message=String(b.message||"").trim().slice(0,500);if(!item.name||!item.message)return json({error:"닉네임과 메시지를 입력해 주세요."},400);}
 if(app==="ledger"){item.type=b.type==="out"?"out":"in";item.amount=Number(b.amount);item.memo=String(b.memo||"").trim().slice(0,100);if(!Number.isSafeInteger(item.amount)||item.amount<1||item.amount>100000000||!item.memo)return json({error:"금액 또는 내용을 확인해 주세요."},400);}
 if(app==="suggestions"){item.title=String(b.title||"").trim().slice(0,100);item.body=String(b.body||"").trim().slice(0,3000);item.state="접수";if(!item.title||!item.body)return json({error:"제목과 내용을 입력해 주세요."},400);}
 if(app==="notices"){item.title=String(b.title||"").trim().slice(0,120);item.body=String(b.body||"").trim().slice(0,5000);item.pinned=b.pinned===true;item.publishAt=b.publishAt?new Date(b.publishAt).toISOString():null;if(!item.title||!item.body)return json({error:"제목과 내용을 입력해 주세요."},400);}
 items.push(item);const cap=app==="chat"?500:2000;if(items.length>cap)items.splice(0,items.length-cap);await save(items);await env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action:"notice.created",detail:{noticeId:item.id,pinned:item.pinned,publishAt:item.publishAt},at:new Date().toISOString()}),{expirationTtl:31536000});return json({ok:true,item},201)}catch{return json({error:"요청 본문을 읽을 수 없습니다."},400)}}
 const id=path[3]||"";
 if(request.method==="PUT"){const index=items.findIndex(x=>x.id===id);if(index<0)return json({error:"항목을 찾을 수 없습니다."},404);try{const b=await request.json();if(app==="suggestions"){const state=String(b.state||"");if(!["접수","검토 중","완료"].includes(state))return json({error:"상태 값이 올바르지 않습니다."},400);items[index].state=state}else if(app==="notices"){const title=String(b.title||"").trim().slice(0,120),body=String(b.body||"").trim().slice(0,5000);if(!title||!body)return json({error:"제목과 내용을 입력해 주세요."},400);items[index].title=title;items[index].body=body;items[index].pinned=b.pinned===true;items[index].publishAt=b.publishAt?new Date(b.publishAt).toISOString():null;items[index].updatedAt=new Date().toISOString()}else return json({error:"이 항목은 수정할 수 없습니다."},405);await save(items);await env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action:"notice.updated",detail:{noticeId:id,pinned:items[index].pinned,publishAt:items[index].publishAt},at:new Date().toISOString()}),{expirationTtl:31536000});return json({ok:true,item:items[index]})}catch{return json({error:"요청 본문을 읽을 수 없습니다."},400)}}
 if(request.method==="DELETE"){if(!id)return json({error:"항목 ID가 필요합니다."},400);const next=items.filter(x=>x.id!==id);if(next.length===items.length)return json({error:"항목을 찾을 수 없습니다."},404);await save(next);return json({ok:true,id})}
 return json({error:"지원하지 않는 HTTP 메서드입니다."},405);
}

if(path[0]==="api"&&path[1]==="admin"&&path[2]==="login"&&request.method==="POST"){if(await isRateLimited(env,request,"admin-login",5,600))return json({error:"로그인 시도가 너무 많아. 10분 뒤 다시 시도해 줘."},429);try{const body=await request.json();const username=String(body.username||"").normalize("NFKC").trim();const password=String(body.password||"");let allowed=false,adminUid=null;if(username){const normalized=username.toLocaleLowerCase("ko-KR");const bytes=new TextEncoder().encode(normalized);const binary=Array.from(bytes,b=>String.fromCharCode(b)).join("");const nk="chat:nick:"+b64url(binary);const uid=await env.URL_SHORTER_KV.get(nk);const raw=uid?await env.URL_SHORTER_KV.get("chat:user:"+uid):null;if(raw){const u=JSON.parse(raw);if(u.role==="admin"&&u.suspended!==true){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:new TextEncoder().encode(u.salt),iterations:100000,hash:"SHA-256"},key,256);const digest=b64url(Array.from(new Uint8Array(bits),b=>String.fromCharCode(b)).join(""));allowed=digest===u.passwordHash;if(allowed)adminUid=u.id;}}}if(!allowed)return json({error:"아이디 또는 비밀번호가 올바르지 않습니다."},401);if(!env.URL_SHORT_KEY)return json({error:"URL_SHORT_KEY 설정이 없습니다."},500);const adminRaw=await env.URL_SHORTER_KV.get("chat:user:"+adminUid);if(!adminRaw)return json({error:"관리자 계정을 찾을 수 없습니다."},401);return json({token:await makeAdminToken(env.URL_SHORT_KEY,JSON.parse(adminRaw)),expiresIn:28800});}catch{return json({error:"로그인 요청 오류"},400);}}if(path[0]==="api"&&path[1]==="admin"){if(!(await isAdmin(request,env)))return json({error:"관리자 인증이 필요합니다."},401);

 const audit=async(action,detail={})=>{const id=new Date().toISOString()+":"+crypto.randomUUID();await env.URL_SHORTER_KV.put("admin:audit:"+id,JSON.stringify({id,action,detail,at:new Date().toISOString()}),{expirationTtl:31536000});};
 const adminActor=await getAdminUser(request,env);
 const passwordHash=async(password,salt)=>{const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:new TextEncoder().encode(salt),iterations:100000,hash:"SHA-256"},key,256);return b64url(Array.from(new Uint8Array(bits),b=>String.fromCharCode(b)).join(""));};
 if(path[2]==="password"&&request.method==="POST"){
  try{const b=await request.json(),current=String(b.currentPassword||""),next=String(b.newPassword||"");if(next.length<8||next.length>128)return json({error:"새 비밀번호는 8~128자로 입력해 주세요."},400);const raw=await env.URL_SHORTER_KV.get("chat:user:"+adminActor.id);const u=JSON.parse(raw);if(await passwordHash(current,u.salt)!==u.passwordHash)return json({error:"현재 비밀번호가 올바르지 않습니다."},401);u.salt=crypto.randomUUID()+crypto.randomUUID();u.passwordHash=await passwordHash(next,u.salt);u.tokenVersion=Number(u.tokenVersion||0)+1;u.passwordChangedAt=new Date().toISOString();await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(u));await audit("admin.password_changed",{memberId:u.id});return json({ok:true,reauthRequired:true});}catch(e){return json({error:e?.message||"비밀번호 변경에 실패했습니다."},400);}
 }
 if(path[2]==="members"&&path.length===3&&request.method==="POST"){
  try{const b=await request.json(),nickname=String(b.nickname||"").normalize("NFKC").trim(),password=String(b.password||""),role=String(b.role||"member");if(nickname.length<2||nickname.length>20||/[\u0000-\u001f\u007f]/.test(nickname))return json({error:"닉네임은 2~20자로 입력해 주세요."},400);if(password.length<8||password.length>128)return json({error:"비밀번호는 8~128자로 입력해 주세요."},400);if(!["member","helper","admin"].includes(role))return json({error:"권한 값이 올바르지 않습니다."},400);const norm=nickname.toLocaleLowerCase("ko-KR"),bytes=new TextEncoder().encode(norm),binary=Array.from(bytes,b=>String.fromCharCode(b)).join(""),nickKey="chat:nick:"+b64url(binary);if(await env.URL_SHORTER_KV.get(nickKey))return json({error:"이미 사용 중인 닉네임입니다."},409);const u={id:crypto.randomUUID(),nickname,displayName:nickname,preferredName:nickname,role,salt:crypto.randomUUID()+crypto.randomUUID(),createdAt:new Date().toISOString(),createdBy:adminActor.id};u.passwordHash=await passwordHash(password,u.salt);await env.URL_SHORTER_KV.put(nickKey,u.id);await env.URL_SHORTER_KV.put("chat:user:"+u.id,JSON.stringify(u));await audit("member.created",{memberId:u.id,nickname,role});return json({ok:true,member:{id:u.id,nickname,role,createdAt:u.createdAt}},201);}catch(e){return json({error:e?.message||"사용자 추가에 실패했습니다."},400);}
 }
 if(path[2]==="members"&&path[3]&&path[4]==="password"&&request.method==="POST"){
  try{const id=decodeURIComponent(path[3]),b=await request.json(),next=String(b.newPassword||"");if(next.length<8||next.length>128)return json({error:"새 비밀번호는 8~128자로 입력해 주세요."},400);const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(!raw)return json({error:"회원을 찾을 수 없습니다."},404);const u=JSON.parse(raw);if(String(u.nickname||"").normalize("NFKC").trim().toLocaleLowerCase("ko-KR")==="youthdeveloper")return json({error:"기본 최고 관리자 비밀번호는 본인 계정의 비밀번호 변경 메뉴에서만 변경할 수 있습니다."},403);u.salt=crypto.randomUUID()+crypto.randomUUID();u.passwordHash=await passwordHash(next,u.salt);u.tokenVersion=Number(u.tokenVersion||0)+1;u.passwordChangedAt=new Date().toISOString();await env.URL_SHORTER_KV.put("chat:user:"+id,JSON.stringify(u));await audit("member.password_reset",{memberId:id,nickname:u.nickname});return json({ok:true,memberId:id,revokedSessions:true});}catch(e){return json({error:e?.message||"비밀번호 재설정에 실패했습니다."},400);}
 }
 if(path[2]==="appeals"&&request.method==="GET"){
  const memberKeys=await listKvAll(env,"chat:user:"),appeals=[];for(const k of memberKeys){try{const u=JSON.parse(await env.URL_SHORTER_KV.get(k.name)||"null");if(u&&u.suspensionAppeal)appeals.push({userId:u.id,nickname:u.nickname,suspended:u.suspended===true,suspendedReason:u.suspendedReason||"",appeal:u.suspensionAppeal});}catch{}}appeals.sort((a,b)=>String(b.appeal.submittedAt||"").localeCompare(String(a.appeal.submittedAt||"")));return json({appeals});
 }
 if(path[2]==="appeals"&&path[3]&&request.method==="PATCH"){
  try{const id=decodeURIComponent(path[3]),b=await request.json(),decision=String(b.decision||""),reply=String(b.reply||"").trim();if(!["accepted","rejected","reviewing"].includes(decision))return json({error:"처리 상태가 올바르지 않습니다."},400);if(reply.length>1000)return json({error:"답변은 1000자 이내로 입력해 주세요."},400);const raw=await env.URL_SHORTER_KV.get("chat:user:"+id);if(!raw)return json({error:"회원을 찾을 수 없습니다."},404);const u=JSON.parse(raw);if(!u.suspensionAppeal)return json({error:"이의제기를 찾을 수 없습니다."},404);u.suspensionAppeal={...u.suspensionAppeal,status:decision==="accepted"?"승인":decision==="rejected"?"기각":"검토 중",adminReply:reply,reviewedAt:new Date().toISOString(),reviewedBy:adminActor.id};if(decision==="accepted"){u.suspended=false;u.suspendedReason="";u.suspendedAt=null;u.suspensionExpiresAt=null;}await env.URL_SHORTER_KV.put("chat:user:"+id,JSON.stringify(u));await audit("member.appeal_"+decision,{memberId:id});return json({ok:true,appeal:u.suspensionAppeal,suspended:u.suspended===true});}catch(e){return json({error:e?.message||"이의제기 처리에 실패했습니다."},400);}
 }

 if(path[2]==="notifications"&&request.method==="POST"){const b=await request.json(),message=String(b.message||"").trim(),title=String(b.title||"").trim(),target=String(b.target||"all");if(title.length<1||title.length>100||message.length<1||message.length>2000)return json({error:"제목 1~100자, 내용 1~2000자로 입력해 줘."},400);const n={id:crypto.randomUUID(),title,message,createdAt:new Date().toISOString(),readAt:null};let recipients=[];if(target==="all"){let cursor;let complete=false;for(let page=0;page<100;page++){const batch=await env.URL_SHORTER_KV.list({prefix:"chat:user:",limit:1000,...(cursor?{cursor}:{})});recipients.push(...batch.keys.map(x=>x.name.slice("chat:user:".length)));if(batch.list_complete===true){complete=true;break;}if(!batch.cursor||batch.cursor===cursor)throw new Error("회원 목록 페이지 커서가 유효하지 않습니다.");cursor=batch.cursor;}if(!complete)throw new Error("전체 회원 목록이 최대 조회 페이지를 초과했습니다.");}else{if(!/^[0-9a-f-]{20,}$/i.test(target))return json({error:"대상 회원 ID가 올바르지 않아."},400);if(!await env.URL_SHORTER_KV.get("chat:user:"+target))return json({error:"회원을 찾을 수 없어."},404);recipients=[target];}for(const uid of recipients){const key="member:notifications:"+uid;let items=[];try{items=JSON.parse(await env.URL_SHORTER_KV.get(key)||"[]")}catch{}items.unshift({...n});await env.URL_SHORTER_KV.put(key,JSON.stringify(items.slice(0,100)));}await audit("notification.sent",{target,count:recipients.length,title});return json({ok:true,sent:recipients.length});}
 if(path[2]==="audit"&&request.method==="GET"){const auditKeys=await listKvAll(env,"admin:audit:"),logs=[];for(const item of auditKeys){try{logs.push(JSON.parse(await env.URL_SHORTER_KV.get(item.name)||"null"))}catch{}}logs.sort((a,b)=>String(b.at).localeCompare(String(a.at)));return json({logs:logs.slice(0,300)});}
 if(path[2]==="health"&&request.method==="GET"){const checks=[];for(const [name,target] of [["홈페이지",PAGES_ORIGIN],["YouthCraft",PAGES_ORIGIN+"/youthcraft/"],["웹 도구",PAGES_ORIGIN+"/services.html"],["회원 계정",PAGES_ORIGIN+"/account/"],["Worker API","https://web.youthdeveloper-github.workers.dev/api/public/notices"]]){const start=Date.now();try{const response=await fetch(target,{method:"GET",signal:AbortSignal.timeout(5000)});checks.push({name,status:response.ok?"online":"degraded",httpStatus:response.status,latencyMs:Date.now()-start});}catch{checks.push({name,status:"offline",latencyMs:Date.now()-start});}}return json({checks,checkedAt:new Date().toISOString()});}
 if(path[2]==="backup"&&request.method==="GET"){const inquiries=await listKvAll(env,"support:inquiry:"),notices=await env.URL_SHORTER_KV.get("tool:notices");let inquiryData=[];for(const item of inquiries){try{const v=JSON.parse(await env.URL_SHORTER_KV.get(item.name)||"null");if(v)inquiryData.push(v)}catch{}}let noticeData=[];try{noticeData=JSON.parse(notices||"[]")}catch{}return json({backupVersion:1,createdAt:new Date().toISOString(),scope:"운영 데이터만 포함. 비밀번호·세션·인증 비밀정보 및 회원 개인정보는 제외.",notices:noticeData,inquiries:inquiryData});}
 if(path[2]==="backup"&&request.method==="PUT"){const b=await request.json();if(b.backupVersion!==1||!Array.isArray(b.notices)||!Array.isArray(b.inquiries)||b.notices.length>500||b.inquiries.length>1000)return json({error:"지원하지 않거나 크기가 잘못된 백업 파일이야."},400);if(b.notices.some(x=>!x||typeof x.title!=="string"||typeof x.body!=="string"||x.title.length>120||x.body.length>5000))return json({error:"공지 데이터 형식이 올바르지 않아."},400);for(const item of b.inquiries){if(!item||typeof item.id!=="string"||item.id.length>100||typeof item.subject!=="string"||item.subject.length>100||typeof item.message!=="string"||item.message.length>5000)return json({error:"문의 데이터 형식이 올바르지 않아."},400);}await env.URL_SHORTER_KV.put("tool:notices",JSON.stringify(b.notices));const oldInquiries=await listKvAll(env,"support:inquiry:");for(const old of oldInquiries)await env.URL_SHORTER_KV.delete(old.name);for(const item of b.inquiries)await env.URL_SHORTER_KV.put("support:inquiry:"+item.id,JSON.stringify(item));await audit("backup.restored",{notices:b.notices.length,inquiries:b.inquiries.length});return json({ok:true,notices:b.notices.length,inquiries:b.inquiries.length});}
 if(path[2]==="analytics"&&request.method==="GET"){const now=new Date(),days=[],services={};let totalServices=0;for(let i=6;i>=0;i--){const d=new Date(now);d.setUTCDate(d.getUTCDate()-i);const key=d.toISOString().slice(0,10),raw=await env.URL_SHORTER_KV.get("analytics:day:"+key);let v={visits:0,services:0};try{v=JSON.parse(raw||"{}")}catch{}days.push({date:key,label:key.slice(5),visits:Number(v.visits||0)});totalServices+=Number(v.services||0);}try{Object.assign(services,JSON.parse(await env.URL_SHORTER_KV.get("analytics:services")||"{}"))}catch{}const members=await listKvAll(env,"chat:user:");return json({stats:{totalVisits:Number(await env.URL_SHORTER_KV.get("analytics:total")||0),todayVisits:days.at(-1)?.visits||0,members:members.length,totalServices,days,services},generatedAt:new Date().toISOString()});}
if(path[2]==="inquiries"&&(request.method==="GET"||(path[3]&&request.method==="PATCH"))){try{if(request.method==="GET"){const inquiryKeys=await listKvAll(env,"support:inquiry:"),inquiries=[];for(const item of inquiryKeys){try{const v=JSON.parse(await env.URL_SHORTER_KV.get(item.name)||"null");if(v)inquiries.push(v);}catch{}}inquiries.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return json({inquiries});}const id=decodeURIComponent(path[3]),key="support:inquiry:"+id,raw=await env.URL_SHORTER_KV.get(key);if(!raw)return json({error:"문의를 찾을 수 없습니다."},404);const item=JSON.parse(raw),b=await request.json(),message=String(b.reply||"").trim();if(message.length<2||message.length>5000)return json({error:"답변은 2~5000자로 입력해 주세요."},400);item.replies=Array.isArray(item.replies)?item.replies:[];item.replies.push({message,admin:"youthdeveloper",createdAt:new Date().toISOString()});if(item.userId){const nk="member:notifications:"+item.userId;let ns=[];try{ns=JSON.parse(await env.URL_SHORTER_KV.get(nk)||"[]")}catch{}ns.unshift({id:crypto.randomUUID(),title:"문의 답변이 도착했어.",message:item.subject+" 문의에 답변이 등록됐어.",createdAt:new Date().toISOString(),readAt:null});await env.URL_SHORTER_KV.put(nk,JSON.stringify(ns.slice(0,100)));}item.status="답변 완료";item.updatedAt=new Date().toISOString();await env.URL_SHORTER_KV.put(key,JSON.stringify(item));await env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action:"inquiry.replied",detail:{inquiryId:id,userId:item.userId},at:new Date().toISOString()}),{expirationTtl:31536000});return json({ok:true,inquiry:item});}catch(e){return json({error:e?.message||"문의 처리에 실패했습니다."},400);}}
if(path[2]==="members"&&(request.method==="GET"||(path[3]&&request.method==="PATCH"))){
 try{
  if(request.method==="GET"){
   const members=[];let cursor;
   let complete=false;for(let page=0;page<100;page++){
    const batch=await env.URL_SHORTER_KV.list({prefix:"chat:user:",limit:1000,...(cursor?{cursor}:{})});
    for(const item of batch.keys){const raw=await env.URL_SHORTER_KV.get(item.name);if(!raw)continue;try{const u=JSON.parse(raw);members.push({id:u.id,nickname:u.nickname,email:u.email||"",createdAt:u.createdAt||null,role:u.role||"member",suspended:u.suspended===true,suspendedReason:u.suspendedReason||"",suspendedAt:u.suspendedAt||null,suspensionAppeal:u.suspensionAppeal||null});}catch{}}
    if(batch.list_complete===true){complete=true;break;}if(!batch.cursor||batch.cursor===cursor)throw new Error("회원 목록 페이지 커서가 유효하지 않습니다.");cursor=batch.cursor;
   }if(!complete)throw new Error("회원 목록이 최대 조회 페이지를 초과했습니다.");
   members.sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
   return json({members,total:members.length});
  }
  const id=decodeURIComponent(path[3]),raw=await env.URL_SHORTER_KV.get("chat:user:"+id);
  if(!raw)return json({error:"회원을 찾을 수 없습니다."},404);
  const member=JSON.parse(raw);
  if(String(member.nickname||"").normalize("NFKC").trim().toLocaleLowerCase("ko-KR")==="youthdeveloper")return json({error:"기본 관리자 계정은 이 화면에서 권한 변경 또는 정지할 수 없습니다."},403);
  const previousRole=member.role||"member",previousSuspended=member.suspended===true;
  const b=await request.json();
  if(Object.prototype.hasOwnProperty.call(b,"role")){const role=String(b.role);if(!["admin","member","helper"].includes(role))return json({error:"권한 값이 올바르지 않습니다."},400);member.role=role;}
  if(Object.prototype.hasOwnProperty.call(b,"suspended")){if(typeof b.suspended!=="boolean")return json({error:"계정 상태 값이 올바르지 않습니다."},400);if(b.suspended){const reason=String(b.reason||"").trim();if(reason.length<5||reason.length>500)return json({error:"정지 사유는 5~500자로 입력해 주세요."},400);member.suspended=true;member.suspendedReason=reason;member.suspendedAt=new Date().toISOString();member.suspensionAppeal=null;}else{member.suspended=false;member.suspendedReason="";member.suspendedAt=null;}}
  if(previousRole!==(member.role||"member")||previousSuspended!==(member.suspended===true))member.tokenVersion=Number(member.tokenVersion||0)+1;
  await env.URL_SHORTER_KV.put("chat:user:"+id,JSON.stringify(member));
  await env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action:"member.updated",detail:{memberId:id,role:member.role,suspended:member.suspended===true},at:new Date().toISOString()}),{expirationTtl:31536000});
  return json({ok:true,member:{id:member.id,nickname:member.nickname,role:member.role||"member",suspended:member.suspended===true}});
 }catch{return json({error:"회원 관리 요청을 처리하지 못했습니다."},400);}
}
if(path[2]==="github"&&(request.method==="GET"||request.method==="PUT")){
 try{
  if(!env.GIT_TOKEN)return json({error:"Worker의 GIT_TOKEN 환경변수가 설정되지 않았습니다."},500);
  const allowed=new Set(["data/apps.json","data/socials.json","data/updates.json","data/versions.json","data/nolguro-mini-quiz.json","data/nolguro-five-seconds.json"]);
  const qpath=request.method==="GET"?url.searchParams.get("path"):null;
  const body=request.method==="PUT"?await request.json():null;
  const filePath=String(qpath||(body&&body.path)||"");
  const branch=String((request.method==="GET"?url.searchParams.get("branch"):body&&body.branch)||"main");
  const repo=String((body&&body.repo)||"youthdeveloping/youthdeveloping.github.io");
  if(repo!=="youthdeveloping/youthdeveloping.github.io"||!allowed.has(filePath)||branch!=="main")return json({error:"허용되지 않은 저장소·파일·브랜치입니다."},400);
  const api="https://api.github.com/repos/"+repo+"/contents/"+filePath.split("/").map(encodeURIComponent).join("/")+"?ref="+encodeURIComponent(branch);
  const ghHeaders={Authorization:"Bearer "+env.GIT_TOKEN,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"YouthDeveloper-Admin"};
  if(request.method==="GET"){
   const gr=await fetch(api,{headers:ghHeaders});
   if(!gr.ok)return json({error:"GitHub 파일 조회에 실패했습니다.",status:gr.status},gr.status===404?404:502);
   const file=await gr.json();
   const bin=atob(String(file.content||"").replace(/\s/g,""));
   const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));
   return json({content:new TextDecoder().decode(bytes),sha:file.sha,path:filePath,branch});
  }
  if(typeof body.content!=="string"||body.content.length>500000)return json({error:"파일 내용이 없거나 너무 큽니다."},400);
  let sha;
  const current=await fetch(api,{headers:ghHeaders});
  if(current.ok)sha=(await current.json()).sha;
  else if(current.status!==404)return json({error:"GitHub 기존 파일 확인에 실패했습니다.",status:current.status},502);
  const bytes=new TextEncoder().encode(body.content);let binary="";
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  const payload={message:String(body.message||"Update "+filePath+" via admin").slice(0,120),content:btoa(binary),branch};
  if(sha)payload.sha=sha;
  const wr=await fetch(api,{method:"PUT",headers:{...ghHeaders,"Content-Type":"application/json"},body:JSON.stringify(payload)});
  const result=await wr.json().catch(()=>({}));
  if(!wr.ok)return json({error:"GitHub 저장에 실패했습니다.",status:wr.status,detail:result.message||""},wr.status===409||wr.status===422?409:502);
  await env.URL_SHORTER_KV.put("admin:audit:"+new Date().toISOString()+":"+crypto.randomUUID(),JSON.stringify({action:"github.file_updated",detail:{path:filePath,commit:result.commit&&result.commit.sha||null},at:new Date().toISOString()}),{expirationTtl:31536000});return json({ok:true,path:filePath,commit:result.commit&&result.commit.sha||null});
 }catch(e){return json({error:"GitHub 연결 처리 중 오류가 발생했습니다."},500);}
}
if(path.length===3&&path[2]==="links"&&request.method==="GET"){const listing=await env.URL_SHORTER_KV.list({prefix:"link:",limit:1000});const links=[];for(const item of listing.keys){const key=item.name.slice(5);const data=await env.URL_SHORTER_KV.get(item.name);if(!data)continue;try{const r=JSON.parse(data);links.push({key,url:r.url,createdAt:r.createdAt||null,clicks:Number(r.clicks||0),alias:Boolean(r.alias),shortUrl:PAGES_ORIGIN+"/s/"+encodeURIComponent(key)});}catch{}}links.sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));return json({links,truncated:listing.list_complete===false});}if(path.length===4&&path[2]==="links"&&request.method==="DELETE"){const key=decodeURIComponent(path[3]||"");if(!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(key))return json({error:"잘못된 코드입니다."},400);await env.URL_SHORTER_KV.delete("link:"+key);await env.URL_SHORTER_KV.delete(key);return json({ok:true,key});}return json({error:"지원하지 않는 관리자 요청입니다."},404);}
if(request.method==="GET"&&path.length===1&&path[0]!=="api"){const key=decodeURIComponent(path[0]);const found=await getRecord(env,key);if(!found||!validUrl(found.record.url))return new Response("존재하지 않거나 만료된 단축 링크입니다.",{status:404,headers:{"Content-Type":"text/plain; charset=utf-8"}});if(!found.record.legacy)await env.URL_SHORTER_KV.put(found.storageKey,JSON.stringify({...found.record,clicks:Number(found.record.clicks||0)+1,lastClickedAt:new Date().toISOString()}));return Response.redirect(found.record.url,302);}return new Response("Not Found",{status:404,headers:cors});}catch(e){return new Response(JSON.stringify({error:"Worker internal error",detail:String(e&&e.message||e).slice(0,200)}),{status:500,headers:{"Content-Type":"application/json; charset=utf-8",...cors}});}}};