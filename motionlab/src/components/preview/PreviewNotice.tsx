'use client';
import {api} from '../../lib/client';
import {Home} from 'lucide-react';
export function PreviewNotice(){
 return <aside className="app-preview-notice" aria-label="웹 체험 안내"><div><strong>오프라인 앱 · 웹 체험</strong><span>미리 분석한 실제 영상으로 조작해 보세요. 새 영상 추론·카메라 사용 없이, 체험 기록은 이 화면에만 남아요.</span></div><div className="app-preview-notice-actions"><a href="/#about" target="_top"><Home size={16} aria-hidden="true"/>제품 소개로</a><button type="button" onClick={async()=>{await api('/preview/reset',{method:'POST'});window.location.reload();}}>체험 초기화</button></div></aside>;
}
