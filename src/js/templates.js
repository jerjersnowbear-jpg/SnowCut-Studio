// Ready-made starting points: look, titles, transitions and clip slots.
import { newProject, makeSlot, makeTitleCard, makeTitle } from './store.js';

const card = (style, text, sub, extra = {}) => {
  const c = makeTitleCard(style);
  const { title, ...rest } = extra;
  Object.assign(c, rest);
  Object.assign(c.title, title || {}, { text, sub });
  return c;
};
const tr = (type, dur) => ({ type, dur });

export const TEMPLATES = [
  {
    id: 'recruit',
    name: 'Recruiting Hype',
    desc: 'Fast cuts, bold titles, blockbuster color and widescreen bars.',
    aspect: '16:9',
    build() {
      const p = newProject();
      p.name = 'Recruiting Video';
      p.look = { ...p.look, preset: 'blockbuster', intensity: 0.9, letterbox: '2.39', grain: 0.2, vignette: 0.3 };
      p.fadeIn = 0.5;
      p.fadeOut = 1.5;
      p.film = [
        card('modern', 'YOUR MISSION\nSTARTS HERE', '', { dur: 3, transition: tr('none', 1) }),
        makeSlot('Opening action shot', 2.5, { transition: tr('black', 0.6) }),
        makeSlot('Team at work', 2.5, { transition: tr('none', 0.5) }),
        makeSlot('Close-up', 2, { transition: tr('fade', 0.4) }),
        makeSlot('Big moment', 2.5, { transition: tr('white', 0.4) }),
        card('modern', 'ANSWER THE CALL', '', { dur: 2.5, transition: tr('black', 0.5) }),
        makeSlot('Training', 2, { transition: tr('slide', 0.4) }),
        makeSlot('Mission', 2, { transition: tr('none', 0.5) }),
        makeSlot('Pride', 2.5, { transition: tr('fade', 0.5) }),
        card('epic', 'JOIN THE TEAM', 'LEARN MORE AT YOURWEBSITE.COM', { dur: 4, transition: tr('black', 1) }),
      ];
      p.titles = [{ ...makeTitle('lower', 3.5), text: 'Name Here', sub: 'TITLE OR ROLE', dur: 3 }];
      return p;
    },
  },
  {
    id: 'birthday',
    name: 'Birthday Tribute',
    desc: 'Warm golden look, photo slots with slow zooms and gentle crossfades.',
    aspect: '16:9',
    build() {
      const p = newProject();
      p.name = 'Birthday Tribute';
      p.look = { ...p.look, preset: 'golden', intensity: 0.8, letterbox: 'none', grain: 0.1, vignette: 0.25 };
      p.fadeIn = 1.5;
      p.fadeOut = 2;
      const photos = [];
      for (let i = 0; i < 8; i++) {
        photos.push(makeSlot(`Photo ${i + 1}`, 4.5, { transition: tr('fade', 1), motion: { type: i % 2 ? 'out' : 'in', amount: 0.14 } }));
      }
      p.film = [card('elegant', 'Happy Birthday', 'NAME HERE', { dur: 4, title: { color: '#f3ead7' } }), ...photos, card('elegant', "Here's to many more", 'WITH LOVE', { dur: 4, transition: tr('fade', 1.2) })];
      return p;
    },
  },
  {
    id: 'ceremony',
    name: 'Ceremony or Honor',
    desc: 'Dignified vintage tone, chapter titles and slow dips to black.',
    aspect: '16:9',
    build() {
      const p = newProject();
      p.name = 'Ceremony';
      p.look = { ...p.look, preset: 'vintage', intensity: 0.6, letterbox: '1.85', grain: 0.25, vignette: 0.35 };
      p.fadeIn = 2;
      p.fadeOut = 3;
      const slots = [];
      for (let i = 0; i < 6; i++) slots.push(makeSlot(`Moment ${i + 1}`, 5, { transition: tr('black', 1.2), motion: { type: ['in', 'left', 'out', 'right', 'in', 'out'][i], amount: 0.1 } }));
      p.film = [card('chapter', 'In Honor Of', 'A TRIBUTE', { dur: 5 }), ...slots, card('chapter', 'Thank You', 'FOR YOUR SERVICE', { dur: 5, transition: tr('black', 1.5) })];
      p.titles = [{ ...makeTitle('credits', 0), start: 35, dur: 10 }];
      return p;
    },
  },
  {
    id: 'shorts',
    name: 'Shorts Story',
    desc: 'Vertical 9:16 with a hook caption, quick cuts and a follow card.',
    aspect: '9:16',
    build() {
      const p = newProject();
      p.name = 'Short';
      p.aspect = '9:16';
      p.fps = 30;
      p.look = { ...p.look, preset: 'blockbuster', intensity: 0.6, letterbox: 'none', grain: 0.08, vignette: 0.15 };
      p.fadeIn = 0;
      p.fadeOut = 0.5;
      const slots = [];
      for (let i = 0; i < 6; i++) slots.push(makeSlot(`Shot ${i + 1}`, 2.5, { transition: tr(i % 3 === 2 ? 'white' : 'none', 0.3), motion: { type: 'in', amount: 0.1 } }));
      p.film = [...slots, card('modern', 'FOLLOW\nFOR MORE', '', { dur: 2.5, transition: tr('fade', 0.4), title: { bg: '#14202b' } })];
      p.titles = [{ ...makeTitle('shorts', 0), text: 'WAIT FOR IT...', dur: 2.5 }];
      return p;
    },
  },
];
