# SnowCut Studio

An easy cinematic video and audio editor for Windows. Drop in your clips, pick a film look, add titles and music, and export a finished MP4.

## Install

1. Open the **Releases** page of this repo and download `SnowCut-Studio-Setup-x.y.z.exe`.
2. Run it. Because the installer is not code-signed, Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.
3. Launch **SnowCut Studio** from the Start menu or desktop.

Every push to `main` also builds the installer; you can grab it from the **Actions** tab (open the latest run, then download the `SnowCut-Studio-Setup` artifact).

## What it does

**Editing**
- Media library with thumbnails and waveforms. Drag files in from Explorer.
- Five tracks: Titles, Overlay, Film (magnetic), Voice and Music.
- Drag to reorder, drag edges to trim, **S** to split, **M** for markers, **J K L** to shuttle.
- Ctrl+click to select several clips, then move, copy, paste or delete them together.
- Unlimited undo, autosave with crash recovery, `.snowcut` project files that find moved media automatically.
- **Collect project** copies the project and every file it uses into one folder.
- Phone HEVC, ProRes, AVI and WMV get a light preview copy automatically. Exports always use your originals.

**Formats, presets and templates**
- Widescreen 16:9, Vertical 9:16, Square 1:1 and Portrait 4:5 projects.
- **Auto reframe** finds the subject and slides the crop when you go vertical.
- Export presets: YouTube, YouTube 4K, Shorts/Reels/TikTok, Instagram, Square, Facebook, PowerPoint, Email, or Custom.
- Templates: Recruiting Hype, Birthday Tribute, Ceremony or Honor, Shorts Story. Drop clips onto the dashed slots.

**Cinematic look and motion**
- 10 film looks plus your own `.cube` LUTs, grain, vignette, letterbox bars.
- Color for each clip, plus **auto match** so different cameras look like one film.
- Slow motion (pitch-correct), fast motion and speed ramps.
- Ken Burns zooms and pans on photos and video.
- Fill, fit, or fit with a blurred background (great for vertical phone clips).
- **Stabilize** shaky footage (vid.stab, two-pass).
- Overlay track for B-roll and picture in picture with borders, opacity and fades.
- Logo or watermark in any corner.

**Titles and captions**
- Eight styles: Epic Trailer, Modern Bold, Elegant Serif, Chapter, Lower Third, Caption, Shorts Caption, Rolling Credits.
- Animations: fade, rise up, slide in, type on.
- **Automatic captions** with whisper.cpp, offline and free. Edit any word, or save as `.srt`.

**Audio**
- Auto-ducking, loudness targets (YouTube, podcast, TV).
- **AI voice cleanup** with the RNNoise speech model, previewable before export.
- **Volume curves**: click the line on an audio clip to add points.
- **Cut to the beat**: SnowCut finds the tempo and snaps your cuts to it.
- **Voiceover from text**: Piper neural voices (free, offline), Windows voices, or ElevenLabs with your API key.
- Live level meters.

The speech engine and voices download once, the first time you use them (from GitHub and Hugging Face).

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| J / K / L | Reverse / stop / forward (press again for faster) |
| M | Add marker |
| Ctrl + C / Ctrl + V | Copy / paste at the playhead |
| S | Split at playhead |
| Delete | Delete selected |
| Ctrl + D | Duplicate |
| Left / Right | Step one frame (Shift: one second) |
| Ctrl + Z / Ctrl + Y | Undo / redo |
| Ctrl + S | Save |
| Ctrl + I | Import |
| Ctrl + E | Export |
| F | Full screen preview |
| Ctrl + wheel | Zoom the timeline |

## Build it yourself

Requires Node.js 22.

```
npm ci
npm start        # run the app
npm test         # render a test film through the export engine
npm run dist     # build the Windows installer into dist/
```

## How it is built

- **Electron** desktop app. The UI is plain JavaScript modules in `src/`.
- **Live preview**: a WebGL2 compositor (`src/js/gl.js`) applies the look as a 3D LUT, film grain and transitions. Titles, vignette and letterbox are drawn on a canvas layer.
- **Export**: `shared/render-plan.js` turns the project into one FFmpeg filter graph (bundled FFmpeg, no install needed). Looks are baked into a `.cube` file and titles into PNGs from the same drawing code as the preview, so what you see is what you get.

```
main.js               Electron main process: windows, file dialogs, FFmpeg jobs
preload.js            Safe bridge between the UI and the main process
shared/render-plan.js Project to FFmpeg command builder
src/js/preview.js     Playback engine and audio mixing
src/js/timeline.js    Timeline UI
src/js/inspector.js   Look, Titles, Audio and Clip panels
src/js/looks.js       Film looks and LUT handling
src/js/overlays.js    Titles, vignette and letterbox drawing
src/js/exporter.js    Export dialog
test/                 Export engine test and UI automation tests
```

Fonts (Inter, Cinzel, Bebas Neue, Playfair Display) are under the SIL Open Font License; see `src/fonts`.
