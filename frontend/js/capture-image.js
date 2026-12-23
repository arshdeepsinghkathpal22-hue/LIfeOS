export const MAX_PAGES=10;
export const defaults=()=>({angle:0,brightness:100,contrast:100,mode:'color',quad:[0,0,100,0,100,100,0,100]});

export function movePage(pages,index,delta){
 const target=index+delta;
 if(index<0||index>=pages.length||target<0||target>=pages.length)return index;
 [pages[index],pages[target]]=[pages[target],pages[index]];
 return target;
}

export function validQuad(q){
 if(q.length!==8||q.some(n=>!Number.isFinite(n)||n<0||n>100))return false;
 return q.filter((_,i)=>i%2===0).every((_,i)=>{
  const a=i*2,b=(a+2)%8,c=(a+4)%8;
  return (q[b]-q[a])*(q[c+1]-q[b+1])-(q[b+1]-q[a+1])*(q[c]-q[b])>10;
 });
}

export async function imageCanvas(file,edit=defaults(),limit=1800){
 const bitmap=await createImageBitmap(file);
 try{
  if(bitmap.width*bitmap.height>30_000_000)throw Error('Images must be at most 30 megapixels.');
  const factor=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  const w=Math.max(1,Math.round(bitmap.width*factor)),h=Math.max(1,Math.round(bitmap.height*factor));
  const sideways=edit.angle%180!==0;
  canvas.width=sideways?h:w;canvas.height=sideways?w:h;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(edit.angle*Math.PI/180);
  ctx.drawImage(bitmap,-w/2,-h/2,w,h);
  return canvas;
 }finally{bitmap.close()}
}

export async function correctedImage(file,edit,limit=1800){
 if(!validQuad(edit.quad))throw Error('Arrange the four corners clockwise around the page.');
 const source=await imageCanvas(file,edit,limit);
 const w=source.width,h=source.height;
 const [x0,y0,x1,y1,x2,y2,x3,y3]=edit.quad.map((v,i)=>v/100*(i%2?h-1:w-1));
 const width=Math.max(1,Math.round(Math.max(Math.hypot(x1-x0,y1-y0),Math.hypot(x2-x3,y2-y3)))+1);
 const height=Math.max(1,Math.round(Math.max(Math.hypot(x3-x0,y3-y0),Math.hypot(x2-x1,y2-y1)))+1);
 const dx1=x1-x2,dx2=x3-x2,dy1=y1-y2,dy2=y3-y2;
 const dx3=x0-x1+x2-x3,dy3=y0-y1+y2-y3;
 const det=dx1*dy2-dx2*dy1;
 const g=det?(dx3*dy2-dx2*dy3)/det:0,k=det?(dx1*dy3-dx3*dy1)/det:0;
 const a=x1-x0+g*x1,b=x3-x0+k*x3,c=y1-y0+g*y1,d=y3-y0+k*y3;
 const pixels=source.getContext('2d').getImageData(0,0,w,h).data;
 const output=document.createElement('canvas');output.width=width;output.height=height;
 const ctx=output.getContext('2d'),image=ctx.createImageData(width,height);
 for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i+=4){
  const u=x/Math.max(1,width-1),v=y/Math.max(1,height-1),z=g*u+k*v+1;
  const sx=Math.max(0,Math.min(w-1,Math.round((a*u+b*v+x0)/z)));
  const sy=Math.max(0,Math.min(h-1,Math.round((c*u+d*v+y0)/z)));
  const index=(sy*w+sx)*4;
  const gray=.2126*pixels[index]+.7152*pixels[index+1]+.0722*pixels[index+2];
  for(let channel=0;channel<3;channel++){
   const value=edit.mode==='color'?pixels[index+channel]:gray;
   const adjusted=(value*edit.brightness/100-128)*edit.contrast/100+128;
   image.data[i+channel]=edit.mode==='document'?(adjusted>185?255:adjusted*.72):adjusted;
  }
  image.data[i+3]=255;
 }
 ctx.putImageData(image,0,0);
 return output;
}

export function canvasFile(canvas,name){
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if(blob)resolve(new File([blob],name,{type:'image/jpeg'}));else reject(Error('Image could not be encoded.'));
 },'image/jpeg',.9));
}

// Conservative detector for light pages against a darker surface.
export async function detectPage(file,edit){
 const canvas=await imageCanvas(file,edit,220);
 const {width:w,height:h}=canvas;
 const pixels=canvas.getContext('2d').getImageData(0,0,w,h).data;
 const extrema=[Infinity,-Infinity,-Infinity,Infinity],points=[];
 let count=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4;
  if(Math.min(pixels[i],pixels[i+1],pixels[i+2])<178)continue;
  count++;
  const scores=[x+y,x-y,x+y,x-y];
  for(let corner=0;corner<4;corner++){
   if(corner===0||corner===3?scores[corner]<extrema[corner]:scores[corner]>extrema[corner]){
    extrema[corner]=scores[corner];points[corner]=[100*x/Math.max(1,w-1),100*y/Math.max(1,h-1)];
   }
  }
 }
 const quad=points.flat().map(Math.round);
 return count>w*h*.14&&count<w*h*.94&&validQuad(quad)?quad:null;
}

export async function browserQR(image){
 if(!('BarcodeDetector'in window))return '';
 try{
  const bitmap=await createImageBitmap(image);
  try{return (await new BarcodeDetector({formats:['qr_code']}).detect(bitmap))[0]?.rawValue||''}
  finally{bitmap.close()}
 }catch{return ''}
}

