# SnowCut Studio Offline

Core editing, templates, rendering, audio mixing and local project storage need no internet or API credentials. Windows narration uses installed voices. Piper and Whisper require explicit one-time setup or a copy of the engines folder from a provisioned computer. Optional rembg and Demucs need local Python and cached weights. See LOCAL-AI.md.

Cloud narration, DeepL, Google OAuth and direct social publishing are disabled in the production backend. Previously saved credentials are not used for these services; the update does not delete credentials or cancel subscriptions. Delivery metadata and SRT files can be saved locally. Whisper can translate speech into English; other target-language translation is not implemented offline.

The editor browser session blocks external network requests. A separate setup session allows approved HTTPS GET downloads from designated GitHub/Hugging Face sources only while setup is active. This is not an OS firewall for native libraries or external processes. For air-gapped use, disable networking at OS level. Standard installer does not bundle all weights. Model readiness checks file presence, not inference quality. No usage-based AI fees in the app; electricity, bandwidth and storage are local costs. Models have separate licenses.

## Acceptance checks

1. Disconnect Wi-Fi; import local media, edit and export.
2. Try Piper/Whisper without models; verify explicit setup error and no download.
3. Install or transfer models; disconnect; generate narration and captions.
4. With cached Python models, test background removal and stems.
5. Verify cloud service requests reject and delivery files save locally.
6. Use OS network monitoring to validate the installed application. Unit tests do not replace Windows acceptance testing.
