// 완전 오프라인판 download, attached to the public repository's GitHub release (v0.1.0, 2026-12-07; files must stay under 2 GiB).
// Update all fields together when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-0.1.0-202612070056.zip',
 file:'MotionLabOffline-0.1.0-202612070056.zip',
 build:'0.1.0+202612070056-offline',
 bytes:326_944_015,
 sha256:'f36387deec7a2ef702624b4e38ac24a38b3506af65dc33dfb3fe6d40ce3d2ac7',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://github.com/wskang253/motionlab/releases/download/v0.1.0/MotionLabOffline-CUDA-0.1.0-202612070059.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202612070059.zip',
 build:'0.1.0+202612070059-offline-cuda',
 bytes:2_135_933_718,
 sha256:'e56cb12bd3966b7c121ac2fc08dc55139a1e646d3015462af6883ee8f00997f4',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
/** Public download section, linked from the offline app's footer (2026-12-07). Only opens when the user clicks it:
 * the offline app itself never checks for updates or sends anything. */
export const DOWNLOAD_PAGE='https://motionlab-pearl.vercel.app/#download';
