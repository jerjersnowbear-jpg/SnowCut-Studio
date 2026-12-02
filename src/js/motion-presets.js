import {TRANSITIONS,makeTitle} from './store.js';
const anims=['fade','rise','slide','right','bounce','drift','type','none','bounce','slide'];
const names=['Cinematic','Editorial','Bold','Neon','Minimal','Luxury','News','Trailer','Retro','Electric'];
const colors=['#ffffff','#ffc147','#65dcff','#ff697c','#d1a8ff','#adf17c','#f3ead7','#9fd3ff','#ff6b4a','#e6c17a'];
export const motionPresets=()=>names.flatMap((name,k)=>colors.map((color,j)=>({id:'motion-'+k+'-'+j,name:name+' '+(j+1),style:'custom',anim:anims[k],color,size:.8+.12*(j%7),outline:k%4,shadow:6+k*3,offsetY:k===6?.27:0,rotation:k===8?(j-5)*2:0,letterSpacing:k*.015,lineHeight:1.1+j*.04,gradient:k===5||k===9,fade:.15+j*.07})));
export const transitionPresets=()=>TRANSITIONS.filter(x=>!['none','fade'].includes(x.id)).flatMap(t=>Array.from({length:10},(_,j)=>({id:t.id+'-'+j,name:t.name+' · '+(.2+j*.2).toFixed(1)+'s',type:t.id,dur:.2+j*.2})));
export function titleFromPreset(p,start){const {id,name,...props}=p;return {...makeTitle('custom',start),...props,text:name.toUpperCase(),sub:''};}
