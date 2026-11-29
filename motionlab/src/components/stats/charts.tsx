'use client';
import {useEffect,useMemo,useState} from 'react';
import {Bar,BarChart,CartesianGrid,Cell,LabelList,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis,type DotItemDotProps} from 'recharts';
import {PRIMARY_JOINT_NAME,dailySeries,defaultPeriod,strengthByPeriod,type Period,type RangeKey,dailySummary,exName,exerciseShare,formatNumber,longDate,presentExercises,shareSummary,strengthSeries,strengthSummary,trendSeries,trendSummary,weeklySummary,weeklyVolumeByExercise,type StatByExercise,type StatDaily,type StatEntry,type StatTrend,type StatsExercise,type TrendRow,type WeekRow} from '../../lib/stats';
import {ChartCard,ChartLegend,DataTable,ExercisePicker,Segmented,axisTick,compact,tooltip,type ChartColors} from './ChartCard';

const H=240,MARGIN={top:8,right:12,bottom:0,left:0};
const kg=(v:number,d=0)=>`${formatNumber(v,d)}kg`;
/** Picks the first exercise (fixed order) that has data, keeping the user's choice while it still has data. A page-level
 * exercise filter (`forced`) wins and hides the chart's own picker. */
function usePick(available:StatsExercise[],forced?:StatsExercise|null){
 const [picked,setPicked]=useState<StatsExercise|null>(null);
 const value=forced??(picked&&available.includes(picked)?picked:available[0]??'squat');
 return [value,setPicked] as const;
}
const PERIODS:{key:Period;label:string}[]=[{key:'day',label:'일별'},{key:'week',label:'주별'},{key:'month',label:'월별'}];
const PERIOD_NAME:Record<Period,string>={day:'날짜',week:'주',month:'월'};

export function WeeklyVolumeChart({entries,from,to,colors}:{entries:StatEntry[];from:string;to:string;colors:ChartColors}){
 const rows=useMemo(()=>weeklyVolumeByExercise(entries,from,to),[entries,from,to]);
 const shown=presentExercises(entries.filter(e=>(e.weight_kg??0)>0).map(e=>e.exercise));
 const empty=!rows.some(r=>r.total>0);
 const Tip=tooltip<WeekRow>(d=>({title:`${longDate(d.week_start)} 시작 주`,rows:[...shown.map(k=>({label:exName(k),value:kg(d[k]),color:colors.ex[k]})),{label:'합계',value:kg(d.total)}]}));
 return <ChartCard wide eyebrow="주간 볼륨" title="주간 볼륨" unit="kg" summary={weeklySummary(rows)} empty={empty} emptyText="무게가 기록된 운동이 없어요. 운동 기록에서 세트별 무게를 입력하면 볼륨이 계산돼요."
  table={<DataTable caption="주별 종목 볼륨(kg)" head={['주 시작일',...shown.map(exName),'합계']} rows={rows.filter(r=>r.total>0).map(r=>[longDate(r.week_start),...shown.map(k=>formatNumber(r[k])),formatNumber(r.total)])}/>}>
  <ChartLegend items={shown.map(k=>({label:exName(k),color:colors.ex[k]}))}/>
  <ResponsiveContainer width="100%" height={H}><BarChart data={rows} margin={MARGIN} barCategoryGap="18%">
   <CartesianGrid vertical={false} stroke={colors.grid}/>
   <XAxis dataKey="label" tick={axisTick(colors)} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={18}/>
   <YAxis tick={axisTick(colors)} tickLine={false} axisLine={false} width={46} tickFormatter={compact}/>
   <Tooltip content={Tip} cursor={{fill:colors.grid,opacity:.6}} isAnimationActive={false}/>
   {shown.map(k=><Bar key={k} dataKey={k} name={exName(k)} stackId="v" fill={colors.ex[k]} stroke={colors.paper} strokeWidth={1.5} maxBarSize={32} isAnimationActive={false}/>)}
  </BarChart></ResponsiveContainer>
 </ChartCard>;
}

