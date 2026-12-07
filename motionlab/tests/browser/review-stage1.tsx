import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {VoiceFeedback} from '../../src/components/training/VoiceFeedback';
import {PlateHeader,PlateReferencePicker} from '../../src/components/plate/PlatePanels';
import {PlateAiFeedback} from '../../src/components/plate/PlateAiFeedback';
import {PersonPicker} from '../../src/components/PersonPicker';
import {DEFAULT_PLATE} from '../../src/components/plate/PlateFields';
import {voiceComparison} from '../../src/lib/followVoice';
import type {FollowDiff} from '../../src/lib/follow';
import type {ExerciseDetection,PersonSelection,PlateAnalysis,PoseFrame} from '../../src/lib/types';

const voiceRoot=createRoot(document.getElementById('voice')!),headerRoot=createRoot(document.getElementById('header')!);
const tracked:PoseFrame={time:0,keypoints:[],angles:{},phase:'ready',rep_count:0,quality:1,tracking_reason:'tracked',target:{state:'locked'},camera:{state:'ok'}};
const similar:FollowDiff={key:'hip',label:'고관절',mine:150,ref:150,diff:0,state:'similar',hint:'비슷해요'};
const different:FollowDiff={...similar,diff:20,state:'different',hint:'고관절을 더 굽혀 보세요'};

function renderVoice(state:'different'|'similar'|'paused'|'ended'|'missing'|'searching'|'off'){
 const unavailable=['paused','ended','missing','searching'].includes(state);
 const frame={...tracked,...(state==='missing'?{tracking_reason:'no_pose'}:state==='searching'?{target:{state:'searching' as const,hold:0,required:2,leader:null,candidates:[]}}:{})};
 const comparison=voiceComparison(unavailable?[]:[state==='different'?different:similar],!unavailable);
 flushSync(()=>voiceRoot.render(<VoiceFeedback frame={frame} active={state!=='off'} exercise="squat" follow comparison={comparison}/>));
}
const plate=(count:number)=>({repetitions:Array.from({length:count},(_,i)=>({n:i+1,rom_cm:20,down:1,up:1,velocity_m_s:.2})),tracking_ratio:1,geometry:{angle_reliable:false}} as PlateAnalysis);
function renderHeader(mine:number,reference:number,joints:number,refJoints:number,detection:ExerciseDetection|null=null){
 flushSync(()=>headerRoot.render(<PlateHeader exercise="squat" plate={plate(mine)} other={reference>=0?plate(reference):undefined} jointAdded={joints} refJointAdded={refJoints} detection={detection}/>));
}
/** Upload person choice (2026-12-07): with plate_near the server put the person at the plate first; without, largest first. */
function renderPicker(atPlate:boolean,real?:{selection:PersonSelection;videoUrl:string}){
 const near={box:[.2,.3,.4,.9],area:.62,largest:false,...(atPlate?{plate_near:true}:{})},large={box:[.55,.1,.95,.95],area:1,largest:true};
 const selection:PersonSelection=real?.selection??{time:.5,width:1280,height:720,scanned_frames:2,candidates:atPlate?[near,large]:[large,near],...(atPlate?{plate:{box:[.15,.6,.25,.8],score:.9}}:{})};
 flushSync(()=>headerRoot.render(<PersonPicker key={String(atPlate)+(real?.videoUrl??'')} kind="session" id="synthetic" videoUrl={real?.videoUrl??''} selection={selection} onChosen={()=>{}}/>));
}
/** RV-10: the connected record was analysed as another exercise, so the reference panel explains and nothing is compared. */
function renderCrossed(){
 flushSync(()=>headerRoot.render(<PlateReferencePicker referenceId={null} choices={[]} linked={null} hasPlateRef={false} options={DEFAULT_PLATE} onOptions={()=>{}} uploading={null} error="" onLink={()=>{}} onUpload={()=>{}} onAbort={()=>{}} onRetry={()=>{}} onChosen={()=>{}} crossed={{other:'deadlift',mine:'squat'}}/>));
}
/** `env`: the unreadable saved file sits next to a key set before start (review 12-07: that key is not "저장된 키"). */
function renderKeyPanel(env=false){
 document.getElementById('key-panel')?.remove();
 const element=document.createElement('div');element.id='key-panel';document.body.append(element);
 window.fetch=async input=>{
  const url=String(input);
  if(url.includes('/api/ai-key'))return Response.json({source:env?'env':null,saved:true,hint:env?'…abcd':null,editable:true,warning:'저장된 API 키를 이 Windows 사용자에서 읽을 수 없어요. 키를 다시 입력해 주세요.'});
  if(url.includes('/plate-feedback'))return Response.json({status:'ready',model:'test',message:'키를 확인해 주세요',configured:false,can_generate:false,retry_after_s:0,cards:[],limitations:[]});
  throw new Error('Unexpected fixture request');
 };
 flushSync(()=>createRoot(element).render(<PlateAiFeedback sessionId="synthetic" refKey="" hasRef={false} onFinding={()=>{}} onSeek={()=>{}}/>));
}
declare global {interface Window {review:{renderVoice:typeof renderVoice;renderHeader:typeof renderHeader;renderKeyPanel:typeof renderKeyPanel;renderPicker:typeof renderPicker;renderCrossed:typeof renderCrossed}}}
window.review={renderVoice,renderHeader,renderKeyPanel,renderPicker,renderCrossed};
renderVoice('similar');
