/** Build identity (VCK §14-1): package.json version + deployment id, inlined at build time by next.config.ts. */
export const BUILD_ID=process.env.NEXT_PUBLIC_BUILD_ID??'dev';
export const APP_VERSION=BUILD_ID.split('+')[0];
/** A tab is stale when the server now serves a different build (never in dev, never on a malformed answer). */
export function isNewerBuild(current:string,served:unknown){return current!=='dev'&&typeof served==='string'&&/^[\w.+-]{1,80}$/.test(served)&&served!==current;}
/** Chunk errors after a deploy: the open tab asks for files of a build that no longer exists. */
export const isChunkError=(message:unknown)=>/ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module/i.test(String(message??''));
/** 완전 오프라인판 (scripts/build_offline.py): screens, analysis and records all on this PC (backend app/offline.py). */
export const OFFLINE=process.env.NEXT_PUBLIC_OFFLINE==='1';

/** Public, browser-only preview of the actual offline React application. */
export const APP_PREVIEW=process.env.NEXT_PUBLIC_APP_PREVIEW==='1';
