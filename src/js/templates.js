// Ready-made starting points: look, titles, transitions and clip slots.
import { newProject, makeSlot, makeTitleCard, makeTitle, makeMarker, filmTiming, projectDuration } from './store.js';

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

// Original template collection: distinct shot plans, title cards, timed overlays and edit markers.
// No media is bundled or downloaded; replace the labeled slots with your own footage.
const PACK = [
  {
    "id": "pack-epic-reveal",
    "name": "Epic Reveal",
    "category": "Cinematic & trailers",
    "opening": "THE REVEAL",
    "closing": "THE WAIT IS OVER",
    "shots": [
      "Atmospheric wide shot",
      "Detail reveal",
      "Slow approach",
      "Hero reveal",
      "Reaction",
      "Final wide"
    ],
    "durations": [
      4,
      2,
      3,
      2,
      2,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "fade",
      "none",
      "white",
      "none",
      "black"
    ],
    "anim": "rise",
    "look": "blockbuster",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-action-trailer",
    "name": "Action Movie Trailer",
    "category": "Cinematic & trailers",
    "opening": "NO TURNING BACK",
    "closing": "THE NEXT CHAPTER",
    "shots": [
      "Establishing shot",
      "Rapid movement",
      "Close-up",
      "Impact",
      "Team action",
      "Climax",
      "Hero shot"
    ],
    "durations": [
      3,
      1.5,
      1,
      1,
      1.5,
      2,
      3
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "whip",
      "none",
      "zoom",
      "glitch",
      "white",
      "black"
    ],
    "anim": "bounce",
    "look": "blockbuster",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-suspense",
    "name": "Suspense Teaser",
    "category": "Cinematic & trailers",
    "opening": "SOMETHING IS COMING",
    "closing": "COMING SOON",
    "shots": [
      "Quiet location",
      "Shadow",
      "Unusual detail",
      "Reaction",
      "Slow reveal"
    ],
    "durations": [
      4,
      3,
      2,
      2,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "black",
      "fade",
      "none",
      "black"
    ],
    "anim": "type",
    "look": "moonlight",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-documentary-trailer",
    "name": "Documentary Trailer",
    "category": "Cinematic & trailers",
    "opening": "THE UNTOLD STORY",
    "closing": "DISCOVER THE STORY",
    "shots": [
      "Location",
      "Archive image",
      "Interview",
      "Context",
      "Turning point",
      "Resolution"
    ],
    "durations": [
      5,
      4,
      6,
      4,
      5,
      5
    ],
    "bars": "1.85",
    "transitions": [
      "fade",
      "fade",
      "black",
      "fade",
      "none",
      "fade"
    ],
    "anim": "drift",
    "look": "vintage",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-sci-fi",
    "name": "Science Fiction Teaser",
    "category": "Cinematic & trailers",
    "opening": "BEYOND THE KNOWN",
    "closing": "A NEW WORLD AWAITS",
    "shots": [
      "Technology",
      "Wide environment",
      "Signal",
      "Discovery",
      "Reveal",
      "Final image"
    ],
    "durations": [
      3,
      2,
      2,
      3,
      2,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "glitch",
      "none",
      "glitch",
      "white",
      "fade",
      "black"
    ],
    "anim": "right",
    "look": "arctic",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-film-festival",
    "name": "Indie Film Festival",
    "category": "Cinematic & trailers",
    "opening": "A FILM BY",
    "closing": "OFFICIAL SELECTION",
    "shots": [
      "Quiet opening",
      "Character",
      "Place",
      "Relationship",
      "Turning point",
      "Closing image"
    ],
    "durations": [
      5,
      4,
      4,
      5,
      4,
      5
    ],
    "bars": "1.85",
    "transitions": [
      "fade",
      "none",
      "fade",
      "black",
      "none",
      "fade"
    ],
    "anim": "rise",
    "look": "dream",
    "colors": [
      "#101820",
      "#de9151"
    ],
    "style": "epic",
    "aspect": "16:9"
  },
  {
    "id": "pack-ordnance",
    "name": "Ordnance Corps Hype",
    "category": "Military & service",
    "opening": "KEEP THE ARMY MOVING",
    "closing": "ORDNANCE CORPS",
    "shots": [
      "Formation",
      "Equipment detail",
      "Maintenance in action",
      "Electronics bench",
      "Recovery operation",
      "Teamwork",
      "Mission ready"
    ],
    "durations": [
      3,
      1.5,
      2,
      2,
      2,
      2,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "whip",
      "none",
      "zoom",
      "none",
      "white",
      "black"
    ],
    "anim": "bounce",
    "look": "battle",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-mission-ready",
    "name": "Mission Ready",
    "category": "Military & service",
    "opening": "READY FOR THE MISSION",
    "closing": "TRAIN. SUSTAIN. DELIVER.",
    "shots": [
      "Preparation",
      "Inspection",
      "Training",
      "Coordination",
      "Execution",
      "Mission complete"
    ],
    "durations": [
      4,
      2,
      3,
      2,
      3,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "none",
      "whip",
      "none",
      "white",
      "black"
    ],
    "anim": "rise",
    "look": "battle",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-soldier-spotlight",
    "name": "Soldier Spotlight",
    "category": "Military & service",
    "opening": "MEET THE SOLDIER",
    "closing": "PEOPLE MAKE THE MISSION",
    "shots": [
      "Portrait",
      "Name and role",
      "Daily work",
      "Skill demonstration",
      "Interview",
      "Team"
    ],
    "durations": [
      4,
      4,
      4,
      5,
      5,
      4
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "fade",
      "none",
      "fade",
      "black"
    ],
    "anim": "slide",
    "look": "none",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "4:5"
  },
  {
    "id": "pack-promotion",
    "name": "Promotion Ceremony",
    "category": "Military & service",
    "opening": "A NEW CHAPTER",
    "closing": "CONGRATULATIONS",
    "shots": [
      "Arrival",
      "Official remarks",
      "Promotion moment",
      "Family",
      "New rank",
      "Congratulations"
    ],
    "durations": [
      5,
      6,
      6,
      4,
      4,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "fade",
      "fade",
      "black",
      "fade"
    ],
    "anim": "rise",
    "look": "golden",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-retirement",
    "name": "Retirement Tribute",
    "category": "Military & service",
    "opening": "A LEGACY OF SERVICE",
    "closing": "THANK YOU FOR YOUR SERVICE",
    "shots": [
      "Early career",
      "Milestones",
      "Team memories",
      "Leadership",
      "Family",
      "Final salute"
    ],
    "durations": [
      6,
      5,
      6,
      5,
      5,
      6
    ],
    "bars": "1.85",
    "transitions": [
      "fade",
      "black",
      "fade",
      "fade",
      "black",
      "fade"
    ],
    "anim": "drift",
    "look": "vintage",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-maintenance",
    "name": "Maintenance Excellence",
    "category": "Military & service",
    "opening": "READINESS STARTS HERE",
    "closing": "TECHNICAL EXCELLENCE",
    "shots": [
      "Equipment inspection",
      "Diagnostics",
      "Repair",
      "Quality checks",
      "Test results",
      "Return to service"
    ],
    "durations": [
      4,
      3,
      4,
      3,
      3,
      4
    ],
    "bars": "none",
    "transitions": [
      "none",
      "fade",
      "none",
      "zoom",
      "none",
      "black"
    ],
    "anim": "right",
    "look": "battle",
    "colors": [
      "#18231b",
      "#bc9c55"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-viral-hook",
    "name": "Viral Hook Reel",
    "category": "Social & vertical",
    "opening": "STOP SCROLLING",
    "closing": "FOLLOW FOR MORE",
    "shots": [
      "Hook",
      "Evidence",
      "Surprise",
      "Payoff",
      "Reaction"
    ],
    "durations": [
      2,
      3,
      2,
      3,
      2
    ],
    "bars": "none",
    "transitions": [
      "none",
      "zoom",
      "none",
      "white",
      "none"
    ],
    "anim": "bounce",
    "look": "blockbuster",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-before-after",
    "name": "Before & After",
    "category": "Social & vertical",
    "opening": "BEFORE",
    "closing": "THE AFTER",
    "shots": [
      "Before wide",
      "Before detail",
      "Process",
      "Reveal",
      "After detail"
    ],
    "durations": [
      3,
      2,
      4,
      3,
      3
    ],
    "bars": "none",
    "transitions": [
      "none",
      "fade",
      "white",
      "slide",
      "none"
    ],
    "anim": "right",
    "look": "blockbuster",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-day-in-life",
    "name": "Day in the Life",
    "category": "Social & vertical",
    "opening": "A DAY IN MY LIFE",
    "closing": "SEE YOU TOMORROW",
    "shots": [
      "Morning",
      "Commute",
      "First task",
      "Lunch",
      "Afternoon",
      "Evening"
    ],
    "durations": [
      3,
      2,
      3,
      3,
      3,
      3
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "none",
      "none",
      "fade",
      "fade"
    ],
    "anim": "slide",
    "look": "golden",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-quick-tips",
    "name": "Three Quick Tips",
    "category": "Social & vertical",
    "opening": "3 QUICK TIPS",
    "closing": "SAVE THIS FOR LATER",
    "shots": [
      "Tip 1",
      "Example 1",
      "Tip 2",
      "Example 2",
      "Tip 3",
      "Example 3"
    ],
    "durations": [
      3,
      2,
      3,
      2,
      3,
      2
    ],
    "bars": "none",
    "transitions": [
      "none",
      "slide",
      "none",
      "slide",
      "none",
      "white"
    ],
    "anim": "right",
    "look": "none",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-product-unbox",
    "name": "Unboxing Reel",
    "category": "Social & vertical",
    "opening": "WHAT'S INSIDE?",
    "closing": "WORTH IT?",
    "shots": [
      "Package",
      "Unwrap",
      "First look",
      "Close-up",
      "Demo",
      "Verdict"
    ],
    "durations": [
      2,
      3,
      2,
      2,
      4,
      3
    ],
    "bars": "none",
    "transitions": [
      "none",
      "none",
      "zoom",
      "none",
      "fade",
      "none"
    ],
    "anim": "bounce",
    "look": "blockbuster",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-history-short",
    "name": "History Glitched Story",
    "category": "Social & vertical",
    "opening": "THIS ACTUALLY HAPPENED",
    "closing": "FOLLOW FOR MORE HISTORY",
    "shots": [
      "Hook image",
      "Historical context",
      "First event",
      "Unexpected twist",
      "Evidence",
      "Aftermath"
    ],
    "durations": [
      4,
      6,
      6,
      6,
      5,
      5
    ],
    "bars": "none",
    "transitions": [
      "none",
      "fade",
      "none",
      "glitch",
      "fade",
      "black"
    ],
    "anim": "type",
    "look": "vintage",
    "colors": [
      "#35165c",
      "#f46a88"
    ],
    "style": "shorts",
    "aspect": "9:16"
  },
  {
    "id": "pack-brand-launch",
    "name": "Brand Launch",
    "category": "Business & advertising",
    "opening": "INTRODUCING",
    "closing": "MEET YOUR NEXT FAVORITE",
    "shots": [
      "Logo reveal",
      "Problem",
      "Solution",
      "Feature",
      "Benefit",
      "Call to action"
    ],
    "durations": [
      3,
      4,
      4,
      3,
      3,
      4
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "slide",
      "none",
      "fade",
      "black"
    ],
    "anim": "right",
    "look": "none",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "1:1"
  },
  {
    "id": "pack-product-commercial",
    "name": "Product Commercial",
    "category": "Business & advertising",
    "opening": "MADE FOR YOU",
    "closing": "SHOP NOW",
    "shots": [
      "Hero product",
      "Texture",
      "Feature",
      "Lifestyle",
      "Demonstration",
      "Product end shot"
    ],
    "durations": [
      3,
      2,
      3,
      3,
      4,
      3
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "zoom",
      "none",
      "slide",
      "none",
      "fade"
    ],
    "anim": "rise",
    "look": "none",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-real-estate",
    "name": "Real Estate Showcase",
    "category": "Business & advertising",
    "opening": "WELCOME HOME",
    "closing": "SCHEDULE A TOUR",
    "shots": [
      "Exterior",
      "Entrance",
      "Living room",
      "Kitchen",
      "Primary bedroom",
      "Outdoor space"
    ],
    "durations": [
      5,
      4,
      5,
      5,
      5,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "fade",
      "slide",
      "fade",
      "fade",
      "fade"
    ],
    "anim": "drift",
    "look": "golden",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-corporate-profile",
    "name": "Corporate Profile",
    "category": "Business & advertising",
    "opening": "WHO WE ARE",
    "closing": "LET'S WORK TOGETHER",
    "shots": [
      "Office",
      "Team",
      "Leadership",
      "Services",
      "Customer story",
      "Contact"
    ],
    "durations": [
      5,
      4,
      6,
      4,
      5,
      4
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "fade",
      "slide",
      "none",
      "fade"
    ],
    "anim": "slide",
    "look": "none",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-restaurant-promo",
    "name": "Restaurant Promo",
    "category": "Business & advertising",
    "opening": "FRESH. BOLD. DELICIOUS.",
    "closing": "COME TASTE IT",
    "shots": [
      "Exterior",
      "Ingredient detail",
      "Preparation",
      "Plating",
      "Dining",
      "Signature dish"
    ],
    "durations": [
      3,
      2,
      3,
      2,
      3,
      3
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "zoom",
      "white",
      "fade",
      "none"
    ],
    "anim": "bounce",
    "look": "golden",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-event-promo",
    "name": "Event Promo",
    "category": "Business & advertising",
    "opening": "YOU'RE INVITED",
    "closing": "REGISTER TODAY",
    "shots": [
      "Venue",
      "Past highlights",
      "Speakers",
      "Activities",
      "Audience",
      "Event details"
    ],
    "durations": [
      3,
      3,
      4,
      3,
      3,
      4
    ],
    "bars": "none",
    "transitions": [
      "slide",
      "none",
      "zoom",
      "none",
      "white",
      "fade"
    ],
    "anim": "right",
    "look": "none",
    "colors": [
      "#122c41",
      "#4ea5bc"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-music-hype",
    "name": "Music Hype Montage",
    "category": "Music & performance",
    "opening": "TURN IT UP",
    "closing": "FEEL THE ENERGY",
    "shots": [
      "Intro",
      "Beat hit",
      "Performance",
      "Fast insert",
      "Crowd",
      "Drop",
      "Final hit"
    ],
    "durations": [
      3,
      1,
      2,
      1,
      2,
      3,
      2
    ],
    "bars": "2.39",
    "transitions": [
      "none",
      "zoom",
      "whip",
      "glitch",
      "none",
      "white",
      "black"
    ],
    "anim": "bounce",
    "look": "moonlight",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-lyric-video",
    "name": "Lyric Video Starter",
    "category": "Music & performance",
    "opening": "SONG TITLE",
    "closing": "ARTIST NAME",
    "shots": [
      "Verse 1 visual",
      "Pre-chorus",
      "Chorus visual",
      "Verse 2 visual",
      "Bridge",
      "Final chorus"
    ],
    "durations": [
      8,
      5,
      8,
      8,
      5,
      8
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "fade",
      "white",
      "fade",
      "black",
      "fade"
    ],
    "anim": "type",
    "look": "moonlight",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-concert",
    "name": "Concert Recap",
    "category": "Music & performance",
    "opening": "LIVE TONIGHT",
    "closing": "UNTIL NEXT TIME",
    "shots": [
      "Venue",
      "Stage lights",
      "Artist",
      "Crowd",
      "Performance",
      "Encore"
    ],
    "durations": [
      4,
      2,
      5,
      3,
      5,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "black",
      "white",
      "none",
      "whip",
      "none",
      "fade"
    ],
    "anim": "rise",
    "look": "moonlight",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-dance",
    "name": "Dance Performance",
    "category": "Music & performance",
    "opening": "MOVE",
    "closing": "ONE MORE TIME",
    "shots": [
      "Wide choreography",
      "Footwork",
      "Close-up",
      "Group formation",
      "Solo",
      "Final pose"
    ],
    "durations": [
      4,
      2,
      2,
      4,
      4,
      3
    ],
    "bars": "none",
    "transitions": [
      "none",
      "none",
      "zoom",
      "none",
      "slide",
      "black"
    ],
    "anim": "right",
    "look": "moonlight",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-podcast",
    "name": "Podcast Highlight",
    "category": "Music & performance",
    "opening": "THE CONVERSATION",
    "closing": "FULL EPISODE AVAILABLE",
    "shots": [
      "Speaker introduction",
      "Question",
      "Key answer",
      "Reaction",
      "Takeaway"
    ],
    "durations": [
      4,
      5,
      9,
      3,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "none",
      "fade",
      "none"
    ],
    "anim": "slide",
    "look": "none",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-music-visualizer",
    "name": "Music Visualizer Starter",
    "category": "Music & performance",
    "opening": "NOW PLAYING",
    "closing": "THANKS FOR LISTENING",
    "shots": [
      "Artwork",
      "Atmosphere 1",
      "Atmosphere 2",
      "Artwork detail",
      "Closing artwork"
    ],
    "durations": [
      5,
      7,
      7,
      5,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "leak",
      "fade",
      "burn",
      "fade"
    ],
    "anim": "drift",
    "look": "moonlight",
    "colors": [
      "#21184b",
      "#c67ee8"
    ],
    "style": "custom",
    "aspect": "16:9"
  },
  {
    "id": "pack-wedding",
    "name": "Wedding Highlights",
    "category": "Family & celebrations",
    "opening": "OUR STORY",
    "closing": "FOREVER STARTS HERE",
    "shots": [
      "Venue",
      "Preparation",
      "First look",
      "Ceremony",
      "Celebration",
      "Couple portrait"
    ],
    "durations": [
      5,
      5,
      4,
      6,
      5,
      6
    ],
    "bars": "1.85",
    "transitions": [
      "fade",
      "fade",
      "fade",
      "black",
      "fade",
      "fade"
    ],
    "anim": "drift",
    "look": "golden",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-anniversary",
    "name": "Anniversary Story",
    "category": "Family & celebrations",
    "opening": "TOGETHER THROUGH THE YEARS",
    "closing": "HERE'S TO FOREVER",
    "shots": [
      "Early memories",
      "Milestone 1",
      "Milestone 2",
      "Family",
      "Recent memories",
      "Together"
    ],
    "durations": [
      5,
      5,
      5,
      5,
      5,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "fade",
      "fade",
      "fade",
      "fade",
      "fade"
    ],
    "anim": "rise",
    "look": "golden",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-graduation",
    "name": "Graduation Celebration",
    "category": "Family & celebrations",
    "opening": "YOU DID IT",
    "closing": "THE FUTURE IS YOURS",
    "shots": [
      "Childhood photo",
      "School memories",
      "Preparation",
      "Ceremony",
      "Diploma",
      "Celebration"
    ],
    "durations": [
      4,
      4,
      4,
      5,
      3,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "slide",
      "none",
      "white",
      "fade"
    ],
    "anim": "bounce",
    "look": "golden",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-family-vacation",
    "name": "Family Vacation",
    "category": "Family & celebrations",
    "opening": "MAKING MEMORIES",
    "closing": "UNTIL THE NEXT ADVENTURE",
    "shots": [
      "Departure",
      "Destination",
      "Activities",
      "Food",
      "Family moment",
      "Sunset"
    ],
    "durations": [
      4,
      4,
      4,
      3,
      5,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "slide",
      "none",
      "fade",
      "fade",
      "fade"
    ],
    "anim": "drift",
    "look": "golden",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-holiday",
    "name": "Holiday Memories",
    "category": "Family & celebrations",
    "opening": "HAPPY HOLIDAYS",
    "closing": "WITH LOVE",
    "shots": [
      "Decorations",
      "Family arrival",
      "Holiday meal",
      "Gifts",
      "Laughter",
      "Family photo"
    ],
    "durations": [
      4,
      4,
      5,
      3,
      4,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "fade",
      "leak",
      "fade",
      "fade",
      "fade"
    ],
    "anim": "rise",
    "look": "golden",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-memorial",
    "name": "Memorial Tribute",
    "category": "Family & celebrations",
    "opening": "IN LOVING MEMORY",
    "closing": "ALWAYS REMEMBERED",
    "shots": [
      "Portrait",
      "Early life",
      "Family",
      "Achievements",
      "Cherished moments",
      "Final portrait"
    ],
    "durations": [
      6,
      6,
      6,
      6,
      6,
      7
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "fade",
      "black",
      "fade",
      "fade",
      "fade"
    ],
    "anim": "fade",
    "look": "dream",
    "colors": [
      "#6f382b",
      "#efbd84"
    ],
    "style": "elegant",
    "aspect": "16:9"
  },
  {
    "id": "pack-tutorial",
    "name": "Step-by-Step Tutorial",
    "category": "Education & documentary",
    "opening": "LET'S GET STARTED",
    "closing": "YOU'RE READY",
    "shots": [
      "Introduction",
      "Materials",
      "Step 1",
      "Step 2",
      "Step 3",
      "Final result"
    ],
    "durations": [
      4,
      5,
      7,
      7,
      7,
      5
    ],
    "bars": "none",
    "transitions": [
      "none",
      "slide",
      "none",
      "slide",
      "none",
      "fade"
    ],
    "anim": "right",
    "look": "none",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-lecture",
    "name": "Lecture Recap",
    "category": "Education & documentary",
    "opening": "TODAY'S LESSON",
    "closing": "KEY TAKEAWAYS",
    "shots": [
      "Learning objective",
      "Concept 1",
      "Example",
      "Concept 2",
      "Application",
      "Summary"
    ],
    "durations": [
      5,
      7,
      6,
      7,
      6,
      5
    ],
    "bars": "none",
    "transitions": [
      "fade",
      "none",
      "none",
      "slide",
      "none",
      "fade"
    ],
    "anim": "slide",
    "look": "none",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-science",
    "name": "Science Explainer",
    "category": "Education & documentary",
    "opening": "HOW IT WORKS",
    "closing": "KEEP EXPLORING",
    "shots": [
      "Question",
      "Experiment setup",
      "Observation",
      "Explanation",
      "Evidence",
      "Conclusion"
    ],
    "durations": [
      4,
      5,
      5,
      7,
      5,
      4
    ],
    "bars": "none",
    "transitions": [
      "none",
      "slide",
      "zoom",
      "none",
      "fade",
      "fade"
    ],
    "anim": "type",
    "look": "none",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-historical-doc",
    "name": "Historical Documentary",
    "category": "Education & documentary",
    "opening": "A MOMENT IN HISTORY",
    "closing": "THE LEGACY",
    "shots": [
      "Historical setting",
      "Primary source",
      "Key figure",
      "Event",
      "Consequences",
      "Legacy"
    ],
    "durations": [
      6,
      5,
      5,
      7,
      6,
      5
    ],
    "bars": "1.85",
    "transitions": [
      "fade",
      "fade",
      "black",
      "fade",
      "fade",
      "black"
    ],
    "anim": "drift",
    "look": "vintage",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-training",
    "name": "Training Module",
    "category": "Education & documentary",
    "opening": "TRAINING OBJECTIVES",
    "closing": "TRAINING COMPLETE",
    "shots": [
      "Objective",
      "Demonstration",
      "Step 1",
      "Step 2",
      "Knowledge check",
      "Summary"
    ],
    "durations": [
      5,
      6,
      7,
      7,
      6,
      5
    ],
    "bars": "none",
    "transitions": [
      "slide",
      "none",
      "slide",
      "none",
      "fade",
      "fade"
    ],
    "anim": "right",
    "look": "none",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-news-report",
    "name": "News Report",
    "category": "Education & documentary",
    "opening": "THE STORY TODAY",
    "closing": "REPORT COMPLETE",
    "shots": [
      "Lead shot",
      "Reporter",
      "Supporting footage",
      "Interview",
      "Context",
      "Closing report"
    ],
    "durations": [
      4,
      6,
      4,
      8,
      5,
      4
    ],
    "bars": "none",
    "transitions": [
      "none",
      "none",
      "fade",
      "none",
      "none",
      "fade"
    ],
    "anim": "slide",
    "look": "none",
    "colors": [
      "#183c52",
      "#83c8b1"
    ],
    "style": "chapter",
    "aspect": "16:9"
  },
  {
    "id": "pack-sports-hype",
    "name": "Sports Hype",
    "category": "Sports, gaming & travel",
    "opening": "GAME TIME",
    "closing": "LEAVE IT ALL OUT THERE",
    "shots": [
      "Warm-up",
      "Athlete close-up",
      "Action",
      "Crowd",
      "Key play",
      "Victory"
    ],
    "durations": [
      3,
      2,
      2,
      1.5,
      3,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "none",
      "zoom",
      "whip",
      "white",
      "none",
      "black"
    ],
    "anim": "bounce",
    "look": "blockbuster",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-fitness",
    "name": "Fitness Motivation",
    "category": "Sports, gaming & travel",
    "opening": "NO EXCUSES",
    "closing": "KEEP SHOWING UP",
    "shots": [
      "Preparation",
      "Warm-up",
      "Exercise 1",
      "Exercise 2",
      "Final effort",
      "Recovery"
    ],
    "durations": [
      3,
      2,
      3,
      3,
      2,
      3
    ],
    "bars": "none",
    "transitions": [
      "none",
      "zoom",
      "none",
      "whip",
      "white",
      "fade"
    ],
    "anim": "right",
    "look": "blockbuster",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "9:16"
  },
  {
    "id": "pack-esports",
    "name": "Esports Highlights",
    "category": "Sports, gaming & travel",
    "opening": "LOCK IN",
    "closing": "GG",
    "shots": [
      "Lobby",
      "Opening play",
      "Highlight 1",
      "Highlight 2",
      "Clutch moment",
      "Victory screen"
    ],
    "durations": [
      2,
      3,
      3,
      3,
      3,
      3
    ],
    "bars": "none",
    "transitions": [
      "glitch",
      "none",
      "zoom",
      "glitch",
      "white",
      "none"
    ],
    "anim": "bounce",
    "look": "blockbuster",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-game-trailer",
    "name": "Game Reveal Trailer",
    "category": "Sports, gaming & travel",
    "opening": "ENTER THE WORLD",
    "closing": "PLAY NOW",
    "shots": [
      "Environment",
      "Character",
      "Mechanic",
      "Challenge",
      "Boss reveal",
      "Title reveal"
    ],
    "durations": [
      4,
      3,
      3,
      3,
      3,
      4
    ],
    "bars": "2.39",
    "transitions": [
      "fade",
      "glitch",
      "none",
      "whip",
      "white",
      "black"
    ],
    "anim": "rise",
    "look": "blockbuster",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-travel-film",
    "name": "Travel Cinematic",
    "category": "Sports, gaming & travel",
    "opening": "SOMEWHERE NEW",
    "closing": "THE JOURNEY CONTINUES",
    "shots": [
      "Arrival",
      "Landscape",
      "Street life",
      "Local food",
      "Adventure",
      "Golden hour"
    ],
    "durations": [
      5,
      5,
      4,
      4,
      5,
      6
    ],
    "bars": "2.39",
    "transitions": [
      "fade",
      "leak",
      "fade",
      "slide",
      "fade",
      "fade"
    ],
    "anim": "drift",
    "look": "golden",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "16:9"
  },
  {
    "id": "pack-outdoor",
    "name": "Outdoor Adventure",
    "category": "Sports, gaming & travel",
    "opening": "GO FURTHER",
    "closing": "THE WORLD IS WAITING",
    "shots": [
      "Trailhead",
      "Landscape",
      "Movement",
      "Obstacle",
      "Summit",
      "Wide panorama"
    ],
    "durations": [
      4,
      5,
      3,
      3,
      5,
      6
    ],
    "bars": "2.39",
    "transitions": [
      "fade",
      "none",
      "whip",
      "none",
      "white",
      "fade"
    ],
    "anim": "rise",
    "look": "desert",
    "colors": [
      "#162e44",
      "#f78e3d"
    ],
    "style": "modern",
    "aspect": "16:9"
  }
];
export const TEMPLATE_CATEGORIES = ['Originals', ...new Set(PACK.map(x=>x.category))];

function buildPack(d) {
  const p=newProject();
  p.name=d.name;p.aspect=d.aspect;p.fps=d.aspect==='9:16'?30:24;
  p.look={...p.look,preset:d.look,intensity:d.look==='none'?0:0.8,
    letterbox:d.aspect==='16:9'?d.bars:'none',grain:d.look==='none'?0:0.14,vignette:d.look==='none'?0:0.18};
  const fast=Math.min(...d.durations)<=2;
  p.fadeIn=fast?0.1:0.6;p.fadeOut=fast?0.4:1.2;
  p.audio={...p.audio,duckAmount:0.65,musicVolume:0.75};
  const open=card(d.style,d.opening,'',{dur:fast?2:3,title:{color:'#ffffff',bg:d.colors[0]},transition:tr('none',0.5)});
  const slots=d.shots.map((label,j)=>makeSlot(label,d.durations[j],{
    transition:tr(d.transitions[j]||'none',fast?0.3:0.65),
    motion:{type:fast?'none':['in','out','left','right'][j%4],amount:0.12}
  }));
  const close=card(d.style,d.closing,'',{dur:fast?2.5:3.5,title:{color:'#ffffff',bg:d.colors[0]},transition:tr(fast?'black':'fade',fast?0.35:0.8)});
  p.film=[open,...slots,close];
  const timing=filmTiming(p.film);
  p.markers=timing.items.map((it,j)=>makeMarker(it.start,j===0?'Opening':j===timing.items.length-1?'Closing':d.shots[j-1]));
  // Two editable animated text overlays, deliberately anchored inside their slots.
  const chosen=[0,Math.min(d.shots.length-1,Math.floor(d.shots.length/2))];
  p.titles=chosen.map((j,k)=>{
    const it=timing.items[j+1], style=d.aspect==='9:16'?'shorts':k===0?'lower':'custom';
    return {...makeTitle(style,it.start+Math.min(0.25,it.dur*0.1)),text:d.shots[j].toUpperCase(),sub:'',
      dur:Math.max(0.2,Math.min(3.5,it.dur-0.35)),anim:d.anim,fade:Math.min(0.35,it.dur/4),
      color:'#ffffff',size:0.8,offsetY:style==='custom'?0.22:0,outline:2,shadow:12};
  });
  return p;
}
export function templateMeta(t) {
  const p=t.build();
  return {duration:projectDuration(p),slots:p.film.filter(c=>c.kind==='slot').length,
    shots:p.film.filter(c=>c.kind==='slot').map(c=>c.label),segments:filmTiming(p.film).items.map(x=>({kind:x.clip.kind,start:x.start,dur:x.dur})),look:p.look.preset};
}
TEMPLATES.push(...PACK.map(d=>({
  id:d.id,name:d.name,category:d.category,aspect:d.aspect,colors:d.colors,
  desc:d.shots.slice(0,3).join(' / ')+' / '+d.shots.slice(3).join(' / '),
  headline:d.opening,
  build:()=>buildPack(d)
})));
