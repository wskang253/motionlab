// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-07 afternoon; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612071529.zip',
 file:'MotionLabOffline-0.1.0-202612071529.zip',
 build:'0.1.0+202612071529-offline',
 bytes:326_966_214,
 sha256:'91c187fb8648142d4e0b893e15a32495c0639930c39ef65a9df91f2e691aa26a',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612071535.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612071535.zip',
 build:'0.1.0+202612071535-offline-cuda',
 bytes:2_135_959_735,
 sha256:'108537929169236bd3206d09d1a743ecf475f3039cec7c1f3ef3e02f999770ae',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
/** Public download section, linked from the offline app's footer (2026-12-07). Only opens when the user clicks it:
 * the offline app itself never checks for updates or sends anything. */
export const DOWNLOAD_PAGE='https://motionlab-pearl.vercel.app/#download';
