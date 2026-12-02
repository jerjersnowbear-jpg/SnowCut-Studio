# Optional local AI tools (SnowCut 3.4)

SnowCut's base editor works without Python. For optional model processing on Windows, install Python 3.11 (64-bit), then create a dedicated environment:

```powershell
py -3.11 -m venv "$HOME\snowcut-ai"
& "$HOME\snowcut-ai\Scripts\python.exe" -m pip install "rembg[cpu]" demucs
$env:SNOWCUT_AI_PYTHON = "$HOME\snowcut-ai\Scripts\python.exe"
```

Launch SnowCut from the same PowerShell window (or set the environment variable in Windows User Environment Variables and restart SnowCut). Right-click imported media and choose **AI remove background (local)** or **AI separate vocals, drums, bass and other (local)**. Model weights may download the first time. The software uses local CPU inference; no media is uploaded by SnowCut. Video cutout is limited to the first 30 seconds at up to 720p and 24 fps. It uses an independent per-frame image segmentation model, not a temporally trained video matting model, so edge flicker may occur. Original media is never modified. Stems are aligned at the playhead; mute the original if needed. Outputs remain in SnowCut's local ai-media folder. Cancel from the main menu. The optional Python packages and weights are not included in the installer.

Upstream documentation: [rembg](https://github.com/danielgatis/rembg), [Demucs](https://github.com/facebookresearch/demucs). These projects have their own licenses and dependency requirements. Actual model inference and Windows compatibility must be tested with the installed Python environment.
