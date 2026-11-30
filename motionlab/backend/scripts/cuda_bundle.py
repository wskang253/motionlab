"""Inventory and verify the NVIDIA runtime files bundled with the CUDA edition."""
from __future__ import annotations

import hashlib
import importlib.metadata as metadata
import json
from pathlib import Path
import shutil

PACKAGES = ('nvidia-cublas-cu12', 'nvidia-cuda-runtime-cu12', 'nvidia-cuda-nvrtc-cu12',
            'nvidia-cudnn-cu12', 'nvidia-cufft-cu12', 'nvidia-curand-cu12', 'nvidia-nvjitlink-cu12')
REQUIRED = ('cublas64_12.dll', 'cublasLt64_12.dll', 'cudart64_12.dll', 'cudnn64_9.dll',
            'cufft64_11.dll', 'curand64_10.dll', 'nvrtc64_120_0.dll', 'nvJitLink_120_0.dll')


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inventory():
    installed = {d.metadata['Name'].lower().replace('_', '-') for d in metadata.distributions()}
    if 'onnxruntime-gpu' not in installed or installed & {'onnxruntime', 'onnxruntime-directml'}:
        raise RuntimeError('Build CUDA in an isolated environment containing only onnxruntime-gpu')
    dlls, licenses, versions = {}, [], {}
    for package in ('onnxruntime-gpu', *PACKAGES):
        distribution = metadata.distribution(package)
        versions[package] = distribution.version
        package_licenses = []
        for relative in distribution.files or ():
            path = Path(distribution.locate_file(relative)).resolve()
            if not path.is_file():
                continue
            if package != 'onnxruntime-gpu' and path.suffix.lower() == '.dll':
                key = path.name.lower()
                if key in dlls and digest(dlls[key]) != digest(path):
                    raise RuntimeError(f'Conflicting runtime DLL: {path.name}')
                dlls[key] = path
            if 'license' in path.name.lower() or 'eula' in path.name.lower() or 'notice' in path.name.lower():
                package_licenses.append((package, path))
        if not package_licenses:
            raise RuntimeError(f'Missing redistribution license: {package}')
        licenses.extend(package_licenses)
    missing = [name for name in REQUIRED if name.lower() not in dlls]
    if missing:
        raise RuntimeError(f'Missing CUDA runtime DLLs: {missing}')
    if 'nvcuda.dll' in dlls:
        raise RuntimeError('The NVIDIA display driver must not be bundled')
    return dlls, licenses, versions


def drop_duplicate_copies(target):
    """Remove _internal/nvidia: PyInstaller's dependency scan copies some NVIDIA DLLs there as well (~1.2 GB).

    The app loads CUDA only from _internal/cuda (gpu_runtime.prepare_cuda), so the folder is removed only when every
    file in it is a byte-identical copy of a DLL in _internal/cuda; anything else stops the build.
    """
    internal = Path(target) / '_internal'
    extra = internal / 'nvidia'
    if not extra.is_dir():
        return 0
    removed = 0
    for path in (p for p in extra.rglob('*') if p.is_file()):
        twin = internal / 'cuda' / path.name
        if not twin.is_file() or digest(twin) != digest(path):
            raise RuntimeError(f'Unexpected file in _internal/nvidia: {path.relative_to(internal).as_posix()}')
        removed += path.stat().st_size
    shutil.rmtree(extra)
    return removed


def finalize(target, dlls, licenses, versions):
    target = Path(target)
    records = []
    for source in dlls.values():
        path = target / '_internal' / 'cuda' / source.name
        if not path.is_file() or digest(path) != digest(source):
            raise RuntimeError(f'CUDA DLL missing or changed in build: {source.name}')
        records.append(dict(path=path.relative_to(target).as_posix(), bytes=path.stat().st_size, sha256=digest(path)))
    for package, source in licenses:
        path = target / 'licenses' / 'cuda' / package / source.name
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, path)
    # VC++ files are collected by PyInstaller's dependency analysis, not downloaded ad hoc.
    present = {p.name.lower(): p for p in (target / '_internal').rglob('*.dll')}
    for name in ('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll',
                 'onnxruntime_providers_cuda.dll', 'onnxruntime_providers_shared.dll'):
        if name not in present:
            raise RuntimeError(f'Missing GPU/Microsoft runtime: {name}')
        path = present[name]
        records.append(dict(path=path.relative_to(target).as_posix(), bytes=path.stat().st_size, sha256=digest(path)))
    manifest = dict(edition='cuda', architecture='windows-x64', python='3.11', packages=versions,
                    driver_bundled=False, cuda_toolkit_required=False, gpu_hardware_verified=False, files=records)
    (target / 'gpu-runtime.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    return manifest


def verify(target):
    target = Path(target).resolve()
    manifest = json.loads((target / 'gpu-runtime.json').read_text(encoding='utf-8'))
    for record in manifest['files']:
        path = (target / record['path']).resolve()
        if not path.is_relative_to(target) or not path.is_file() or digest(path) != record['sha256']:
            raise RuntimeError('CUDA bundle integrity check failed')
    return manifest
