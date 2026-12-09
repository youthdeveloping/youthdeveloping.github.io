const CACHE_NAME = 'yd-global-nav-v7';
self.addEventListener('install', event => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil((async()=>{ const keys=await caches.keys(); await Promise.all(keys.filter(k=>k.startsWith('yd-global-nav-')&&k!==CACHE_NAME).map(k=>caches.delete(k))); await self.clients.claim(); })()); });
self.addEventListener('fetch', event => {
  const req=event.request, url=new URL(req.url);
  if(req.method!=='GET'||req.mode!=='navigate'||url.origin!==self.location.origin) return;
  // Inject the shared portal navigation on normal public pages, not inside full-screen apps or admin workspaces.
  const path=url.pathname;
  const excluded=['/admin/','/server-tools/','/editor/','/YouthOS/web/','/nolguro/','/medical/','/pjy/','/tj/','/quizcraft/','/mail/','/termux/','/tracker/','/shapes/'];
  const skipNavigation=excluded.some(prefix=>path.startsWith(prefix));
  const skipSpecial=(path.startsWith('/youthcraft/') && path!=='/youthcraft/' && path!=='/youthcraft/index.html') || /\\/(google|naver)[^/]*\\.html$/i.test(url.pathname);
  if(/\/(google|naver)[^/]*\.html$/i.test(url.pathname)) return;
  event.respondWith((async()=>{
    const res=await fetch(req);
    const type=res.headers.get('content-type')||'';
    if(!res.ok||!type.includes('text/html')) return res;
    const html=await res.text();
    const hasNav=/id=["']yd-floating-nav["']/i.test(html)||/data-yd-global-nav/i.test(html);
    const guard=/<script[^>]+account-access-guard\.js/i.test(html)?'':'<script src="/account-access-guard.js?v=1"></script>';
    const tag=skipNavigation||skipSpecial||hasNav?'':'<script src="/floating-nav.js?v=8" defer data-yd-global-nav></script>';
    const withGuard=guard?(/<\/head\s*>/i.test(html)?html.replace(/<\/head\s*>/i,guard+'</head>'):guard+html):html;
    const rewritten=/<\/body\s*>/i.test(withGuard)?withGuard.replace(/<\/body\s*>/i,tag+'</body>'):withGuard+tag;
    const headers=new Headers(res.headers);
    ['content-length','content-encoding','etag','content-range'].forEach(h=>headers.delete(h));
    return new Response(rewritten,{status:res.status,statusText:res.statusText,headers});
  })());
});