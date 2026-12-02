'use strict';
const themes=['Orbit','Burst','Ribbon','Wave','Diamond','Heart','Star','Spark','Ring','Pulse'];
const colors=[[255,192,66],[87,205,255],[255,84,126],[163,111,255],[95,239,164],[255,126,54],[235,235,240],[55,154,255],[243,226,125],[210,82,225]];
function catalog(){return ['sticker','background'].flatMap(kind=>themes.flatMap((name,k)=>colors.map((rgb,j)=>({id:kind+'-'+k+'-'+j,name:name+' '+(j+1),kind,theme:k,rgb,duration:3}))));}
function frame(asset,t,w=320,h=180){
 const buf=Buffer.alloc(w*h*4),tau=2*Math.PI,phase=tau*t/asset.duration,angle=phase*(1+asset.theme%3),ca=Math.cos(angle),sa=Math.sin(angle);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=(x-w/2)/(h/2),v=(y-h/2)/(h/2),xx=u*ca-v*sa,yy=u*sa+v*ca,d=Math.hypot(xx,yy),theta=Math.atan2(yy,xx);
  const k=asset.theme,pulse=.65+.12*Math.sin(phase),r=asset.rgb;
  let shape;
  if(k===0)shape=Math.abs(d-pulse)<.08||Math.hypot(xx-.65,yy)<.13;
  else if(k===1)shape=d<(.48+.18*Math.cos(theta*8))*pulse;
  else if(k===2)shape=Math.abs(yy-.24*Math.sin(xx*6+phase))<.09&&Math.abs(xx)<.8;
  else if(k===3)shape=Math.abs(yy-.20*Math.sin(xx*9+phase))<.10&&Math.abs(xx)<.85;
  else if(k===4)shape=Math.abs(xx)+Math.abs(yy)<pulse;
  else if(k===5){const X=xx*1.8,Y=-yy*1.8;shape=Math.pow(X*X+Y*Y-1,3)-X*X*Y*Y*Y<0;}
  else if(k===6)shape=d<(.47+.18*Math.cos(theta*5))*1.15;
  else if(k===7)shape=d<.10||Math.abs(xx)<.04&&Math.abs(yy)<pulse||Math.abs(yy)<.04&&Math.abs(xx)<pulse;
  else if(k===8)shape=Math.abs(d-pulse)<.055||Math.abs(d-pulse*.55)<.04;
  else shape=d<pulse*.65&&d>pulse*.35;
  const q=(y*w+x)*4,glow=Math.max(0,1-d/2),wave=.5+.5*Math.sin(xx*(2+k%5)+yy*3+phase);
  if(asset.kind==='sticker'){buf[q]=r[0];buf[q+1]=r[1];buf[q+2]=r[2];buf[q+3]=shape?Math.round(210+45*wave):0;}
  else{const val=.06+.34*glow+.23*wave+(shape?.12:0);buf[q]=Math.min(255,Math.round(r[0]*val));buf[q+1]=Math.min(255,Math.round(r[1]*val));buf[q+2]=Math.min(255,Math.round(r[2]*val));buf[q+3]=255;}
 }return buf;
}
module.exports={catalog,frame};
