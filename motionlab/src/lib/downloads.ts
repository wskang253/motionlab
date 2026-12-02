// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-02; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612022209.zip',
 file:'MotionLabOffline-0.1.0-202612022209.zip',
 build:'0.1.0+202612022209-offline',
 bytes:326_926_697,
 sha256:'68a2ed1c0ae6957b0d1b161fe4f3a753566f4f6915b29262c4320ed12ac066b9',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612022211.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612022211.zip',
 build:'0.1.0+202612022211-offline-cuda',
 bytes:2_135_914_727,
 sha256:'372a23ef985f150e6527ad8f76ca5e50db961d0f93f6588421bf96f5b1cf8e57',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
