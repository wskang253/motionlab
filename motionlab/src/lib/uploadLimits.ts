// What a browser may send as a video (one place for every upload screen; the server checks again in media.py).
// 2026-11-08: phone videos are often .MOV (iPhone default) or larger than 90MB, so the server now accepts them up to
// MAX_RAW_BYTES and converts them to H.264 MP4 (≤ 90MB stored). The offline edition without ffmpeg answers with a message.
export const MAX_RAW_MB=300;
export const MAX_RAW_BYTES=MAX_RAW_MB*1024*1024;
export const VIDEO_ACCEPT='.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime';
export const LIMIT_TEXT=`MP4·WebM·MOV / 최대 180초 · ${MAX_RAW_MB}MB`;

export const isVideoName=(name:string)=>/\.(mp4|webm|mov)$/i.test(name);
/** MOV, or anything over 90MB, is converted on the server; the browser may not preview MOV (HEVC) — that is fine. */
export const willConvert=(file:{name:string;size:number})=>/\.mov$/i.test(file.name)||file.size>90*1024*1024;

/** '' when the file may be sent, else the message to show. */
export function videoFileError(file:{name:string;size:number}):string{
 if(!isVideoName(file.name))return 'MP4·WebM·MOV 영상을 선택해 주세요.';
 if(file.size===0)return '빈 파일은 올릴 수 없어요.';
 if(file.size>MAX_RAW_BYTES)return `영상은 ${MAX_RAW_MB}MB 이하여야 해요. 휴대폰 카메라 설정에서 해상도를 1080p로 낮추거나 영상을 잘라 주세요.`;
 return '';
}
