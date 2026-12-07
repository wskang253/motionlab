// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-07 evening; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612072148.zip',
 file:'MotionLabOffline-0.1.0-202612072148.zip',
 build:'0.1.0+202612072148-offline',
 bytes:326_972_810,
 sha256:'ee4b50d693ce07d09910d766558ef0a94db956783e3d3295c579089c6d466fb3',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612072153.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612072153.zip',
 build:'0.1.0+202612072153-offline-cuda',
 bytes:2_135_963_634,
 sha256:'2825296aada8b3b65e240e3c08d6621f57c864bd9b3d261488b3bf29aa41d066',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
/** Public download section, linked from the offline app's footer (2026-12-07). Only opens when the user clicks it:
 * the offline app itself never checks for updates or sends anything. */
export const DOWNLOAD_PAGE='https://motionlab-pearl.vercel.app/#download';
