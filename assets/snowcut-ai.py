"""Optional local AI tools. Input media remains on the user's machine."""
import argparse
import json
import pathlib
import subprocess
import sys
import tempfile
import os
import socket

def offline_only():
    os.environ['HF_HUB_OFFLINE'] = '1'
    os.environ['TRANSFORMERS_OFFLINE'] = '1'
    os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
    def blocked(*args, **kwargs):
        raise RuntimeError('Offline inference: missing model or attempted network access. Install the model separately.')
    socket.create_connection = blocked
    socket.socket.connect = blocked
    socket.socket.connect_ex = blocked
    socket.getaddrinfo = blocked

def ff(binary, args):
    subprocess.run([binary, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *args], check=True)

def cutout(args):
    from PIL import Image, ImageOps
    from rembg import remove, new_session
    cache = pathlib.Path(os.environ.get('U2NET_HOME', str(pathlib.Path.home() / '.u2net'))).expanduser()
    if not (cache / 'u2netp.onnx').is_file():
        raise RuntimeError('Missing u2netp.onnx. See LOCAL-AI.md for offline model preparation.')
    session = new_session("u2netp", providers=["CPUExecutionProvider"])
    src, out = pathlib.Path(args.input), pathlib.Path(args.output)
    if args.kind == "image":
        with Image.open(src) as image:
            remove(ImageOps.exif_transpose(image).convert("RGBA"), session=session).save(out, "PNG")
        return
    # Bounded, CPU-based video segmentation. Transparent 720p VP9 output.
    with tempfile.TemporaryDirectory(prefix="snowcut-cutout-") as td:
        root = pathlib.Path(td)
        frames = root / "frames"; frames.mkdir()
        matte = root / "matte"; matte.mkdir()
        ff(args.ffmpeg, ["-i", str(src), "-t", str(args.duration), "-an", "-vf",
            r"fps=24,scale=-2:min(720\,ih):flags=bicubic", str(frames / "%06d.png")])
        files = sorted(frames.glob("*.png"))
        if not files:
            raise RuntimeError("No video frames were decoded")
        for idx, f in enumerate(files):
            with Image.open(f) as image:
                remove(image.convert("RGBA"), session=session).save(matte / f.name, "PNG")
            if idx % 24 == 0:
                print(f"PROGRESS {idx / len(files):.4f}", flush=True)
        ff(args.ffmpeg, ["-framerate", "24", "-i", str(matte / "%06d.png"),
            "-i", str(src), "-map", "0:v:0", "-map", "1:a:0?", "-t", str(len(files)/24),
            "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0",
            "-b:v", "0", "-crf", "25", "-c:a", "libopus", str(out)])

def stems(args):
    src, out = pathlib.Path(args.input), pathlib.Path(args.output)
    # Feed a conventional WAV to Demucs; use bundled FFmpeg for source decoding.
    audio = out / "source.wav"
    ff(args.ffmpeg, ["-i", str(src), "-vn", "-ar", "44100", "-ac", "2", str(audio)])
    from demucs.separate import main as separate
    separate(['-d', 'cpu', '-n', 'htdemucs', '-o', str(out), str(audio)])
    audio.unlink(missing_ok=True)
    folder = out / "htdemucs" / "source"
    for name in ("vocals", "drums", "bass", "other"):
        p = folder / (name + ".wav")
        if not p.is_file() or p.stat().st_size < 44:
            raise RuntimeError("Missing audio stem: " + name)

def upscale(args):
    import cv2
    if not args.model or not pathlib.Path(args.model).is_file():
        raise RuntimeError('Install and select a compatible local FSRCNN x2 .pb model.')
    sr = cv2.dnn_superres.DnnSuperResImpl_create()
    sr.readModel(args.model)
    sr.setModel('fsrcnn', 2)
    src, out = pathlib.Path(args.input), pathlib.Path(args.output)
    with tempfile.TemporaryDirectory(prefix='snowcut-upscale-') as td:
        root = pathlib.Path(td)
        frames = root / 'frames'; frames.mkdir()
        ff(args.ffmpeg, ['-i', str(src), '-t', '30', '-an', '-vf',
            r'fps=24,scale=-2:min(720\,ih):flags=bicubic', str(frames / '%06d.png')])
        files = sorted(frames.glob('*.png'))
        if not files:
            raise RuntimeError('No video frames decoded.')
        for i, f in enumerate(files):
            im = cv2.imread(str(f))
            if im is None:
                raise RuntimeError('Invalid frame')
            up = sr.upsample(im)
            if not cv2.imwrite(str(f), up):
                raise RuntimeError('Could not save upscaled frame')
            if i % 12 == 0:
                print(f'PROGRESS {i / len(files):.4f}', flush=True)
        ff(args.ffmpeg, ['-framerate', '24', '-i', str(frames / '%06d.png'), '-i', str(src),
            '-map', '0:v:0', '-map', '1:a:0?', '-t', str(len(files)/24),
            '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-c:a', 'aac', str(out)])

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["cutout", "stems", "upscale"])
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--kind", choices=["image", "video"], default="image")
    parser.add_argument("--duration", type=float, default=30)
    parser.add_argument("--model")
    args = parser.parse_args()
    if args.action == "cutout":
        args.duration = max(0.1, min(30, args.duration))
        cutout(args)
    elif args.action == 'upscale':
        upscale(args)
    else:
        stems(args)

if __name__ == "__main__":
    offline_only()
    main()