export function DailyChart({daily,from,to,colors}:{daily:StatDaily[];from:string;to:string;colors:ChartColors}){
 const [metric,setMetric]=useState<'reps'|'volume_kg'>('reps');
 const rows=useMemo(()=>dailySeries(daily,from,to),[daily,from,to]);
 const unit=metric==='reps'?'회':'kg',name=metric==='reps'?'반복 수':'볼륨';
 const Tip=tooltip<(typeof rows)[number]>(d=>({title:longDate(d.date),rows:d.sets?[{label:'세트',value:`${d.sets}세트`},{label:'반복',value:`${formatNumber(d.reps)}회`},{label:'볼륨',value:kg(d.volume_kg)}]:[],note:d.sets?undefined:'운동 기록 없음'}));
 return <ChartCard eyebrow="일별" title={`일별 ${name}`} unit={unit} summary={dailySummary(rows,metric)} empty={!rows.some(r=>r[metric]>0)}
  actions={<Segmented label="표시할 값" value={metric} onChange={setMetric} options={[{key:'reps',label:'반복'},{key:'volume_kg',label:'볼륨'}]}/>}
  table={<DataTable caption={`운동한 날의 ${name}(${unit})`} head={['날짜','세트','반복(회)','볼륨(kg)']} rows={rows.filter(r=>r.sets>0).map(r=>[longDate(r.date),r.sets,formatNumber(r.reps),formatNumber(r.volume_kg)])}/>}>
  <ResponsiveContainer width="100%" height={H}><BarChart data={rows} margin={MARGIN} barCategoryGap={1}>
   <CartesianGrid vertical={false} stroke={colors.grid}/>
   <XAxis dataKey="label" tick={axisTick(colors)} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={28}/>
   <YAxis tick={axisTick(colors)} tickLine={false} axisLine={false} width={46} tickFormatter={compact} allowDecimals={false}/>
   <Tooltip content={Tip} cursor={{fill:colors.grid}} isAnimationActive={false}/>
   <Bar dataKey={metric} name={name} fill={colors.accent} maxBarSize={12} radius={[2,2,0,0]} isAnimationActive={false}/>
  </BarChart></ResponsiveContainer>
 </ChartCard>;
}

export function ShareChart({rows:source,colors}:{rows:StatByExercise[];colors:ChartColors}){
 const rows=useMemo(()=>exerciseShare(source),[source]);
 const Tip=tooltip<(typeof rows)[number]>(d=>({title:d.name,rows:[{label:'비중',value:`${formatNumber(d.share,1)}%`},{label:'세트',value:`${d.sets}세트`},{label:'운동한 날',value:`${d.days}일`}]}));
 return <ChartCard eyebrow="분포" title="종목 비중" unit="세트 %" summary={shareSummary(rows)} empty={!rows.length}
  table={<DataTable caption="종목별 세트 비중" head={['종목','비중(%)','세트','운동한 날']} rows={rows.map(r=>[r.name,formatNumber(r.share,1),r.sets,r.days])}/>}>
  <ResponsiveContainer width="100%" height={Math.max(120,rows.length*56+20)}><BarChart data={rows} layout="vertical" margin={{top:4,right:48,bottom:4,left:0}} barCategoryGap="28%">
   <XAxis type="number" domain={[0,100]} hide/>
   <YAxis type="category" dataKey="name" tick={axisTick(colors)} tickLine={false} axisLine={false} width={74}/>
   <Tooltip content={Tip} cursor={{fill:colors.grid,opacity:.6}} isAnimationActive={false}/>
   <Bar dataKey="share" name="비중" radius={[0,4,4,0]} maxBarSize={26} isAnimationActive={false}>
    {rows.map(r=><Cell key={r.exercise} fill={colors.ex[r.exercise]}/>)}
    <LabelList dataKey="share" position="right" formatter={(v:unknown)=>`${formatNumber(Number(v),1)}%`} style={{fill:colors.axis,fontSize:11}}/>
   </Bar>
  </BarChart></ResponsiveContainer>
 </ChartCard>;
}

