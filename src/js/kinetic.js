import {makeTitle} from './store.js';
export const KINETIC_STYLES=['Impact','Directional','Cinematic','Rap punch','Karaoke','Vertical stack','Neon','Monochrome','Gold','Ice','Crimson','Minimal','Editorial','Rhythm','Bounce','Alternating','Lower third','Wide','Poster','Electric'];
const palette=['#ffffff','#ffc147','#65dcff','#ff697c','#d1a8ff','#adf17c'];
export function makeKinetic(words,clip,style='Impact',offset=0){
 const n=Math.max(0,KINETIC_STYLES.indexOf(style));const start=Number(clip.start)||0,ip=Number(clip.in)||0,op=Number(clip.out);
 return words.slice(0,5000).filter(w=>String(w.text||'').trim()&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>ip&&w.start<op).map((w,j)=>{
  const a=Math.max(ip,w.start),b=Math.min(op,w.end),t=Math.max(0,start+a-ip+offset),dur=Math.min(b-a,Math.max(0,start+op-ip+offset-t));
  return {...makeTitle('custom',t),kinetic:true,text:n===5?String(w.text).trim().split('').join('\n'):String(w.text).trim().toUpperCase(),sub:'',dur:Math.max(.04,dur),anim:['bounce','slide','rise','right','none','drift'][n%6],fade:Math.min(.08,dur/4),size:Math.min(1.8,.95+(n%5)*.17),color:palette[(n+j%3)%palette.length],outline:2+(n%4),shadow:10+n%5*5,offsetX:n%4===1?(j%2?-.12:.12):0,offsetY:n===16?.28:n%4===3?(j%2?-.14:.14):0,rotation:n===3?(j%2?8:-8):0};
 }).filter(x=>x.dur>=.04);
}
export function parseTimedWords(text){
 return String(text).split(/\r?\n/).filter(x=>x.trim()).map((line,i)=>{
  const m=/^\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(.+)$/.exec(line);
  if(!m||+m[2]<=+m[1])throw Error('Invalid timestamp on line '+(i+1)+'. Use start,end,word.');
  return {start:+m[1],end:+m[2],text:m[3]};
 });
}
