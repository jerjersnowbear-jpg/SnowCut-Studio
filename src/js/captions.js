// Turn word timings from speech recognition into caption titles and SRT files.
import { uid } from './util.js';

export function groupWords(words, { maxChars = 38, maxDur = 3.2, gap = 0.6 } = {}) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.text.trim()) out.push(cur);
    cur = null;
  };
  for (const w of words) {
    const word = w.text.trim();
    if (!word) continue;
    if (cur) {
      const tooLong = (cur.text + ' ' + word).length > maxChars;
      const pause = w.start - cur.end > gap;
      const longTime = w.end - cur.start > maxDur;
      const sentence = /[.!?]$/.test(cur.text) && cur.text.length > maxChars * 0.4;
      if (tooLong || pause || longTime || sentence) flush();
    }
    if (!cur) cur = { start: w.start, end: w.end, text: word };
    else {
      cur.text += ' ' + word;
      cur.end = w.end;
    }
  }
  flush();
  // Hold each caption a little longer, but never over the next one.
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1];
    out[i].end = Math.min(out[i].end + 0.25, next ? next.start - 0.02 : out[i].end + 0.25);
    if (out[i].end - out[i].start < 0.6) out[i].end = Math.min(out[i].start + 0.6, next ? next.start - 0.02 : out[i].start + 0.6);
  }
  return out;
}

export function captionsToTitles(caps, style = 'caption', color = '#ffffff') {
  return caps.map((c) => ({
    id: uid('t'),
    start: Math.max(0, c.start),
    dur: Math.max(0.3, c.end - c.start),
    text: style === 'shorts' ? c.text.toUpperCase().replace(/[.,]$/, '') : c.text,
    sub: '',
    style,
    color,
    size: 1,
    fade: 0.08,
    anim: 'none',
    caption: true,
  }));
}

const ts = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (v, n = 2) => String(v).padStart(n, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
};

export function toSrt(titles) {
  return titles
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((t, i) => `${i + 1}\n${ts(t.start)} --> ${ts(t.start + t.dur)}\n${(t.text || '').trim()}\n`)
    .join('\n');
}