/** Heaviest weight and Epley estimate per day, week or month (default by range: daily up to 12 weeks, weekly beyond). */
export function StrengthChart({entries,range,forced,colors}:{entries:StatEntry[];range:RangeKey;forced?:StatsExercise|null;colors:ChartColors}){
 const available=presentExercises(entries.filter(e=>(e.weight_kg??0)>0&&e.reps>0).map(e=>e.exercise));
 const [ex,setEx]=usePick(available,forced);
 const [period,setPeriod]=useState<Period>(()=>defaultPeriod(range));
 useEffect(()=>{setPeriod(defaultPeriod(range));},[range]);
 const daily=useMemo(()=>strengthSeries(entries,ex),[entries,ex]);
 const rows=useMemo(()=>strengthByPeriod(daily,period),[daily,period]);
 const color=colors.ex[ex],unitName=PERIOD_NAME[period];
 const dot=(hollowFor:'best'|'e1rm')=>(p:DotItemDotProps)=>{const d=p.payload as (typeof rows)[number];return <circle key={`${hollowFor}-${p.index}`} cx={p.cx} cy={p.cy} r={3.5} fill={d?.demo?colors.paper:color} stroke={color} strokeWidth={1.6}/>;};
 const when=(d:{date:string})=>period==='day'?longDate(d.date):period==='week'?`${longDate(d.date)} 시작 주`:`${d.date.slice(0,4)}년 ${Number(d.date.slice(5,7))}월`;
 const Tip=tooltip<(typeof rows)[number]>(d=>({title:`${when(d)} · ${exName(ex)}`,rows:[{label:'최고 무게',value:kg(d.best,1),color},{label:'추정 1RM',value:kg(d.e1rm,1)}],note:d.demo?'더미 기록 (실제 운동 아님)':d.demoExcluded?`${period==='day'?'같은 날':'이 기간의'} 더미 ${d.demoExcluded}건은 제외했어요`:undefined}));
 return <ChartCard wide eyebrow="근력" title="최고 무게 · 추정 1RM 추이" unit="kg" summary={available.length?strengthSummary(rows,ex,when)+(period==='day'?'':` ${unitName}마다 가장 높은 값을 한 점으로 보여 줘요.`):'무게가 기록된 운동이 없어요.'}
  empty={!rows.length} emptyText="무게와 반복을 입력한 운동 기록이 있어야 추이를 그릴 수 있어요."
  actions={<div className="stats-actions"><Segmented label="묶는 단위" value={period} onChange={setPeriod} options={PERIODS}/>{!forced&&<ExercisePicker value={ex} available={available} onChange={setEx} colors={colors}/>}</div>}
  table={<DataTable caption={`${exName(ex)} ${unitName}별 최고 무게와 추정 1RM(kg)`} head={[unitName,'최고 무게(kg)','추정 1RM(kg)','구분']} rows={rows.map(r=>[when(r),formatNumber(r.best,1),formatNumber(r.e1rm,1),r.demo?'더미':r.demoExcluded?`기록 (더미 ${r.demoExcluded}건 제외)`:'기록'])}/>}>
  <ChartLegend items={[{label:'최고 무게',color,kind:'line'},{label:'추정 1RM (Epley)',color,kind:'dash'},...(rows.some(r=>r.demo)?[{label:'더미 기록',color,kind:'hollow' as const}]:[])]}/>
  <ResponsiveContainer width="100%" height={H}><LineChart data={rows} margin={MARGIN}>
   <CartesianGrid vertical={false} stroke={colors.grid}/>
   <XAxis dataKey="label" tick={axisTick(colors)} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24}/>
   <YAxis tick={axisTick(colors)} tickLine={false} axisLine={false} width={46} domain={[(v:number)=>Math.max(0,Math.floor((v-5)/5)*5),(v:number)=>Math.ceil((v+5)/5)*5]} tickFormatter={compact}/>
   <Tooltip content={Tip} cursor={{stroke:colors.cursor}} isAnimationActive={false}/>
   <Line type="monotone" dataKey="e1rm" name="추정 1RM" stroke={color} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{r:4,stroke:colors.paper,strokeWidth:2}} isAnimationActive={false}/>
   <Line type="monotone" dataKey="best" name="최고 무게" stroke={color} strokeWidth={2} dot={rows.length<=40?dot('best'):false} activeDot={{r:5,stroke:colors.paper,strokeWidth:2}} isAnimationActive={false}/>
  </LineChart></ResponsiveContainer>
 </ChartCard>;
}

