# Optional local AI tools (SnowCut 3.4)

SnowCut's base editor works without Python. For optional model processing on Windows, install Python 3.11 (64-bit), then create a dedicated environment:

```powershell
py -3.11 -m venv "$HOME\snowcut-ai"
& "$HOME\snowcut-ai\Scripts\python.exe" -m pip install "rembg[cpu]" demucs
$env:SNOWCUT_AI_PYTHON = "$HOME\snowcut-ai\Scripts\python.exe"
```

Launch SnowCut from the same PowerShell window (or set the environment variable in Windows User Environment Variables and restart SnowCut). Right-click imported media and choose **AI remove background (local)** or **AI separate vocals, drums, bass and other (local)**. Model weights must be installed separately before using SnowCut. Inference blocks normal Python network connections. The software uses local CPU inference; no media is uploaded by SnowCut. Video cutout is limited to the first 30 seconds at up to 720p and 24 fps. It uses an independent per-frame image segmentation model, not a temporally trained video matting model, so edge flicker may occur. Original media is never modified. Stems are aligned at the playhead; mute the original if needed. Outputs remain in SnowCut's local ai-media folder. Cancel from the main menu. The optional Python packages and weights are not included in the installer.

Upstream documentation: [rembg](https://github.com/danielgatis/rembg), [Demucs](https://github.com/facebookresearch/demucs). These projects have their own licenses and dependency requirements. Actual model inference and Windows compatibility must be tested with the installed Python environment.

## Prepare models once (internet allowed only during setup)

Use the same Python environment as SnowCut. Run these after installing the packages:

```powershell
& "$HOME\snowcut-ai\Scripts\python.exe" -c "from rembg import new_session; new_session('u2netp', providers=['CPUExecutionProvider'])"
& "$HOME\snowcut-ai\Scripts\python.exe" -c "from demucs.pretrained import get_model; get_model('htdemucs')"
```

For air-gapped PCs transfer a compatible Python environment and caches via approved offline media. rembg uses U2NET_HOME or ~/.u2net; Demucs uses the PyTorch hub cache. Missing/corrupt models fail instead of downloading during inference. Application-level network protection is not an OS sandbox.

## Optional local neural upscaling

Install `opencv-contrib-python` in the same optional Python environment (avoid conflicting OpenCV wheel variants) and obtain a compatible FSRCNN x2 TensorFlow `.pb` model from a trusted source. See https://github.com/Saafke/FSRCNN_Tensorflow for model information and licensing. Right-click a video > AI upscale x2 (local model), then choose the local `.pb` file. This performs actual per-frame neural super-resolution, not cloud inference; the first 30 seconds are processed at up to 720p input height and 24 fps. Output is imported as a new video. No model is bundled or downloaded automatically. Verify compatibility before production use.

### 4.2.3 live stem mixer
In Audio > SnowCut DJ Studio, load a local song, select Prepare stems (offline), and press Play after preparation. Vocals, drums, bass and other instruments have independent mute, solo and 0–150% gain controls, plus No vocals, Vocals only, No bass and All stems presets. Original song restores the unmodified source. Separation uses optional local Demucs with one-time Python/model setup (LOCAL-AI.md); no upload. The original audio acts as a muted timing reference for four aligned media elements; transport changes synchronize stems and periodic drift correction is approximate, not sample-accurate. Stem selections are captured by live recording, or Export selected stems to Music renders a full-song 24-bit WAV at original tempo (no live effects, up to 15 minutes). Prepared files are reused for the same source during the current application session. Original files remain unchanged. Real model inference and audio-device testing are required.

### Managed local stem setup
Stem Studio Pro includes Check local AI model and Install local AI model. The latter requires explicit confirmation and Python 3.11 already installed, creates a dedicated per-user virtual environment, installs pinned CPU PyTorch/torchaudio and Demucs, and downloads htdemucs once. Inference remains offline. Existing SNOWCUT_AI_PYTHON overrides take precedence; automatic setup refuses to modify custom environments. Setup may consume several GB and is not a bundled offline installer. The managed environment is used by DJ separation only; other AI features retain their existing configuration. Installation on a clean Windows machine has not been verified.
