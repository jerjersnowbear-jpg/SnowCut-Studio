# SnowCut Studio Android 4.2.0 mobile preview

A separate native Android application, not the Windows Electron executable wrapped in a WebView. Version label identifies this mobile preview, not feature parity with a desktop 4.2 release.

## Included
- Local video/image/audio import through Android's document picker, persisted URI grants.
- Up to 16 independently timed, overlapping layers; source offsets, volume, opacity, scale, position and stack order.
- Text title layers and landscape, portrait and square canvases.
- Scrubbable still-frame preview; timeline duration is the longest layer.
- One automatically saved local draft.
- Offline H.264/AAC MP4 export at up to 1280×720 (portrait 720×1280), 24 fps, max 60 seconds.
- Native MediaCodec and EGL video composition; native audio decoding, mixing and AAC encoding. Audio resampling uses a simple sample mapping, not studio-grade DSP.
- Cancel export, local Movies/SnowCut output and share sheet.
- No INTERNET permission, cloud API, tokens, subscription or external runtime dependency.

## Limitations / verification
First engineering preview: playback is scrub-only, no real-time audio preview, no desktop project interchange, kinetic captions, templates, local speech models, transitions, color grading, undo history, or 4K. Frame-by-frame video retrieval may be slow. Decoding, rotation, audio timing, overlapping layers, export cancellation, actual device installation and encoder compatibility need physical-device validation. Source trim ranges can exceed media duration; validate those manually. Local file providers may require offline copies of their documents. Debug signing is for testing, not a Play Store or update-stable release.

## Build
Install JDK 17, Android SDK platform 35, build tools 35.0.0, and Gradle 8.9. From this directory:
```
gradle :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```
APK: app/build/outputs/apk/debug/app-debug.apk.
CI workflow on the android branch uploads a signed debug APK and SHA256 after compile, unit tests, lint and signature verification. No public release is automatically published.

## 4.2.1 changes
- 40-step in-session undo/redo, split at playhead, repeated layer reorder fix.
- Validated source trims and disk-space preflight.
- Title animations: fade, rise, typewriter (Unicode code points).
- Rendered local video/audio review without saving to gallery. Still not a real-time timeline playback engine.
- Responsive preview height. Existing 60-second/16-layer/720p workload cap remains.

## 4.2.2 changes
- Horizontal zoomable multitrack timeline, drag-to-move, edge trims, playhead seeking, long-press editing and duplication.
- Best-effort silent draft playback using frame decoding; full audio/video review still uses rendered review. No claim of real-time performance.
- 100,000 seeded randomized trim/move invariants in JUnit plus three focused tests. Unknown legacy source duration and still layers are conservatively restricted to shortening on the right edge until edited explicitly.
- Device testing remains required; no change to 720p/60s/16-layer caps.
