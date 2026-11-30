/* YouthDeveloper Release System - by ChatGPT Ai */
(async()=>{'use strict';
const path=location.pathname.toLowerCase();
const key=path.includes('/youthcraft/photocraft')?'photocraft':path.startsWith('/youthcraft/')?'youthcraft':'portal';
let project={name:key==='portal'?'YouthDeveloper':key==='youthcraft'?'YouthCraft':'PhotoCraft',version:'1.0.0',stage:'stable'};
try{const r=await fetch('/data/versions.json?'+Date.now(),{cache:'no-store'});if(r.ok){const d=await r.json();if(d.projects&&d.projects[key])project=d.projects[key];}}catch{}
const style=document.createElement('style');
style.textContent='.yd-version{position:fixed;right:14px;bottom:14px;z-index:9998;display:inline-flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid rgba(97,255,154,.25);border-radius:7px;background:rgba(7,12,16,.92);backdrop-filter:blur(12px);color:#aab8b1;font:10px/1.3 ui-monospace,Consolas,monospace;text-decoration:none;box-shadow:0 5px 24px #0005}.yd-version b{color:#61ff9a;font-weight:700}.yd-version:hover{border-color:#61ff9a;color:#fff}.yd-version .stage{opacity:.65;text-transform:uppercase}';
document.head.append(style);
const a=document.createElement('a');a.className='yd-version';a.href='/updates/';a.setAttribute('aria-label',project.name+' 버전 '+project.version+' 업데이트 기록');
const name=document.createElement('span');name.textContent=project.name;
const ver=document.createElement('b');ver.textContent='v'+project.version;
const stage=document.createElement('span');stage.className='stage';stage.textContent=project.stage||'stable';
a.append(name,ver,stage);document.body.append(a);
})();
