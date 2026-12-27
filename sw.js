// Abre sem internet e mostra os avisos
const C='painel-v1',A=['./','index.html','config.js','manifest.webmanifest','icone-192.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(A)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&x.startsWith('painel-')).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
e.respondWith(fetch(e.request).then(r=>{if(r.ok){const x=r.clone();caches.open(C).then(c=>c.put(e.request,x))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||(e.request.mode==='navigate'?caches.match('index.html'):Response.error()))))});
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch{}e.waitUntil(self.registration.showNotification(d.t||'Meu Painel',{body:d.b||'',tag:d.g,icon:'icone-192.png',badge:'icone-192.png',data:/^#[a-z]+$/.test(d.u)?d.u:'#today'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const h=e.notification.data;e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async L=>{const u=new URL('./'+h,self.registration.scope).href;for(const w of L){try{await w.navigate(u);return w.focus()}catch{}}return clients.openWindow(u)}))});
