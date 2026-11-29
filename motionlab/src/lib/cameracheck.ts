import type {CameraIssue,Exercise,LiveCamera,PoseFrame} from './types';

/** Live camera-angle check (CONTRACT.md · live camera). After the exerciser is chosen the server counts nothing until the
 * exercise's start pose has been read correctly for `required` s; bench press and deadlift only from nearly the side (about 35°).
 * Pure helpers: the state comes from the server, nothing here judges a pose. */
const START:Record<Exercise,string>={squat:'똑바로 서 주세요',bench_press:'바를 든 채 팔을 펴 주세요',deadlift:'바 앞에서 준비 자세를 잡아 주세요'};
const JOINTS:Record<Exercise,string>={squat:'머리부터 발목까지',bench_press:'어깨·팔꿈치·손목·엉덩이가',deadlift:'어깨부터 무릎·손목까지'};
const ANGLE:Record<Exercise,string>={squat:'무릎',bench_press:'팔꿈치',deadlift:'엉덩이'};
/** Overlay texts while the camera angle is being checked, by the (stabilised) reason for the current frames. */
export function liveCameraCopy(exercise:Exercise,camera:Pick<LiveCamera,'issue'>|null|undefined):{title:string;detail:string}{
 const ex=START[exercise]?exercise:'squat',issue:CameraIssue|null|undefined=camera?.issue;
 switch(issue){
  case 'no_person':return {title:'운동자가 잘 보이지 않아요',detail:'카메라 앞으로 돌아와 주세요.'};
  case 'joints_hidden':return {title:`${JOINTS[ex]} 화면에 보이게 해 주세요`,detail:'카메라를 조금 멀리 두거나 높이를 바꿔 주세요.'};
  case 'front_view':return ex==='bench_press'
   ?{title:'벤치 바로 옆에서 찍어 주세요',detail:'머리 쪽·발 쪽으로 35도쯤 넘게 돌아가면 팔꿈치 각도가 실제와 다르게 보여 횟수를 셀 수 없어요.'}
   :{title:'몸의 옆면이 보이게 카메라를 옮겨 주세요',detail:`정면이나 35도쯤 넘게 비스듬한 방향에서는 ${ANGLE[ex]} 각도가 실제와 다르게 보여 횟수를 셀 수 없어요.`};
  case 'bent_arms':return {title:'팔을 끝까지 펴 주세요',detail:'펴고 있는데도 계속 보이면 카메라를 벤치 바로 옆으로 옮겨 주세요. 비스듬하면 편 팔도 굽어 보여요.'};
  case 'not_start_pose':return {title:START[ex],detail:`시작 자세의 ${ANGLE[ex]} 각도가 제대로 보이면 1초 뒤 횟수를 세기 시작해요.`};
  default:return {title:'좋아요, 그대로 유지해 주세요',detail:`${ANGLE[ex]} 각도가 잘 보여요. 곧 횟수를 세기 시작해요.`};
 }
}
/** The reason shown on screen changes only after the server has reported the same new one for `delay` s, so a borderline
 * camera does not make the text flip every frame. While a hold is running the frame counts as good (null). */
export type IssueState={shown:CameraIssue|null;pending:CameraIssue|null;since:number};
export const ISSUE_DELAY=.5;
export function stableIssue(prev:IssueState|null,camera:Pick<LiveCamera,'issue'|'hold'>,time:number,delay=ISSUE_DELAY):IssueState{
 const issue=Number(camera.hold)>0?null:camera.issue??null;
 if(!prev||issue===prev.shown)return {shown:issue,pending:issue,since:time};
 if(issue!==prev.pending)return {...prev,pending:issue,since:time};
 return time-prev.since>=delay?{shown:issue,pending:issue,since:time}:prev;
}
/** True while the server shows the exerciser but holds counting back for the camera-angle check. */
export const isCameraChecking=(frame:Pick<PoseFrame,'camera'>|null|undefined)=>frame?.camera?.state==='checking';
/** A frame that is being counted: exerciser chosen and the camera check passed (old backends send neither field). */
export const isCounting=(frame:Pick<PoseFrame,'target'|'camera'>|null|undefined)=>!!frame&&frame.target?.state!=='searching'&&frame.camera?.state!=='checking';
