// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-11-30; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202611301536.zip',
 file:'MotionLabOffline-0.1.0-202611301536.zip',
 build:'0.1.0+202611301536-offline',
 bytes:325_605_392,
 sha256:'59fd7d4267f9c8240ceeb43cd7c69890e0bd07345a985f122b69087580073060',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202611301539.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202611301539.zip',
 build:'0.1.0+202611301539-offline-cuda',
 bytes:2_134_596_501,
 sha256:'a316b53314421f9205370588e1ef2969c47ca5cf8f3fcde524cf576b75ed63f4',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
