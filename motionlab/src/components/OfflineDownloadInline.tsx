'use client';
/* Upload form, online site only: "내 PC에서 분석" = the 완전 오프라인판 download (2026-11-08). The former 내 PC 분석
 * 도우미 (MotionLabHelper, browser ↔ 127.0.0.1 relay) was removed: analysis runs on the server or in the offline edition. */
import {Download,Cpu} from 'lucide-react';
import {OFFLINE_DOWNLOAD,downloadSize} from '../lib/downloads';

export function OfflineDownloadInline(){
 return <div className="analysis-place-download" role="group" aria-label="내 PC에서 분석">
  <div><strong><Cpu size={15} aria-hidden="true"/> 내 PC에서 분석</strong><p>완전 오프라인판을 내려받아 실행하면 인터넷 없이 이 PC에서 분석해요. 영상·기록은 이 PC에만 저장되고, 이 사이트의 계정·기록과는 따로예요.</p></div>
  <a className="button button-dark button-sm" href={OFFLINE_DOWNLOAD.url} download={OFFLINE_DOWNLOAD.file}><Download size={15} aria-hidden="true"/>오프라인판 내려받기 <small>Windows · zip {downloadSize(OFFLINE_DOWNLOAD.bytes)}</small></a>
  <a className="analysis-place-download-help" href="/?view=guide#guide-offline-download" target="_blank" rel="noreferrer">설치 방법<span className="sr-only"> (새 탭)</span></a>
 </div>;
}
