/* AutoTO Service Worker */
const CACHE_NAME='autoto-v8';
const PRECACHE_FILES=['./','index.html','cars.js','db.js','manifest.webmanifest','icon-192.png','icon-512.png','images/car-cover.png'];

self.addEventListener('install',event=>{event.waitUntil((async()=>{const c=await caches.open(CACHE_NAME);await Promise.all(PRECACHE_FILES.map(f=>c.add(f).catch(()=>null)));await self.skipWaiting()})())});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{const n=await caches.keys();await Promise.all(n.filter(x=>x.startsWith('autoto-')&&x!==CACHE_NAME).map(x=>caches.delete(x)));await self.clients.claim()})())});

self.addEventListener('fetch',event=>{
 const r=event.request;
 if(r.method!=='GET')return;
 const u=new URL(r.url);
 if(u.origin!==self.location.origin)return;
 event.respondWith((async()=>{
   try{
     const response=await fetch(r,{cache:'no-store'});
     if(response&&response.ok&&response.type==='basic'){
       const cache=await caches.open(CACHE_NAME);
       await cache.put(r,response.clone());
     }
     return response;
   }catch(error){
     return await caches.match(r)||new Response('',{status:503,statusText:'Offline'});
   }
 })());
});

function openReminderDatabase(){return new Promise((resolve,reject)=>{const r=indexedDB.open('autoto',1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('s'))r.result.createObjectStore('s')};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('blocked'))})}
async function readReminderEvents(){const d=await openReminderDatabase();try{return await new Promise((resolve,reject)=>{const r=d.transaction('s','readonly').objectStore('s').get('ev');r.onsuccess=()=>resolve(Array.isArray(r.result)?r.result:[]);r.onerror=()=>reject(r.error)})}finally{d.close()}}
async function saveReminderEvents(v){const d=await openReminderDatabase();try{await new Promise((resolve,reject)=>{const t=d.transaction('s','readwrite');t.objectStore('s').put(v,'ev');t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}finally{d.close()}}

self.addEventListener('push',event=>{event.waitUntil((async()=>{let a=[];try{a=await readReminderEvents()}catch(e){}const due=a.filter(x=>x&&Number.isFinite(Number(x.at))&&Number(x.at)<=Date.now()&&!x.done);if(!due.length){await self.registration.showNotification('\u0410\u0432\u0442\u043e\u0422\u041e',{body:'\u0417\u0430\u0433\u043b\u044f\u043d\u0438\u0442\u0435 \u0432 \u043f\u0440\u0438\u043b\u043e\u0436\u0435\u043d\u0438\u0435: \u043f\u043e\u0440\u0430 \u043f\u0440\u043e\u0432\u0435\u0440\u0438\u0442\u044c \u043e\u0431\u0441\u043b\u0443\u0436\u0438\u0432\u0430\u043d\u0438\u0435.',icon:'icon-192.png',tag:'autoto'});return}for(let i=0;i<Math.min(due.length,5);i++){const x=due[i];await self.registration.showNotification(String(x.title||'\u041d\u0430\u043f\u043e\u043c\u0438\u043d\u0430\u043d\u0438\u0435 \u0410\u0432\u0442\u043e\u0422\u041e'),{body:String(x.body||'\u041f\u0440\u043e\u0432\u0435\u0440\u044c\u0442\u0435 \u0441\u0440\u043e\u043a\u0438 \u043e\u0431\u0441\u043b\u0443\u0436\u0438\u0432\u0430\u043d\u0438\u044f.'),icon:'icon-192.png',tag:String(x.id||'autoto-'+i)})}const s=new Set(due);try{await saveReminderEvents(a.map(x=>s.has(x)?{...x,done:1}:x))}catch(e){}})())});
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{const u=new URL('./',self.registration.scope).href;const a=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const c of a){if(c.url.startsWith(self.registration.scope)){await c.focus();return}}await self.clients.openWindow(u)})())});
