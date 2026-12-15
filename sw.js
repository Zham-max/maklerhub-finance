// Retire the previous local demo's offline cache. No financial data is cached.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith('mh-finance-shell-'))await caches.delete(key);
    await self.clients.claim();await self.registration.unregister();
  })());
});
