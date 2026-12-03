// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-03; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612032057.zip',
 file:'MotionLabOffline-0.1.0-202612032057.zip',
 build:'0.1.0+202612032057-offline',
 bytes:326_933_920,
 sha256:'897c42a558da5c504e134fe9fb9ad6a983735f577734f5e9949d5c172fa0e334',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612032059.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612032059.zip',
 build:'0.1.0+202612032059-offline-cuda',
 bytes:2_135_925_521,
 sha256:'780dcfb5d0c8f6250ec27ad8d31cd611d27558049b68c8fa009782958142e5ef',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
