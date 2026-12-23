/* The worker displays generic alerts and navigates to the existing reminder review. */
const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);

self.addEventListener('push',event=>{
 let id;
 try{id=event.data?.json().id}catch{}
 if(!validId(id))return;
 event.waitUntil(self.registration.showNotification('LifeOS reminder',{
  body:'Open LifeOS to review the reminder.',tag:'lifegraph-'+id,data:{id},
  actions:[{action:'open',title:'Open reminder'}]
 }));
});

self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const id=event.notification.data?.id;
 if(!validId(id))return;
 const url=new URL('/',self.location.origin);
 url.searchParams.set('notification',id);
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const workspace=windows.find(client=>new URL(client.url).origin===self.location.origin);
  if(workspace){
   if(workspace.focus){await workspace.focus();workspace.postMessage({type:'lifegraph-notification',id});return}
  }
  await self.clients.openWindow(url.href);
 })());
});
