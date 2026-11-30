// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-11-30; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202611291954.zip',
 file:'MotionLabOffline-0.1.0-202611291954.zip',
 build:'0.1.0+202611291954-offline',
 bytes:325_599_104,
 sha256:'ab1645b63b460879f44996149aaf10b7efb54362a6048da320af3b5b04b27da7',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202611301255.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202611301255.zip',
 build:'0.1.0+202611301255-offline-cuda',
 bytes:2_134_590_622,
 sha256:'96182b01d65b2da655f746b1bbcbd9df0d474f49db645c8d0f7df436b5936d95',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
