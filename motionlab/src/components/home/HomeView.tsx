'use client';
import {Camera,CalendarDays,ChartColumn,Clock3,Dumbbell,FileVideo,Upload} from 'lucide-react';
import {formatTime,type Session} from '../../lib/types';
import {OFFLINE} from '../../lib/build';
import {useAuth} from '../../lib/auth';
import {PageHeader,SectionHeader} from '../ui/PageHeader';
import {ActionCard} from '../ui/ActionCard';
import {HelpLink} from '../ui/HelpLink';
import {SessionRows} from './History';
import {WeekSummary} from './WeekSummary';
import {ServerBanner,serverTone,type ServerInfo} from './ServerStatus';
import type {View} from './route';

type Props={status:ServerInfo|null;sessions:Session[];loading:boolean;onNavigate:(v:View)=>void;onOpenSession:(s:Session)=>void;onRetry:()=>void};

export function HomeView({status,sessions,loading,onNavigate,onOpenSession,onRetry}:Props){
 const offline=serverTone(status)==='offline';
 const {user,loading:authLoading}=useAuth();
 const completed=sessions.filter(s=>s.status==='completed');
 const totalReps=completed.reduce((n,s)=>n+(s.rep_count||0),0);
 const totalDuration=completed.reduce((n,s)=>n+(s.duration_seconds||0),0);
 return <div className="home-dashboard">
  <PageHeader eyebrow={OFFLINE?'이 PC의 운동 공간':'MotionLab'}
   title={user?'오늘의 움직임을 기록해 볼까요?':'움직임을 이해하고, 다음 운동을 더 잘.'}
   description="운동 영상을 분석하고, 이전 기록과 비교해 보세요. 작은 변화도 놓치지 않도록."
   actions={!OFFLINE?<button type="button" className="button button-light" onClick={()=>onNavigate('guide')}>오프라인판 안내</button>:undefined}/>
  <section className="home-start" aria-label="운동 분석 시작">
   <ActionCard primary icon={Upload} title="영상 분석하기" description="촬영한 영상에서 횟수와 움직임 확인" onClick={()=>onNavigate('upload')} disabled={offline}/>
   <ActionCard icon={Camera} title="실시간 웹캠" description="운동하면서 골격과 추정 횟수 확인" onClick={()=>onNavigate('live')} disabled={offline}/>
  </section>
  <ServerBanner status={status} onRetry={onRetry} hideWhenReady/>
  <div className="home-context"><span>스쿼트 · 벤치프레스 · 데드리프트</span><HelpLink section="upload" topic="upload-limits" label="촬영·분석 이용 안내"/></div>
  <WeekSummary offline={offline} refreshKey={`${completed.length}:${completed[0]?.id??''}`} onNavigate={onNavigate}/>
  <section className="panel recent-panel" aria-label="최근 분석한 영상">
   <SectionHeader title="최근 분석" description="분석한 영상을 다시 보고, 변화를 확인하세요." actions={<button type="button" className="text-button" onClick={()=>onNavigate('records')}>전체 기록 보기</button>}/>
   {completed.length>0&&<dl className="mini-stats">
    <div><dt><FileVideo size={16} aria-hidden="true"/>완료한 분석</dt><dd>{completed.length}<small>개</small></dd></div>
    <div><dt><Dumbbell size={16} aria-hidden="true"/>추정 반복 합계</dt><dd>{totalReps}<small>회</small></dd></div>
    <div><dt><Clock3 size={16} aria-hidden="true"/>분석한 영상 시간</dt><dd>{formatTime(totalDuration)}</dd></div>
   </dl>}
   {loading?<div className="skeleton-lines" aria-label="기록 불러오는 중"><i/><i/><i/></div>
    :sessions.length?<SessionRows sessions={sessions.slice(0,4)} onOpen={onOpenSession}/>
    :<div className="empty-records"><span aria-hidden="true"><FileVideo size={28}/></span><h3>{offline?'기록을 불러올 수 없어요':'첫 운동 영상을 남겨 보세요'}</h3><p>{offline?'분석 연결을 확인한 뒤 다시 시도해 주세요.':'분석이 끝나면 횟수와 움직임을 여기서 다시 볼 수 있어요.'}</p>{!offline&&<button type="button" className="button button-dark" onClick={()=>onNavigate('upload')}>영상 선택하러 가기</button>}</div>}
  </section>
  <section className="home-shortcuts" aria-label="기록 살펴보기">
   <ActionCard icon={CalendarDays} title="운동 기록" description="달력에 운동을 남기고 꾸준히 이어가요" onClick={()=>onNavigate('records')}/>
   <ActionCard icon={ChartColumn} title="나의 운동 통계" description="운동량과 종목별 변화를 한눈에 봐요" onClick={()=>onNavigate('stats')}/>
  </section>
  {!authLoading&&<p className="home-privacy">{OFFLINE?'영상과 기록은 이 PC에 저장돼요.':user?'올린 영상은 공개되지 않고 내 계정에 연결돼요.':'올린 영상은 공개되지 않고 이 브라우저의 기록에 연결돼요.'} 분석값은 추정값이며 자세 진단이나 점수가 아니에요.</p>}
 </div>;
}
