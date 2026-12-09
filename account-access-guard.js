(()=>{'use strict';
const API='https://web.youthdeveloper-github.workers.dev/api/chat';
const path=location.pathname;
const isAccount=path==='/account/'||path==='/account/index.html';
// Admin workspace has its own independent authentication; never redirect its login flow.
if(path==='/admin'||path.startsWith('/admin/'))return;
let token='';try{token=localStorage.getItem('yd_chat_token')||''}catch{}
if(!token)return;
document.documentElement.style.visibility='hidden';
const reveal=()=>{document.documentElement.style.visibility='';};
const hideNav=()=>{document.getElementById('yd-floating-nav')?.remove();document.getElementById('yd-floating-nav-style')?.remove();document.body.style.paddingBottom='0';};
fetch(API+'/me',{headers:{Authorization:'Bearer '+token},cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{
 const user=data?.user;if(!user?.suspended){reveal();return;}
 if(isAccount){window.__YD_ACCOUNT_SUSPENDED=true;hideNav();document.documentElement.classList.add('yd-account-restricted');return;}
 location.replace('/account/?restricted=1');
}).catch(()=>{reveal();});
})();