/** Tempo and range-of-motion trends from analysed videos (auto) and dummy entries; one chart per measure (never two y-axes). */
export function MovementChart({trends,forced,colors}:{trends:StatTrend[];forced?:StatsExercise|null;colors:ChartColors}){
 const available=presentExercises(trends.filter(t=>t.avg_rep_seconds!=null||t.min_angle!=null).map(t=>t.exercise));
 const [ex,setEx]=usePick(available,forced);
 const rows=useMemo(()=>trendSeries(trends,ex),[trends,ex]);
 const color=colors.ex[ex],joint=PRIMARY_JOINT_NAME[ex],hasDemo=rows.some(r=>r.demo),hasReal=rows.some(r=>!r.demo);
 const dot=(p:DotItemDotProps)=>{const d=p.payload as TrendRow|undefined;if(p.cy==null||!Number.isFinite(p.cy))return null;return <circle key={p.index} cx={p.cx} cy={p.cy} r={3.5} fill={d?.demo?colors.paper:color} stroke={color} strokeWidth={1.6}/>;};
 const Tip=tooltip<TrendRow>(d=>({title:`${longDate(d.date)} · ${exName(ex)}`,rows:[{label:'반복당 평균 시간',value:d.tempo==null?'—':`${formatNumber(d.tempo,2)}초`},{label:`최저 ${joint} 각도`,value:d.angle==null?'—':`${formatNumber(d.angle,0)}°`},{label:'추적 신뢰도',value:d.tracking==null?'—':`${Math.round(d.tracking*100)}%`}],
  note:d.demo?`더미 기록 (실제 분석 아님)${d.count>1?` · 더미 ${d.count}건 평균`:''}`:`영상 분석 추정값${d.count>1?` · 영상 ${d.count}개 평균`:''}${d.demoExcluded?` · 같은 날 더미 ${d.demoExcluded}건 제외`:''}`}));
 const small=(key:'tempo'|'angle',title:string,unit:string)=><figure className="stats-mini"><figcaption>{title} <small>({unit})</small></figcaption>
  <ResponsiveContainer width="100%" height={200}><LineChart data={rows} margin={MARGIN}>
   <CartesianGrid vertical={false} stroke={colors.grid}/>
   <XAxis dataKey="label" tick={axisTick(colors)} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24}/>
   <YAxis tick={axisTick(colors)} tickLine={false} axisLine={false} width={40} domain={key==='tempo'?[0,(v:number)=>Math.ceil(v+.5)]:[(v:number)=>Math.max(0,Math.floor((v-10)/10)*10),(v:number)=>Math.min(180,Math.ceil((v+10)/10)*10)]} tickFormatter={(v:number)=>key==='tempo'?formatNumber(v,1):`${Math.round(v)}°`}/>
   <Tooltip content={Tip} cursor={{stroke:colors.cursor}} isAnimationActive={false}/>
   <Line type="monotone" dataKey={key} name={title} stroke={color} strokeWidth={2} connectNulls dot={rows.length<=60?dot:false} activeDot={{r:5,stroke:colors.paper,strokeWidth:2}} isAnimationActive={false}/>
  </LineChart></ResponsiveContainer></figure>;
 return <ChartCard wide eyebrow="동작" title="동작 추세 · 템포와 가동 범위" summary={available.length?`${trendSummary(rows,'tempo',ex)} ${trendSummary(rows,'angle',ex)}`:'분석한 영상이 아직 없어요. 영상을 분석하면 그날 운동 기록에 자동으로 추가되고 여기에 추세가 쌓여요.'}
  empty={!rows.length} emptyText="분석한 영상이 아직 없어요. 영상 분석이나 실시간 녹화를 마치면 자동으로 기록돼요."
  note="템포는 길수록 천천히 반복한 것이고, 최저 각도는 작을수록 더 깊이 굽힌 것이에요. 촬영 각도·거리에 따라 달라지는 2D 추정값이니 같은 조건에서 찍은 기록끼리 비교하세요."
  actions={forced?undefined:<ExercisePicker value={ex} available={available} onChange={setEx} colors={colors}/>}
  table={<DataTable caption={`${exName(ex)} 날짜별 템포·최저 ${joint} 각도`} head={['날짜','반복당 평균(초)',`최저 ${joint} 각도(°)`,'추적 신뢰도(%)','구분']} rows={rows.map(r=>[longDate(r.date),r.tempo==null?'—':formatNumber(r.tempo,2),r.angle==null?'—':formatNumber(r.angle,0),r.tracking==null?'—':Math.round(r.tracking*100),r.demo?'더미':r.demoExcluded?`영상 분석 (더미 ${r.demoExcluded}건 제외)`:'영상 분석'])}/>}>
  <ChartLegend items={[...(hasReal?[{label:'영상 분석(자동 기록)',color,kind:'dot' as const}]:[]),...(hasDemo?[{label:'더미 기록',color,kind:'hollow' as const}]:[])]}/>
  <div className="stats-mini-grid">{small('tempo','반복당 평균 시간','초')}{small('angle',`최저 ${joint} 각도`,'°, 2D 추정')}</div>
 </ChartCard>;
}
