import {makeTitle} from './store.js';
export const KINETIC_STYLES=['Impact','Directional','Cinematic','Rap punch','Karaoke','Vertical stack','Neon','Monochrome','Gold','Ice','Crimson','Minimal','Editorial','Rhythm','Bounce','Alternating','Lower third','Wide','Poster','Electric'];
const palette=['#ffffff','#ffc147','#65dcff','#ff697c','#d1a8ff','#adf17c'];
export function makeKinetic(words,clip,style='Impact',offset=0){
 const n=Math.max(0,KINETIC_STYLES.indexOf(style));const start=Number(clip.start)||0,ip=Number(clip.in)||0,op=Number(clip.out);
 if(!Array.isArray(words)||!Number.isFinite(op)||op<=ip||!Number.isFinite(offset))return [];
 return words.slice(0,5000).sort((a,b)=>a.start-b.start).filter(w=>String(w.text||'').trim()&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>ip&&w.start<op).map((w,j)=>{
  const a=Math.max(ip,w.start),b=Math.min(op,w.end),raw=start+a-ip+offset,t=Math.max(0,raw),dur=Math.min(start+b-ip+offset,start+op-ip+offset)-t;
  return {...makeTitle('custom',t),kinetic:true,text:n===5?String(w.text).trim().split('').join('\n'):String(w.text).trim().toUpperCase(),sub:'',dur,anim:['bounce','slide','rise','right','none','drift'][n%6],fade:Math.min(.045,Math.max(0,dur/5)),size:Math.min(3.2,2.1+(n%5)*.22),color:palette[(n+j%3)%palette.length],outline:2+(n%4),shadow:10+n%5*5,offsetX:n%4===1?(j%2?-.12:.12):0,offsetY:n===16?.28:n%4===3?(j%2?-.14:.14):0,rotation:n===3?(j%2?8:-8):0};
 }).filter(x=>x.dur>=.04&&Number.isFinite(x.dur));
}
export function parseTimedWords(text){
 return String(text).split(/\r?\n/).filter(x=>x.trim()).map((line,i)=>{
  const m=/^\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(.+)$/.exec(line);
  if(!m||+m[2]<=+m[1])throw Error('Invalid timestamp on line '+(i+1)+'. Use start,end,word.');
  return {start:+m[1],end:+m[2],text:m[3]};
 });
}

export function scriptWords(text,start,end,group=1){
 if(![start,end].every(Number.isFinite)||start<0||end<=start||![1,2,3,4,5,6].includes(group))throw Error('Choose a valid time range and words per title.');
 const tokens=String(text).trim().split(/\s+/u).filter(Boolean);
 if(!tokens.length)throw Error('Paste lyrics or type your own words first.');
 if(tokens.length>5000)throw Error('Use at most 5,000 words at a time.');
 const chunks=[];for(let i=0;i<tokens.length;i+=group)chunks.push(tokens.slice(i,i+group).join(' '));
 const step=(end-start)/chunks.length;if(step<.08)throw Error('Increase the duration or use more words per title.');
 return chunks.map((text,i)=>({start:start+i*step,end:i===chunks.length-1?end:start+(i+1)*step,text}));
}
export function groupRecognizedWords(words,group=1){
 if(![1,2,3,4,5,6].includes(group))throw Error('Invalid word grouping.');
 const items=(Array.isArray(words)?words:[]).filter(w=>w&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>w.start&&String(w.text||'').trim()).sort((a,b)=>a.start-b.start);
 const out=[];let current=null,count=0;for(const w of items){
 if(!current||count>=group||w.start-current.end>.35){current={start:w.start,end:w.end,text:String(w.text).trim()};out.push(current);count=1;}else{current.end=Math.max(current.end,w.end);current.text+=' '+String(w.text).trim();count++;}}
 return out;
}
