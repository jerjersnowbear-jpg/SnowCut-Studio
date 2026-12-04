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
- Seven tracks: Titles, Privacy, Overlay, Film (magnetic), Voice, Music and Sound FX.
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
- **Voiceover from text**: Piper neural voices (offline after setup) and installed Windows voices.
- Live level meters.

**Smart editing (new in 3.0)**
- **Edit by transcript**: SnowCut writes down every word in your clips (offline). Select words and press Delete to cut them from the video.
- **Remove filler words** (um, uh) and **tighten pauses** with one click. Titles, captions, overlays and voice stay in sync.
- **Split into shots**: finds every camera change in a long recording.
- **Auto edit to music**: builds a cut-on-the-beat edit from all your clips and photos.
- **Sync a separate mic** (lav, phone, recorder) to the camera by listening to both.

**Motion, keying and privacy (new in 3.0)**
- **Keyframes**: camera moves on any clip (zoom and pan), and animated position, size and opacity for overlays. Slide picture in picture in from off screen.
- **Green screen** (green or blue, spill removal) and **masks** (oval, box, rounded, feathered, inverted).
- **Privacy blur** for faces, name tapes, unit patches and license plates: blur, pixelate or black bar, drag it on the picture, and **track** it so it follows the subject. Face finding where Windows supports it.
- **Scopes**: waveform, vectorscope and histogram.
- **HDR and LOG**: HLG and PQ detected automatically; Apple Log, Sony S-Log3 and Panasonic V-Log converted to normal video before your look.
- New transitions: zoom punch, whip pan, glitch, light leak and film burn.
- **Freeze frame**, hold last frame and **reverse** (picture and sound).

**Sound (new in 3.0)**
- **Record voiceover** in the app with a countdown while the film plays, and punch in to redo one line.
- **Sound effects library**: 16 original effects (whooshes, hits, risers, rumble, shutter, beep...) made by SnowCut, free to use.
- **Voice presets**: Broadcast, Deep, Warm, Bright, Radio, Phone call, Megaphone.

**Share (new in 3.0)**
- **YouTube chapters** from your named markers, and a **thumbnail maker**.
- **Prepare delivery files** locally for manual upload.
- **Export several shapes at once** (for example 16:9 for YouTube and 9:16 for Shorts), each reframed automatically.
- **Caption languages**: burn in or save as separate `.srt` files, make English captions from speech in other languages offline.
- **Brand kit**: logo, fonts (including your own .ttf/.otf), colors, intro and outro, applied to any project in one click.

