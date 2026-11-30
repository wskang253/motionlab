// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-11-30; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202611302030.zip',
 file:'MotionLabOffline-0.1.0-202611302030.zip',
 build:'0.1.0+202611302030-offline',
 bytes:326_919_574,
 sha256:'b4f3d5912f1037d8085413d39d32c3ccfafded682720c5287ff3c6249caf6cae',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202611302033.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202611302033.zip',
 build:'0.1.0+202611302033-offline-cuda',
 bytes:2_135_907_731,
 sha256:'a0acb236ef06d041af782f0503f882b0f897401d21533fe4f8382397056a146c',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
