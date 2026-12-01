// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-01; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612012025.zip',
 file:'MotionLabOffline-0.1.0-202612012025.zip',
 build:'0.1.0+202612012025-offline',
 bytes:326_922_334,
 sha256:'238f3ee9c37ccb2cc28bf7b0f4c927d854ff149194b566cccf4869868d2d9011',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612012028.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612012028.zip',
 build:'0.1.0+202612012028-offline-cuda',
 bytes:2_135_915_808,
 sha256:'6b307330e9b677f047fe5997e8d5e6dcd858697aba80d1bf4ac636af7b3a10e5',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