Install speech engines and voices explicitly in Menu > Install offline models, or copy existing engine files.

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
npm test         # export engine and service tests (FFmpeg)
node scripts/make-sfx.js   # rebuild the sound effects library
npm run dist     # build the Windows installer into dist/
```

## How it is built

- **Electron** desktop app. The UI is plain JavaScript modules in `src/`.
- **Live preview**: a WebGL2 compositor (`src/js/gl.js`) applies the look as a 3D LUT, film grain and transitions. Titles, vignette and letterbox are drawn on a canvas layer.
- **Export**: `shared/render-plan.js` turns the project into one FFmpeg filter graph (bundled FFmpeg, no install needed). Looks are baked into a `.cube` file and titles into PNGs from the same drawing code as the preview, so what you see is what you get.

```
main.js               Electron main process: windows, file dialogs, FFmpeg jobs
services.js           Captions, voices, stabilize, voice cleanup, beats
services2.js          Transcripts, pauses, shots, mic sync, reverse, YouTube, DeepL
preload.js            Safe bridge between the UI and the main process
shared/render-plan.js Project to FFmpeg command builder (keyframes, keying, blur...)
src/js/preview.js     Playback engine and audio mixing
src/js/timeline.js    Timeline UI
src/js/inspector.js   Look, Titles, Audio and Clip panels
src/js/looks.js       Film looks and LUT handling
src/js/overlays.js    Titles, vignette and letterbox drawing
src/js/exporter.js    Export dialog and export queue
src/js/smart.js       Transcript cuts, pause removal, auto edit, mic sync
src/js/tracker.js     Privacy blur tracking and face finding
src/js/colorin.js     HDR and LOG input conversion
src/js/v3ui.js        Sound effects, recorder, chapters, thumbnail, publish, brand kit
test/                 Export engine test and UI automation tests
```

Fonts (Inter, Cinzel, Bebas Neue, Playfair Display) are under the SIL Open Font License; see `src/fonts`.

## Optional local AI

See [LOCAL-AI.md](LOCAL-AI.md) for setup, limits, and upstream model documentation. Export also offers opt-in hardware encoding with an actual encoder smoke check and software fallback.

## Project template library

SnowCut 3.6 includes 52 project templates, with 48 new originals across eight categories. Browse by category, aspect ratio or search. See [TEMPLATE-CATALOG.md](TEMPLATE-CATALOG.md) for the full catalog. Replace placeholder media with your own files.

## Text-to-speech studio

Use the Voiceover tab or menu > Text-to-speech studio. Seven built-in Piper voice profiles select existing local English models and a suggested pace: cinematic, documentary, energetic, friendly, warm, conversational and elegant. Preview samples before generating full audio. Each take is placed at the playhead position captured at generation start. Installed Windows voices are also supported. Cloud voice services are disabled. These profiles adjust voice and rate, not synthetic emotion. Generated files, including samples, remain in Videos/SnowCut/Voiceovers.

## Offline edition (3.8)

No accounts, API keys, paid tokens or cloud AI. Explicit free model setup is separate from inference. See [OFFLINE.md](OFFLINE.md) and [LOCAL-AI.md](LOCAL-AI.md). Standard installer does not bundle all weights.

## Offline creator tools (3.9)

Menu > Screen & camera recording captures screen, webcam or both with optional microphone (720p, 30 fps, 10 minutes / 256 MB limit; no system audio). Menu > Original audio library generates 200 original synthesized effects and 100 short procedural music cues on demand, no network. Lyrics generates editable word titles from local Whisper Small English or manually supplied source timestamps; recognition on songs is approximate. Export supports MP4, GIF (silent, 12 fps, up to 640 px), MP3, WAV and FLAC. New fixed ratios: 4:3, 21:9, 2:3. Auto edit can inspect scene cuts. Quick start checklist and static teleprompter script field included. These features require Windows UI acceptance testing. See PARITY.md for remaining work.

## Creator packs (4.0)

200 animated visual recipes (100 backgrounds and 100 transparent stickers), 100 motion title presets, 100 transition timing variants (10 underlying effects), custom aspect ratios, six additional multilingual Piper models, local pitch shifting and pronunciation replacements, scrolling teleprompter, confirmation for silence removal and optional local FSRCNN x2 neural upscaling. Visual designs are procedurally generated, not stock animation footage. See LOCAL-AI.md for optional model preparation. Windows UI and model inference still require testing.

## Professional interface (4.1)

Eight task-focused workspace presets with contextual tool shortcuts, adjustable side panels, preview focus mode, three appearance themes, searchable commands, seven customizable shortcuts, searchable media grid/list, redesigned timeline and live audio mixing console. Panel and theme settings are local. The workspace presets reuse the existing editing engine; they do not detach panels into separate windows. Windows visual acceptance testing remains required.

## SnowCut DJ Studio (offline)
Open Audio > SnowCut DJ Studio, the Menu, or command search. Load two audio files; play independently, mix via equal-power crossfade, adjust three-band EQ, trim gain, use four hot cues per deck, nudge by 20 ms, and loop 1–16 estimated beats. Sync B to A adjusts tempo while preserving pitch; downbeat alignment is manual and musical key matching is not implemented. Optional preinstalled local Demucs separates stems into Media for use on either deck. Record the stereo master for up to 10 minutes per take and save WAV to Videos/SnowCut/Recordings. Add a saved mix to the Music timeline at the captured playhead, or import it later. Closing an active recording saves it to disk. Cues and loops are session-only; loop timing is approximate. No cloud services, accounts or paid tokens. Windows audio device, local model and end-to-end recording acceptance testing remain required.

## Intelligent Mashup Studio (offline)
Audio > Intelligent Mashup Studio (also Menu and command search). Analyze two local tracks or Demucs stems, estimate BPM and major/minor key, set beat cue and target BPM, generate five editable arrangements (blend, crossfade, drop switch, alternating phrases, instrumental bed + lead). Segment controls include source cue, output start and length, independent tempo, semitone pitch, gain and fades. Match source 2 to source 1 in the same key mode, or manually adjust pitch. Render via bundled FFmpeg into 24-bit stereo WAV or FLAC (five minutes per mix), preview and add to timeline. Save and reopen arrangement JSON with the two original local source files. Add, remove or edit up to 32 segments. Key and beat estimates are approximate, not automatic song structure recognition; manual adjustment may be needed. No network, paid tokens or new dependencies. Windows acceptance testing still required. 

DJ Studio additionally includes clickable source waveforms, estimated beat-phase alignment, high-pass/low-pass filters and echo. Optional DJ stem separation generates both a vocal file and a combined instrumental, in addition to drums, bass and other stems. Beat phase alignment assumes constant BPM and does not detect bar downbeats. Windows acceptance testing remains required.

### Four-deck performance update
Decks A–D support independent playback, EQ, filter, echo, hot cues, loop and mute/solo. Crossfader assignments are left, right, or thru. Choose any loaded leader/follower for tempo and approximate beat-phase alignment. Click the overview or scrolling waveform to seek, zoom 4–32 seconds, edit the beat anchor and regenerate a constant-tempo grid, or correct half/double BPM. Four cues per file are persisted locally (last 100 source paths). Real-time scratch emulation and separate headphone hardware routing are not implemented.

### Offline mastering
Intelligent Mashup Studio offers optional FFmpeg two-pass loudness normalization with targets −11, −14, −16 or −23 LUFS and −1.5 dBTP. It defaults to −14 LUFS for video work; users can turn it off. WAV and FLAC use 24-bit stereo PCM precision. Silent or unmeasurable mixes fail clearly when normalization is enabled. Targets are engineering goals, not a guarantee for every recording. The mastered result is saved separately; original songs are unchanged. Automated render regression includes loudness and peak checks.

### Energy-assisted mashup production
Analyze local tracks up to 15 minutes for relative RMS energy, low-frequency energy, possible energy rises/drops and 8-second energy sections. Choose suggested beat-snapped cues or click the energy chart. These are signal-based heuristics, not semantic verse/chorus recognition. Choose 2–64 bars per source, bounded by available audio and the existing five-minute render ceiling. Editing an arrangement during a render no longer attaches an outdated render to the revised settings. Analysis is local with no new packages.

### Performance effects and video integration
Each deck offers a draggable jog seek wheel (not a vinyl scratch emulator), previous/next-beat controls, half/quarter-beat repeat loops, tempo-linked echo delay, and locally generated room reverb. Eight original synthesized performance pads feed the master and recording; up to eight simultaneous voices. Mashup insertion can include transition markers and estimated bar markers on the video timeline. These are arrangement-based guides, not detected downbeats. Marker insertion is undoable with the audio clip. No network or external sample downloads.

Version 4.2.1 identifies the energy-analysis, performance-effects and video-marker updates. Windows device-level acceptance testing is still required.

### 4.2.2 startup hotfix
The custom local protocol now serves `.mjs` modules as JavaScript instead of `application/octet-stream`. A failed module import previously left the editor shell empty. A startup loader displays a copyable diagnostic and retry control on errors. CI checks the renderer import graph and runs a packaged Electron startup smoke test before uploading installers. Existing projects and source media are not migrated or deleted by this fix.

### 4.2.3 live stem mixer
In Audio > SnowCut DJ Studio, load a local song, select Prepare stems (offline), and press Play after preparation. Vocals, drums, bass and other instruments have independent mute, solo and 0–150% gain controls, plus No vocals, Vocals only, No bass and All stems presets. Original song restores the unmodified source. Separation uses optional local Demucs with one-time Python/model setup (LOCAL-AI.md); no upload. The original audio acts as a muted timing reference for four aligned media elements; transport changes synchronize stems and periodic drift correction is approximate, not sample-accurate. Stem selections are captured by live recording, or Export selected stems to Music renders a full-song 24-bit WAV at original tempo (no live effects, up to 15 minutes). Prepared files are reused for the same source during the current application session. Original files remain unchanged. Real model inference and audio-device testing are required.

### 4.3.0 Stem Studio Pro
Audio > Stem Studio Pro. Prepare one or two songs with the existing offline four-stem model. Ten presets include vocal/bass/drum swap, cinematic build and hype switch. Edit up to 64 segments across eight stem lanes: start, length, source cue, tempo, pitch, gain, stereo balance, fades, split, copy, mute or delete. Drag segments to change start. Render stereo WAV/FLAC, optionally master locally, preview and add mix plus transition markers to Music. Save/reopen JSON arrangements referencing local separated files. Five-minute mix ceiling. Presets use user BPM/cue, not semantic phrase matching. Persistent cache indexed by source path, size and modification time; deleting generated files invalidates cache. Python/model installation remains separate. Windows UI and actual listening tests required.

### Managed local stem setup
Stem Studio Pro includes Check local AI model and Install local AI model. The latter requires explicit confirmation and Python 3.11 already installed, creates a dedicated per-user virtual environment, installs pinned CPU PyTorch/torchaudio and Demucs, and downloads htdemucs once. Inference remains offline. Existing SNOWCUT_AI_PYTHON overrides take precedence; automatic setup refuses to modify custom environments. Setup may consume several GB and is not a bundled offline installer. The managed environment is used by DJ separation only; other AI features retain their existing configuration. Installation on a clean Windows machine has not been verified.

### 4.3.1 Kinetic Typography repair
Lyrics / Typography Studio now supports pasted text without an audio clip or speech model, exact source-time CSV and local automatic speech recognition. Installed speech models are detected and selectable, with explicit one-time model installation. Pasted words are evenly timed (not AI lyric alignment); choose duration, words per title and theme. Titles are larger, short animations finish within a word interval, and the initial preview seeks inside the first title rather than its invisible fade-in boundary. Negative timing shifts clip titles at zero; hidden or locked title tracks produce actionable messages. Export title overlays have explicit time gates. Existing titles are preserved. Regression coverage includes model-free text, grouping and clipping. Real song recognition and long lyric exports need acceptance testing.
