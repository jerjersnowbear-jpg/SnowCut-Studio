export const THEMES=['graphite','oled','light'];
export const MODES=[
{id:'edit',name:'Edit',tab:'selected',left:290,right:350,timeline:.43},
{id:'motion',name:'Motion',tab:'selected',left:245,right:400,timeline:.40},
{id:'type',name:'Typography',tab:'titles',left:260,right:400,timeline:.38},
{id:'color',name:'Color',tab:'look',left:225,right:390,timeline:.31},
{id:'audio',name:'Audio',tab:'audio',left:235,right:405,timeline:.48},
{id:'capture',name:'Capture',tab:'selected',left:270,right:345,timeline:.31},
{id:'ai',name:'AI Lab',tab:'smart',left:250,right:400,timeline:.38},
{id:'deliver',name:'Deliver',tab:'selected',left:230,right:320,timeline:.30}
];
export const DEFAULT_KEYS={commands:'Ctrl+Shift+P',split:'S',marker:'M',play:'Space',fit:'Alt+F',import:'Ctrl+I',export:'Ctrl+E'};
export function normalizeKey(e){
 const raw=e.key===' '?'Space':e.key.length===1?e.key.toUpperCase():e.key;
 if(['Control','Alt','Shift','Meta'].includes(raw))return '';
 return [e.ctrlKey||e.metaKey?'Ctrl':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',raw].filter(Boolean).join('+');
}
export function validShortcut(s){return /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space)$/.test(s);}
export function layoutBounds(width,left,right){
 const max=Math.max(185,Math.floor((width-340)/2));let L=Math.max(185,Math.min(max,Number(left)||290)),R=Math.max(185,Math.min(max,Number(right)||350));
 const room=Math.max(370,width-340);if(L+R>room){const scale=room/(L+R);L=Math.max(185,Math.floor(L*scale));R=Math.max(185,Math.floor(R*scale));}
 return {left:Math.round(L),right:Math.round(R)};
}
export function matchesCommand(command,q){return q.toLowerCase().trim().split(/\s+/).every(term=>(command.name+' '+command.group).toLowerCase().includes(term));}
