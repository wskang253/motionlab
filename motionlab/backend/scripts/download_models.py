"""Explicit download step. Runtime never downloads weights.

Sources are the RTMLib/OpenMMLab model zoo and the official VideoPose3D repo.
VideoPose3D code/models are CC BY-NC 4.0; this educational demo is non-commercial.

Pose models are kept side by side in manifest["pose_models"]; manifest["pose"] is the active one
(`--pose NAME`, or MOTIONLAB_POSE_MODEL=NAME at server start). `--all-poses` installs every candidate for
scripts/compare_pose_models.py.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/"
# archive, local file, kind, input size (w, h), label
DETECTOR = ("yolox_tiny_8xb8-300e_humanart-6f3252f9.zip", "yolox-tiny.onnx", "YOLOX", [416, 416], "YOLOX-tiny-HumanArt")
# name: archive, local file, skeleton, input size (w, h), label. Halpe26 = COCO17 order + head/neck/hip + heels and toes.
POSES = {
    "rtmpose-s-coco17": ("rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504.zip", "rtmpose-s.onnx", "COCO17", [192, 256], "RTMPose-s-body7-20230504"),
    "rtmpose-m-coco17": ("rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip", "rtmpose-m.onnx", "COCO17", [192, 256], "RTMPose-m-body7-20230504"),
    "rtmpose-s-halpe26": ("rtmpose-s_simcc-body7_pt-body7-halpe26_700e-256x192-7f134165_20230605.zip", "rtmpose-s-halpe26.onnx", "Halpe26", [192, 256], "RTMPose-s-body7-Halpe26-20230605"),
    "rtmpose-m-halpe26": ("rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605.zip", "rtmpose-m-halpe26.onnx", "Halpe26", [192, 256], "RTMPose-m-body7-Halpe26-20230605"),
}
# Chosen from the 2026-10-28 comparison (docs/RTMPose_모델_비교.md): bench elbow tracking 24%/12% → 56%/61%, heel/toe points.
DEFAULT_POSE = "rtmpose-m-halpe26"
# Archive hashes recorded at the first verified download; a different archive stops the install.
ARCHIVE_SHA256 = {
    "yolox_tiny_8xb8-300e_humanart-6f3252f9.zip": "36e09ca555916253fa1b5d51bec01e48e98e1f0af966c51ce3e844d8c8fc4cfc",
    "rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504.zip": "7673922e531014906ca4f0f239b7e233b740146a10b632deaa2a28d45470d802",
    "rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip": "f7fbb6c5c11a1bb70f3d445e4ddec5d144ea89ad5649c081ef976f9b24a0b741",
    "rtmpose-s_simcc-body7_pt-body7-halpe26_700e-256x192-7f134165_20230605.zip": "0b3d2545ab048c403c3824af8320f0842c52570f5bc1b6745087749f4fef3a28",
    "rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605.zip": "55b81170e236040b59fc792ad0a8315301ac4c079a3bdb1095d838aad3088d18",
}
# SHA-256 of the extracted ONNX files, so a file without a manifest record is never trusted blindly.
ONNX_SHA256 = {
    "yolox-tiny.onnx": "ceb11c07298f95c50d7c5abeb906d03340c85f23aa79e3e66966e7fb6c307250",
    "rtmpose-s.onnx": "9aeb635b83f86aea45cf45d85798f7eba1a162de8e0d721c44e54fe5eebaf47d",
    "rtmpose-m.onnx": "5c0a4bf67953e6d2ac43ce15e77dc9d5d354ae18430a47d2c5963a7bc5683e3c",
    "rtmpose-s-halpe26.onnx": "85c5d669aa0b0c7969799ea9e0620d3b8c1d3c2b6878243e98a1ef8351457986",
    "rtmpose-m-halpe26.onnx": "26f3a19e61304a600dfb82d1001d41d24343b89fc70a33ffc84657e0b0bf2ecf",
}
CHECKPOINT = "https://dl.fbaipublicfiles.com/video-pose-3d/pretrained_h36m_detectron_coco.bin"
SOURCES = {
    "MMPose-LICENSE.txt": "https://raw.githubusercontent.com/open-mmlab/mmpose/main/LICENSE",
    "RTMLib-LICENSE.txt": "https://raw.githubusercontent.com/Tau-J/rtmlib/main/LICENSE",
}


def download(url: str, path: Path, limit: int = 300 * 1024 * 1024) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "MotionLab-educational-demo/1.0"})
    digest, size = hashlib.sha256(), 0
    temporary = path.with_suffix(path.suffix + ".part")
    try:
        with urllib.request.urlopen(request, timeout=90) as response, temporary.open("wb") as output:
            while block := response.read(1024 * 1024):
                size += len(block)
                if size > limit:
                    raise ValueError("Download exceeds configured size limit")
                digest.update(block)
                output.write(block)
        temporary.replace(path)
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
    print(f"Downloaded {path.name}: {size / 1024**2:.1f} MiB", flush=True)
    return digest.hexdigest()


def extract_model(archive: str, filename: str, directory: Path) -> dict:
    url = BASE + archive
    with tempfile.TemporaryDirectory(dir=directory) as scratch:
        zip_path = Path(scratch) / "model.zip"
        try:
            archive_hash = download(url, zip_path)
        except Exception:
            # Official RTMLib maintainer's published mirror of OpenMMLab assets.
            url = f"https://huggingface.co/Tau-J/RTMPose/resolve/main/{archive}"
            archive_hash = download(url, zip_path)
        expected = ARCHIVE_SHA256.get(archive)
        if expected and archive_hash != expected:
            raise ValueError(f"Archive hash mismatch for {archive}: got {archive_hash}")
        with zipfile.ZipFile(zip_path) as bundle:
            members = [m for m in bundle.infolist() if m.filename.endswith(".onnx")]
            if len(members) != 1 or members[0].file_size > 300 * 1024 * 1024:
                raise ValueError("Expected exactly one bounded ONNX model in archive")
            target, partial = directory / filename, directory / (filename + ".part")
            with bundle.open(members[0]) as source, partial.open("wb") as destination:
                shutil.copyfileobj(source, destination)
            partial.replace(target)  # an interrupted extraction never leaves a truncated model under the real name
        return {"file": filename, "source": url, "archive_sha256": archive_hash,
                "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}


def ensure_model(archive: str, filename: str, directory: Path, known: dict | None) -> dict:
    """Reuse an installed file whose hash matches its manifest record (or the pinned ONNX hash); download otherwise."""
    path = directory / filename
    recorded = known if known and known.get("file") == filename and known.get("sha256") else None
    expected = recorded["sha256"] if recorded else ONNX_SHA256.get(filename)
    if path.is_file() and expected:
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"{filename} differs from its expected hash; delete it and run this script again")
        return dict(recorded) if recorded else {"file": filename, "source": BASE + archive, "sha256": expected}
    return extract_model(archive, filename, directory)  # missing, or a file nothing vouches for


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, default=ROOT / "models")
    parser.add_argument("--pose", choices=sorted(POSES), help=f"Active pose model (default: keep the current one, else {DEFAULT_POSE})")
    parser.add_argument("--all-poses", action="store_true", help="Also install every pose candidate (for compare_pose_models.py)")
    parser.add_argument("--with-3d", action="store_true", help="Also download CC BY-NC VideoPose3D checkpoint and its official model definition")
    args = parser.parse_args()
    directory = args.model_dir.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    manifest_path = directory / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.is_file() else {}
    archive, filename, kind, size, label = DETECTOR
    manifest["detector"] = {**ensure_model(archive, filename, directory, manifest.get("detector")), "kind": kind, "input_size": size, "label": label}
    models = manifest.get("pose_models", {})
    current, legacy = manifest.get("pose", {}), None
    if current and not current.get("name"):  # manifest written before pose_models existed
        legacy = next((name for name, spec in POSES.items() if spec[1] == current.get("file")), None)
        if legacy:
            _, _, skeleton, _, label = POSES[legacy]
            models.setdefault(legacy, {**current, "name": legacy, "label": label, "skeleton": skeleton})
    active = args.pose or current.get("name") or legacy or DEFAULT_POSE
    for name in sorted(POSES) if args.all_poses else [active]:
        archive, filename, skeleton, size, label = POSES[name]
        models[name] = {**ensure_model(archive, filename, directory, models.get(name)), "kind": "RTMPose", "input_size": size,
                        "skeleton": skeleton, "label": label, "name": name}
    manifest["pose_models"] = models
    manifest["pose"] = dict(models[active])
    manifest["version"] = f"{manifest['detector']['label']}+{manifest['pose']['label']}"
    manifest["notice"] = "Public pretrained detector/pose/3D models. The joint count path uses the team's trained ST-GCN/TCN phase model (manifest action)."
    licenses = directory / "licenses"
    licenses.mkdir(exist_ok=True)
    for name, url in SOURCES.items():
        if not (licenses / name).is_file():
            download(url, licenses / name, 100_000)
    if args.with_3d:
        vendor = directory / "videopose3d"
        vendor.mkdir(exist_ok=True)
        records = {}
        for name, url in {
            "pretrained_h36m_detectron_coco.bin": CHECKPOINT,
            "model.py": "https://raw.githubusercontent.com/facebookresearch/VideoPose3D/main/common/model.py",
            "LICENSE": "https://raw.githubusercontent.com/facebookresearch/VideoPose3D/main/LICENSE",
            "INFERENCE.md": "https://raw.githubusercontent.com/facebookresearch/VideoPose3D/main/INFERENCE.md",
        }.items():
            path = vendor / name
            digest = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else download(url, path)
            records[name] = {"source": url, "sha256": digest}
        manifest["pose3d"] = {"kind": "VideoPose3D", "license": "CC-BY-NC-4.0", "files": records,
                              "input_skeleton": "COCO17", "output_skeleton": "Human3.6M17", "receptive_field": 243}
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Model manifest written (active pose model: {active}). Start/retry the backend to load local weights.", flush=True)


if __name__ == "__main__":
    main()
