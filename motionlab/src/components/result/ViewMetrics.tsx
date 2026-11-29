'use client';
import {HelpLink} from '../ui/HelpLink';
import {useMemo,useState} from 'react';
import type {Analysis,PoseFrame} from '../../lib/types';
import {viewObservations,type CaptureView} from '../../lib/viewmetrics';
export function ViewMetrics({analysis,frame,aspect,label='내 영상'}:{analysis:Analysis;frame:PoseFrame|null;aspect:number;label?:string}){
 const [capture,setCapture]=useState<CaptureView>('unknown');
 const rows=useMemo(()=>viewObservations(frame,analysis.frames,analysis.repetitions,aspect,capture),[frame,analysis,aspect,capture]);
 return <section className="view-metrics"><h3>{label} · 촬영 방향별 관찰</h3><HelpLink section="result" topic="view-metrics" label="촬영 방향별 지표 해석"/><div className="cmp-seg" role="group" aria-label={`${label} 실제 촬영 방향`}>{([['front','정면 촬영'],['side','측면 촬영'],['back','후면 촬영']] as const).map(([v,l])=><button type="button" key={v} aria-pressed={capture===v} className={capture===v?'active':''} onClick={()=>setCapture(v)}>{l}</button>)}</div>
 {capture==='unknown'?<p className="metric-limits">촬영 방향을 선택하면 측정 가능한 지표를 표시합니다.</p>:<><div className="observation-grid">{rows.map(row=><div key={row.label}><span>{row.label}</span><strong>{row.value===null?'측정 불가':`${row.value.toFixed(1)}${row.unit}`}</strong><small>{row.note}</small></div>)}</div><p className="metric-limits">{capture==='side'?'척추 중립·허리 말림/과신전은 척추 분절 정보가 없어 판단할 수 없습니다. 몸통 기울기와 원본 영상을 함께 확인하세요.':capture==='back'?'척추 측만·등 근육 비대칭과 발 아치 붕괴·발목 회내/회외는 현재 관절점으로 판단할 수 없습니다. 어깨·골반 높이와 몸통 정렬만 참고하세요.':'무릎의 안쪽 편위는 화면상 위치입니다. 관절 내회전·부하·근육 사용 편차를 판정하지 않습니다.'} 가림·카메라 이동·비스듬한 촬영은 수치를 왜곡할 수 있습니다.</p></>}
 </section>;
}
