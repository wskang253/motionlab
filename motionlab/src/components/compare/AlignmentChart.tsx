'use client';
import {useMemo,type MouseEvent} from 'react';
import type {DtwAlignment} from '../../lib/dtw';
import {phaseTitle} from '../../lib/comparison';
import type {Exercise} from '../../lib/types';
import {clampTo} from './shared';

const W=320,H=300,L=42,R=10,T=10,B=40,IW=W-L-R,IH=H-T-B;
/** x = my media time, y = expert media time. Cells: DTW local distance (darker = more similar shape); line: warping path. */
export function AlignmentChart({alignment,exercise,time,expertTime,live,onSeek,other='기준 동작'}:{other?:string;alignment:DtwAlignment;exercise:Exercise;time:number;expertTime:number;live:boolean;onSeek:(time:number)=>void}){
 const g=useMemo(()=>{
  const segs=alignment.segments;if(!segs.length)return null;
  const ms=Math.min(...segs.map(s=>s.mine.start)),me=Math.max(...segs.map(s=>s.mine.end)),es=Math.min(...segs.map(s=>s.expert.start)),ee=Math.max(...segs.map(s=>s.expert.end));
  const sx=(t:number)=>L+(me>ms?clampTo((t-ms)/(me-ms),0,1):0)*IW,sy=(e:number)=>T+IH-(ee>es?clampTo((e-es)/(ee-es),0,1):0)*IH;
  const {mine,expert,values}=alignment.matrix; // values[i][j]: i = my sample, j = expert sample (fixed by alignRepetitions)
  let max=0;values.forEach(row=>row.forEach(v=>{if(Number.isFinite(v)&&v>max)max=v;}));
  const edges=(ts:number[],lo:number,hi:number)=>ts.map((t,i)=>[i?(ts[i-1]+t)/2:lo,i<ts.length-1?(t+ts[i+1])/2:hi]);
  const xe=edges(mine,ms,me),ye=edges(expert,es,ee),cells:{x:number;y:number;w:number;h:number;o:number}[]=[];
  values.forEach((row,i)=>row?.forEach((v,j)=>{if(!Number.isFinite(v)||!xe[i]||!ye[j])return;const x0=sx(xe[i][0]),x1=sx(xe[i][1]),y0=sy(ye[j][1]),y1=sy(ye[j][0]);if(x1-x0<=0||y1-y0<=0)return;cells.push({x:x0,y:y0,w:x1-x0+.4,h:y1-y0+.4,o:max>0?.06+.7*(1-v/max)**1.6:.1});}));
  const path=segs.flatMap(s=>s.path).map(p=>`${sx(p.mine).toFixed(1)},${sy(p.expert).toFixed(1)}`).join(' ');
  const guides=segs.slice(1).map(s=>({x:sx(s.mine.start),y:sy(s.expert.start)}));
  const labels=segs.map(s=>({x:(sx(s.mine.start)+sx(s.mine.end))/2,w:sx(s.mine.end)-sx(s.mine.start),text:phaseTitle(exercise,s.phase)}));
  return {ms,me,es,ee,sx,sy,cells,path,guides,labels};
 },[alignment,exercise]);
 if(!g)return null;
 const inside=time>=g.ms&&time<=g.me,cx=g.sx(time),cy=g.sy(expertTime);
 const click=(e:MouseEvent<SVGSVGElement>)=>{const r=e.currentTarget.getBoundingClientRect();const px=(e.clientX-r.left)/r.width*W;onSeek(g.ms+clampTo((px-L)/IW,0,1)*(g.me-g.ms));};
 return <figure className="cmp-align"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`DTW 정렬 경로. 가로는 내 영상 시간, 세로는 ${other} 영상 시간입니다. 마우스로 클릭하면 해당 순간으로 이동하고, 키보드로는 재생 위치 슬라이더를 사용하세요.`} onClick={click}>
  <rect className="cmp-plot-bg" x={L} y={T} width={IW} height={IH}/>
  <g>{g.cells.map((c,i)=><rect key={i} className="cmp-heat" x={c.x} y={c.y} width={c.w} height={c.h} fillOpacity={c.o}/>)}</g>
  {g.guides.map((p,i)=><g key={i} className="cmp-guide"><line x1={p.x} x2={p.x} y1={T} y2={T+IH}/><line x1={L} x2={L+IW} y1={p.y} y2={p.y}/></g>)}
  <line className="cmp-diagonal" x1={L} y1={T+IH} x2={L+IW} y2={T}/>
  <polyline className="cmp-path halo" points={g.path}/><polyline className="cmp-path" points={g.path}/>
  {g.labels.map((l,i)=>l.w>34&&<text key={i} className="cmp-chart-label" x={l.x} y={T+13} textAnchor="middle">{l.text}</text>)}
  {inside&&<g className="cmp-cursor"><line className="halo" x1={cx} x2={cx} y1={T} y2={T+IH}/>{live&&<line className="halo" x1={L} x2={L+IW} y1={cy} y2={cy}/>}<line className="mine" x1={cx} x2={cx} y1={T} y2={T+IH}/>{live&&<><line className="expert" x1={L} x2={L+IW} y1={cy} y2={cy}/><circle cx={cx} cy={cy} r={4.5}/></>}</g>}
  <rect className="cmp-plot-frame" x={L} y={T} width={IW} height={IH}/>
  <text className="cmp-tick" x={L} y={T+IH+14} textAnchor="start">{g.ms.toFixed(1)}</text><text className="cmp-tick" x={L+IW} y={T+IH+14} textAnchor="end">{g.me.toFixed(1)}</text>
  <text className="cmp-tick" x={L-5} y={T+IH} textAnchor="end">{g.es.toFixed(1)}</text><text className="cmp-tick" x={L-5} y={T+8} textAnchor="end">{g.ee.toFixed(1)}</text>
  <text className="cmp-axis mine-ink" x={L+IW/2} y={H-6} textAnchor="middle">내 영상 시간(초) →</text>
  <text className="cmp-axis expert-ink" transform={`translate(12 ${T+IH/2}) rotate(-90)`} textAnchor="middle">{other} 영상 시간(초) →</text>
 </svg>
 <figcaption><span><i className="key-path"/>DTW 경로</span><span><i className="key-diag"/>같은 비율로 맞췄을 때</span><span><i className="key-heat"/>진할수록 모양이 비슷함</span></figcaption></figure>;
}
