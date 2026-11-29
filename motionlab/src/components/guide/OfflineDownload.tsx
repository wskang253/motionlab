'use client';
import {Download,ShieldAlert} from 'lucide-react';
import {OFFLINE_DOWNLOAD,OFFLINE_DOWNLOAD_CUDA,downloadSize} from '../../lib/downloads';

/** Online guide only: the 완전 오프라인판 zip (Windows). Plain link; the server sends it as an attachment. */
export function OfflineDownload(){
 const d=OFFLINE_DOWNLOAD;
 return <section id="guide-offline-download" className="gd-download panel" aria-labelledby="gd-download-title">
  <div className="gd-download-head"><div><span className="eyebrow">내려받기 · Windows</span><h2 id="gd-download-title" tabIndex={-1}>완전 오프라인판</h2>
   <p>인터넷·서버 없이 이 PC에서 영상 분석, 웹캠, 기록, 통계를 쓰는 프로그램이에요. 회원가입·로그인이 없고 기록은 이 PC에만 저장돼요.</p></div>
   <a className="button button-dark" href={d.url} download={d.file}><Download size={17} aria-hidden="true"/>내려받기 <small>zip · {downloadSize(d.bytes)}</small></a></div>
  <ol className="gd-download-steps">
   <li>zip 파일을 내려받아 마우스 오른쪽 버튼 → <b>압축 풀기</b>로 원하는 폴더에 풀어요. zip 안에서 바로 실행하면 동작하지 않아요.</li>
   <li>풀린 <b>MotionLabOffline</b> 폴더의 <b>MotionLabOffline.exe</b>를 실행해요. 잠시 뒤 브라우저에 http://127.0.0.1:47300 이 열려요.</li>
   <li>끝낼 때는 검은 창을 닫아요. 기록은 %LOCALAPPDATA%\MotionLabOffline\data 에 남아요.</li>
  </ol>
  <ul className="gd-download-notes">
   <li><ShieldAlert size={15} aria-hidden="true"/>서명되지 않은 프로그램이라 Windows가 &quot;PC 보호&quot; 경고를 띄우면 <b>추가 정보 → 실행</b>을 눌러요.</li>
   <li>Windows 10·11 64비트, 디스크 여유 약 1GB. 그래픽카드가 없어도 CPU로 분석해요.</li>
   <li>NVIDIA 그래픽카드(RTX 등)가 있으면 <a href={OFFLINE_DOWNLOAD_CUDA.url} download={OFFLINE_DOWNLOAD_CUDA.file}>NVIDIA CUDA판</a>(zip · {downloadSize(OFFLINE_DOWNLOAD_CUDA.bytes)}, 압축 해제 약 4.6GB)을 받을 수 있어요. 최신 NVIDIA 드라이버만 있으면 되고, 압축을 푼 뒤 GPU_확인.cmd로 GPU 사용 여부를 확인해요. 개발 PC에 NVIDIA GPU가 없어 실제 GPU 실행은 아직 확인 전이에요. 버전 {OFFLINE_DOWNLOAD_CUDA.build} · SHA-256 <code>{OFFLINE_DOWNLOAD_CUDA.sha256}</code></li>
   <li>온라인 사이트의 계정·기록과는 따로예요. 파일은 분석 서버에서 내려받아요. 서버가 꺼져 있으면(매일 자정 자동 종료, 다시 켤 때까지) 내려받을 수 없어요.</li>
   <li>VideoPose3D 모델은 CC BY-NC 4.0(비상업)이에요. 상업적으로 배포하지 마세요.</li>
   <li className="gd-download-hash">버전 {d.build} · SHA-256 <code>{d.sha256}</code></li>
  </ul>
 </section>;
}
