// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-03; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612031515.zip',
 file:'MotionLabOffline-0.1.0-202612031515.zip',
 build:'0.1.0+202612031515-offline',
 bytes:326_930_269,
 sha256:'6989864d4bc768e2f203d94eef41511d7b35b2d70949ea644b83d3b92d8739ae',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612031518.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612031518.zip',
 build:'0.1.0+202612031518-offline-cuda',
 bytes:2_135_922_310,
 sha256:'8057fcbf1d53d0d4a9147c475f9070f03512c0e835b304f51c91854838fc02e3',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
