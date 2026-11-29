// 완전 오프라인판 download, served by Caddy on the Azure VM (scripts/publish_offline_download.py). Update all fields together
// when a new zip is published; tests/downloads.test.ts checks their shape.
export const OFFLINE_DOWNLOAD={
 url:'https://motionlab-api.koreacentral.cloudapp.azure.com/downloads/MotionLabOffline-0.1.0-202611291954.zip',
 file:'MotionLabOffline-0.1.0-202611291954.zip',
 build:'0.1.0+202611291954-offline',
 bytes:325_599_104,
 sha256:'ab1645b63b460879f44996149aaf10b7efb54362a6048da320af3b5b04b27da7',
} as const;
/** NVIDIA CUDA edition (CUDA 12.9·cuDNN 9 bundled; the NVIDIA driver comes from the PC). Same app and data folder as above. */
export const OFFLINE_DOWNLOAD_CUDA={
 url:'https://motionlab-api.koreacentral.cloudapp.azure.com/downloads/MotionLabOffline-CUDA-0.1.0-202611292001.zip',
 file:'MotionLabOffline-CUDA-0.1.0-202611292001.zip',
 build:'0.1.0+202611292001-offline-cuda',
 bytes:2_995_197_650,
 sha256:'d0a5b46b0f231d5fce33e6a19bdaf95f78fb34f9ebb0319c8e069b51305450d6',
} as const;
export const downloadSize=(bytes:number)=>bytes>=1e9?`${(bytes/1e9).toFixed(1)}GB`:`${Math.round(bytes/1e6)}MB`;
