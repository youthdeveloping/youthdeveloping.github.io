/* YouthDeveloper Release System - by ChatGPT Ai */
(()=>{'use strict';
const PROJECTS={portal:{name:'YouthDeveloper',version:'1.0.0'},youthcraft:{name:'YouthCraft',version:'1.0.0'},photocraft:{name:'PhotoCraft',version:'1.0.0'}};
const path=location.pathname.toLowerCase();
const key=path.includes('/youthcraft/photocraft')?'photocraft':path.startsWith('/youthcraft/')?'youthcraft':'portal';
const p=PROJECTS[key]||PROJECTS.portal;
const style=document.createElement('style');
style.textContent='.yd-version{position:fixed;right:14px;bottom:14px;z-index:9998;display:inline-flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid rgba(97,255,154,.25);border-radius:7px;background:rgba(7,12,16,.92);backdrop-filter:blur(12px);color:#aab8b1;font:10px/1.3 ui-monospace,Consolas,monospace;text-decoration:none;box-shadow:0 5px 24px #0005}.yd-version b{color:#61ff9a;font-weight:700}.yd-version:hover{border-color:#61ff9a;color:#fff}.yd-version .stage{opacity:.65;text-transform:uppercase}';
document.head.append(style);
const a=document.createElement('a');a.className='yd-version';a.href='/updates/';a.setAttribute('aria-label',p.name+' 버전 '+p.version+' 업데이트 기록');
a.innerHTML='<span>'+p.name+'</span><b>v'+p.version+'</b><span class="stage">stable</span>';
document.body.append(a);
})();
