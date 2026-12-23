/** Perspective graph with depth-sorted targets and a visibility-aware frame loop. */
export function mountGraph(canvas,nodes,onSelect,{hero=false,edges=[],mode='3d',setControl}={}){
 const ctx=canvas.getContext('2d');
 if(!ctx)return ()=>{};
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const compact=matchMedia('(pointer: coarse)');
 const palette=['#9cc9ff','#7ee7ce','#ffce91','#aab7ff','#f0b6db','#93dcf5'];
 const sphere=nodes.map((node,index)=>{
  if(index===0)return {...node,index,x:0,y:0,z:0};
  const count=nodes.length-1;
  const angle=(index-1)*Math.PI*(3-Math.sqrt(5))+.7;
  if(mode!=='3d'){
   const theta=index*2*Math.PI/count;
   return {...node,index,x:Math.cos(theta),y:Math.sin(theta),z:0};
  }
  const y=1-2*(index-.5)/count;
  const radius=Math.sqrt(1-y*y);
  return {...node,index,x:radius*Math.cos(angle),y,z:radius*Math.sin(angle)};
 });
 const ids=new Set(nodes.map(node=>node.id));
 const connections=edges.filter(edge=>ids.has(edge.from)&&ids.has(edge.to));
 const rings=[.18,1.2,2.3].map(tilt=>Array.from({length:49},(_,index)=>{
  const angle=index/48*Math.PI*2;
  return {x:Math.cos(angle)*1.16,y:Math.sin(angle)*1.16*Math.sin(tilt),z:Math.sin(angle)*1.16*Math.cos(tilt)};
 }));
 let frame=0,angle=.82,pitch=-.12,previousTime=0,width=0,height=0,scale=1;
 let zoom=1,panX=0,panY=0,panning=false;
 let visible=false,dirty=true,points=[],pointer=null,hovered=null;

 function schedule(){
  if(!frame&&visible&&!document.hidden)frame=requestAnimationFrame(render);
 }
 function invalidate(){dirty=true;schedule()}
 function render(time){
  frame=0;
  if(!visible||document.hidden||!width||!height)return;
  const animate=mode==='3d'&&!motion.matches&&!pointer&&hovered===null;
  const interval=compact.matches?45:32;
  const elapsed=previousTime?Math.min(time-previousTime,80):0;
  if(dirty||(animate&&elapsed>=interval)){
   if(animate)angle+=elapsed*.00018;
   previousTime=time;dirty=false;draw();
  }
  if(animate)schedule();
 }
 function draw(){
  ctx.setTransform(scale,0,0,scale,0,0);
  ctx.clearRect(0,0,width,height);
  const centerX=width*.5+panX,centerY=height*.47+panY;
  const radius=Math.min(width*.32,height*.335)*zoom;
  const cos=Math.cos(angle),sin=Math.sin(angle),cp=Math.cos(pitch),sp=Math.sin(pitch);
  function project(point){
   if(mode!=='3d')return {...point,sx:centerX+point.x*radius,sy:centerY+point.y*radius,factor:1};
   const x=point.x*cos-point.z*sin;
   const depth=point.x*sin+point.z*cos;
   const y=point.y*cp-depth*sp,z=point.y*sp+depth*cp;
   const factor=3.9/(3.9-z);
   return {...point,z,sx:centerX+x*radius*factor,sy:centerY+y*radius*factor,factor};
  }
  for(const ring of mode==='3d'?rings:[]){
   ctx.beginPath();
   ring.forEach((point,index)=>{
    const {sx,sy}=project(point);
    if(index)ctx.lineTo(sx,sy);else ctx.moveTo(sx,sy);
   });
   ctx.strokeStyle='rgba(167,235,226,.22)';
   ctx.lineWidth=1;ctx.stroke();
  }
  const projected=sphere.map(project);
  const byId=new Map(projected.map(point=>[point.id,point]));
  for(const {from,to,id} of connections){
   const start=byId.get(from),end=byId.get(to);
   const active=start.index===hovered||end.index===hovered;
   ctx.beginPath();ctx.moveTo(start.sx,start.sy);ctx.lineTo(end.sx,end.sy);
   ctx.strokeStyle=active?'#d9fff4':id?'#8bdac8':'rgba(158,216,222,.43)';
   ctx.lineWidth=active?1.8:1;ctx.stroke();
   if(mode==='3d'&&!motion.matches&&id){
    const phase=(angle*.45%1+1)%1;
    ctx.fillStyle='#c7f9e9';ctx.beginPath();
    ctx.arc(start.sx+(end.sx-start.sx)*phase,start.sy+(end.sy-start.sy)*phase,2,0,Math.PI*2);ctx.fill();
   }
  }
  points=projected.map(point=>({
   ...point,r:(point.index===0?25:8.5)*point.factor,
   tint:point.index===0?'#8aedd7':point.color||palette[(point.index-1)%palette.length]
  })).sort((a,b)=>a.z-b.z);
  for(const point of points){
   const {index,sx,sy,r,tint}=point;
   if(mode!=='lite'&&(!compact.matches||index===0)){
    const halo=ctx.createRadialGradient(sx,sy,r*.4,sx,sy,r*2.25);
    halo.addColorStop(0,tint+'52');halo.addColorStop(1,tint+'00');
    ctx.fillStyle=halo;ctx.beginPath();ctx.arc(sx,sy,r*2.25,0,Math.PI*2);ctx.fill();
   }
   let fill=tint;
   if(mode!=='lite'){
   fill=ctx.createRadialGradient(sx-r*.35,sy-r*.4,0,sx,sy,r*1.2);
   fill.addColorStop(0,'#f4fffc');fill.addColorStop(.37,tint);fill.addColorStop(1,'#183b49');
   }
   ctx.beginPath();ctx.arc(sx,sy,r,0,Math.PI*2);
   ctx.fillStyle=fill;ctx.fill();
   ctx.strokeStyle=index===hovered?'#fff':tint;ctx.lineWidth=index===hovered?2:1;ctx.stroke();
   if(index===0&&mode!=='lite'){
    ctx.beginPath();ctx.arc(sx,sy,r+5,0,Math.PI*2);
    ctx.strokeStyle=tint+'68';ctx.lineWidth=1;ctx.stroke();
   }
  }
  drawLabels(points);
 }
 function drawLabels(projected){
  const occupied=projected.map(({sx,sy,r})=>[sx-r,sy-r,sx+r,sy+r]);
  const ordered=[...projected].sort((a,b)=>(b.index===hovered)-(a.index===hovered)||a.index-b.index);
  ctx.font='700 11px Manrope, system-ui, sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  for(const {sx,sy,r,label,index} of ordered){
   const name=index===0&&hero?'You':label.length>19?label.slice(0,17)+'…':label;
   const half=ctx.measureText(name).width/2+6;
   const options=[[sx,sy+r+14],[sx,sy-r-14],[sx+r+half+5,sy],[sx-r-half-5,sy]];
   for(const [x,y] of options){
    const bounds=[x-half,y-9,x+half,y+9];
    if(bounds[0]<4||bounds[1]<4||bounds[2]>width-4||bounds[3]>height-22)continue;
    if(occupied.some(([left,top,right,bottom])=>bounds[0]<right&&bounds[2]>left&&bounds[1]<bottom&&bounds[3]>top))continue;
    occupied.push(bounds);
    ctx.beginPath();ctx.roundRect(bounds[0],bounds[1],half*2,18,6);
    ctx.fillStyle=index===hovered?'#285459':'#102b36';ctx.fill();
    ctx.fillStyle='#e5fffa';ctx.fillText(name,x,y);break;
   }
  }
 }
 function hit(event){
  const rect=canvas.getBoundingClientRect();
  const x=event.clientX-rect.left,y=event.clientY-rect.top;
  return points.findLast(point=>Math.hypot(x-point.sx,y-point.sy)<=Math.max(point.r+3,compact.matches?16:12));
 }
 function down(event){
  if(pointer||event.button!==0)return;
  pointer={id:event.pointerId,x:event.clientX,y:event.clientY,distance:0};
  canvas.setPointerCapture?.(event.pointerId);
  invalidate();
 }
 function move(event){
  if(!pointer){
   if(event.pointerType!=='mouse')return;
   const index=hit(event)?.index??null;
   if(index!==hovered){hovered=index;invalidate()}
   return;
  }
  if(event.pointerId!==pointer.id)return;
  const dx=event.clientX-pointer.x,dy=event.clientY-pointer.y;
  if(mode!=='3d'||panning||event.shiftKey){panX+=dx;panY+=dy}
  else{angle+=dx*.012;pitch=Math.max(-1.3,Math.min(1.3,pitch+dy*.012))}
  pointer={id:pointer.id,x:event.clientX,y:event.clientY,distance:pointer.distance+Math.abs(dx)+Math.abs(dy)};
  invalidate();
 }
 function up(event){
  if(pointer?.id!==event.pointerId)return;
  const selected=pointer.distance<7?hit(event):null;
  cancel();if(selected)onSelect?.(selected);
 }
 function cancel(){pointer=null;hovered=null;previousTime=0;invalidate()}
 function leave(){if(!pointer)cancel()}
 function visibility(){
  if(frame){cancelAnimationFrame(frame);frame=0}
  previousTime=0;invalidate();
 }
 const resize=new ResizeObserver(()=>{
  const bounds=canvas.getBoundingClientRect();
  width=bounds.width;height=bounds.height;scale=Math.min(devicePixelRatio||1,compact.matches?1.5:2);
  canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
  invalidate();
 });
 const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;visibility()});
 resize.observe(canvas);intersection.observe(canvas);
 function adjustZoom(multiplier){zoom=Math.max(.45,Math.min(4,zoom*multiplier));invalidate()}
 function wheel(event){event.preventDefault();adjustZoom(event.deltaY<0?1.12:1/1.12)}
 setControl?.(action=>{
  if(action==='zoom-in')adjustZoom(1.25);
  if(action==='zoom-out')adjustZoom(.8);
  if(action==='pan')panning=!panning;
  if(action==='reset'){zoom=1;panX=0;panY=0;angle=.82;pitch=-.12;panning=false}
  invalidate();return panning;
 });
 if(!hero)canvas.addEventListener('wheel',wheel,{passive:false});
 const listeners={pointerdown:down,pointermove:move,pointerup:up,pointercancel:cancel,pointerleave:leave,lostpointercapture:cancel};
 for(const [type,listener] of Object.entries(listeners))canvas.addEventListener(type,listener);
 document.addEventListener('visibilitychange',visibility);
 motion.addEventListener('change',visibility);
 return ()=>{
  canvas.removeEventListener('wheel',wheel);
  cancelAnimationFrame(frame);resize.disconnect();intersection.disconnect();
  for(const [type,listener] of Object.entries(listeners))canvas.removeEventListener(type,listener);
  document.removeEventListener('visibilitychange',visibility);
  motion.removeEventListener('change',visibility);
 };
}
