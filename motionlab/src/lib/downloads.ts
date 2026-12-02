// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-02; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612022339.zip',
 file:'MotionLabOffline-0.1.0-202612022339.zip',
 build:'0.1.0+202612022339-offline',
 bytes:326_926_040,
 sha256:'efa54ad49199c85cc16fff73149e947ede303be7d07fd44ccba967e5cc557a8c',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612022341.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612022341.zip',
 build:'0.1.0+202612022341-offline-cuda',
 bytes:2_135_917_779,
 sha256:'c160a8edabd89d0d788ef57a1a5ddfe99e9ecfb31150b4633d2098519d549db5',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
