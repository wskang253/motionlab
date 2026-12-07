import {displayFrames} from './smoothing.ts';
export type Exercise = 'squat' | 'bench_press' | 'deadlift';
/** Upload choice: 'auto' (종목 자동 인식) stays on the record until the analysis recognises the exercise. */
export type ExerciseChoice = Exercise | 'auto';
/** Automatic recognition result: 'model' = team ST-GCN/TCN action head over the first seconds (probabilities per exercise),
  'linked' = followed the compared record's exercise. null when the user chose the exercise.
  Compared with a decided record (RV-10, 2026-12-07): `linked` is its exercise; a sure own answer that differs keeps the
  own exercise with linked_mismatch (the two are not compared); an unsure guess that was not used is model_exercise.
  recognition: 'failed' = too few frames of the person, 'unavailable' = no recognition model installed (review 12-07). */
export type ExerciseDetection = {exercise: Exercise; source: 'model' | 'linked'; probabilities?: Record<Exercise, number>;
  confident?: boolean; seconds?: number; frames?: number; model?: string;
  linked?: Exercise; linked_mismatch?: boolean; model_exercise?: Exercise; recognition?: 'failed' | 'unavailable'};
export type Session = {
  plate_options?: PlateOptions | null;
  id: string; title: string; exercise: ExerciseChoice; exercise_detection?: ExerciseDetection | null; input_type: 'upload' | 'webcam';
  status: 'queued' | 'processing' | 'needs_selection' | 'completed' | 'failed' | 'cancelled';
  progress: number; stage: string; created_at: string; duration_seconds: number;
  rep_count: number | null; error: string | null; quality: number | null; filename: string;
  /** 'local': analysed by the user's PC helper (내 PC 분석 도우미); generation guards late helper reports. */
  analyzer?: 'local' | null; generation?: number;
};
/** keypoints: COCO17 (17 × [x, y, conf], normalised 0..1) or [] when no pose. foot_keypoints: Halpe26 feet in the order
 * [left_big_toe, right_big_toe, left_small_toe, right_small_toe, left_heel, right_heel] — on every frame of a foot model
 * (6 entries, [] when no pose), absent in older COCO17-only analyses. */
export type PoseFrame = {
  tracking_reason?: string; time: number; keypoints: number[][]; phase: string; rep_count: number;
  angles: Record<string, number>; quality: number; keypoints3d?: number[][]; foot_keypoints?: number[][]; target?: LiveTarget;
  camera?: LiveCamera };
/** needs_selection (CONTRACT.md): the first seconds show several comparable people. Boxes are [x1,y1,x2,y2] normalised 0..1 of the
 * video. Candidates are sorted largest first, except that the person at a detected plate comes first (2026-12-07).
 * `area`: share of the largest box, rounded to 3 decimals. `largest`: the largest person (exactly one; absent in selections made
 * before the 12-07 review). `plate_near`: the person at the detected plate (offered first, preselected). */
export type PersonCandidate = { box: number[]; area: number; largest?: boolean; plate_near?: boolean };
export type PersonSelection = { time: number; width: number; height: number; scanned_frames: number; candidates: PersonCandidate[];
  plate?: { box: number[]; score: number } | null };
/** The person chosen by the owner (candidate index into the selection) and followed by the analysis. */
export type PersonTarget = { candidate: number; time: number; box: number[] };
/** Live exerciser choice: 'searching' until one person holds the start pose for `required` s (frame keypoints are [] meanwhile),
 * then 'locked'. candidates are normalised xyxy boxes of the camera frame (not mirrored); leader indexes them. Old backends omit it. */
export type LiveTarget = { state: 'searching' | 'locked'; hold?: number; required?: number; leader?: number | null;
  candidates?: number[][]; lost?: boolean; leader_keypoints?: number[][] };
/** Live camera-angle check after the exerciser is chosen: 'checking' (keypoints shown, nothing counted) until the start pose has
 * been read correctly for `required` s, then 'ok' for the rest of the session. Absent while choosing and from old backends. */
export type CameraIssue = 'no_person' | 'joints_hidden' | 'front_view' | 'bent_arms' | 'not_start_pose';
export type LiveCamera = { state: 'checking' | 'ok'; hold?: number; required?: number; issue?: CameraIssue | null };
export type Repetition = { index: number; start: number; end: number; phases: {name: string; start: number; end: number}[];
  duration: number; quality: number; metrics: Record<string, number>;
  /** Plate uploads since team-plate-motionlab-1.5.0: which count path completed this repetition (count_paths). */
  source?: 'plate'|'joint' };
/** Plate + pose path switch: plate repetitions while the plate is detected (+hold_s), joint repetitions elsewhere. */
export type CountPaths = { version: string; hold_s: number; plate_seen: [number, number][]; plate_reps: number;
  plate_counted: number; joint_added: number; plate_dropped: [number, number][];
  /** 1.1.0: joint repetitions ending after tail_until (last plate rep + max(2 s, 1.5 × median length)) are not counted. */
  tail_until?: number | null; joint_after_set?: [number, number][] };
export type Analysis = { schema_version: number; engine: string; model_version: string; rules_version: string;
  count_model?: {version:string;sha256?:string;action:Record<string,number>;rule_rep_count:number;rule_repetitions:Repetition[]} | null;
  plate?: PlateAnalysis;
  /** 'joint' when a plate upload found no plate repetition and kept the joint analysis (backend plate.joint_fallback). */
  count_source?: 'joint'|'plate';
  /** difference = recorded count − joint count. joint_added: repetitions the joint path added while the plate was not seen. */
  count_review?: {status:'consistent'|'mismatch';plate_count:number;joint_count:number;joint_added?:number;difference:number;message:string|null};
  count_paths?: CountPaths;
  plate_association?: {version:string;status:'supported'|'unverified';reason:string;message:string};
  pose_rep_count?:number;
  plate_fallback?: PlateFallback;
  exercise: Exercise; rep_count: number; duration_seconds: number; valid_frame_ratio: number; fps: number;
  frames: PoseFrame[]; repetitions: Repetition[]; feedback: string[];
  pose3d_status: 'ready' | 'unavailable' | 'processing'; pose3d_message: string | null;
  pose_skeleton?: 'COCO17' | 'Halpe26'; foot_skeleton?: 'Halpe26-feet' | null; target?: PersonTarget | null;
  analyzed_on?: { where: 'local-helper'; helper_version: string; providers: string[] } };
export type Reference = { id: string; title: string; exercise: ExerciseChoice; exercise_detection?: ExerciseDetection | null; status: Session['status'];
  plate_options?: PlateOptions | null;
  created_at: string; rep_count?: number; duration_seconds?: number; progress?:number; stage?:string; error?:string|null;
  analyzer?: 'local' | null; generation?: number };
export type Health = {status: string; model_ready: boolean; model_status: string; storage_mode: string; version: string; busy?: boolean;
  /** The running analysis is the caller's own record (server checks the owner cookie). */
  busy_mine?: boolean};
export const EXERCISES: {id: Exercise; name: string; en: string; guide: string}[] = [
  {id:'squat', name:'스쿼트', en:'SQUAT', guide:'측면이나 정면에서 전신과 무릎이 보이도록 촬영해 주세요.'},
  {id:'bench_press', name:'벤치프레스', en:'BENCH PRESS', guide:'벤치 바로 옆(약 35도 안)에서 어깨·팔꿈치·손목·엉덩이가 보이도록 촬영해 주세요. 머리 쪽·발 쪽에서는 팔꿈치 각도가 틀어져 보여요.'},
  {id:'deadlift', name:'데드리프트', en:'DEADLIFT', guide:'측면(약 35도 안)에서 어깨부터 발까지 전신을 담아 주세요.'},
];
export const exerciseName = (value: string) => value === 'auto' ? '종목 자동 인식' : EXERCISES.find(e => e.id === value)?.name ?? value;
/** The record's exercise once decided (chosen, or recognised by the analysis); 'squat' only stands in while 'auto' waits. */
export const decidedExercise = (value: ExerciseChoice): Exercise => value === 'auto' ? 'squat' : value;
export const statusName = (value: string) => ({queued:'분석 대기',processing:'분석 중',needs_selection:'운동자 선택 필요',completed:'분석 완료',failed:'분석 실패',cancelled:'취소됨'}[value] ?? value);
export const formatTime = (seconds: number = 0) => `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2,'0')}`;
export const formatDate = (date: string) => new Date(date).toLocaleDateString('ko-KR', {month:'long',day:'numeric',timeZone:'Asia/Seoul'});
/** Date + hour:minute so records from the same day stay distinguishable (U6). */
export const formatDateTime = (date: string) => { const d=new Date(date); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', {month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'}); };
export const inputTypeName = (value: string) => value === 'webcam' ? '웹캠 녹화' : '영상 업로드';
/** Frame at or before `time`, read through 흔들림 보정 (displayFrames) like every pose drawn on screen. */
export function nearestFrame(source: PoseFrame[], time: number) {
  const frames = displayFrames(source);
  if (!frames.length) return null;
  let low=0, high=frames.length-1;
  while (low < high) { const mid=Math.ceil((low+high)/2); if (frames[mid].time <= time) low=mid; else high=mid-1; }
  return frames[low];
}
export function phaseLabel(phase: string) {
  return ({complete:'반복 완료',ready:'준비',standing:'준비',top:'시작 자세',descending:'내려가는 중',down:'내려가는 중',bottom:'하단 전환',rising:'올라오는 중',ascending:'올라오는 중',up:'올라오는 중',lifting:'들어 올리는 중',lowering:'내려놓는 중',lockout:'몸통 펴기',unknown:'관절 확인 중',untracked:'관절 확인 중',invalid:'판정 보류'} as Record<string,string>)[phase] ?? phase;
}
/** Account (see CONTRACT.md · Auth). Anonymous browsers have no User; their records belong to the cookie owner until signup/login. */
export type User = { id: string; username: string; display_name: string; created_at: string };

export type PlateOptions={plate_mm:number;load_kg:number|null;height_cm:number|null};
export type PlateRep={n:number;set:number;start:number;far_in:number;far_out:number;back:number;rom_cm:number;down:number;pause:number;up:number;velocity_m_s:number|null;loss_pct:number|null;power_w:number|null;knots:[number[],number[]]};
export type PlateFrame={time:number;center:number[]|null;box:number[]|null;depth_cm:number|null;source:string|null};
/** Why a plate upload shows the joint count. low_plate_tracking (2026-11-13): squat whose plate was tracked in under 80%
 * of frames while the joint counter found more repetitions; plate_count is what the plate found. */
export type PlateFallback={reason:'no_plate'|'no_reps'|'person_selection'|'low_plate_tracking'; tracking_ratio:number|null; plate_count?:number};
export type PlateAnalysis={version:number;model_sha256:string;options:PlateOptions;width:number;height:number;tracking_ratio:number;frames:PlateFrame[];repetitions:PlateRep[];work_kj:number|null;geometry:{angle_deg:number;angle_reliable:boolean;distance_m:number}};
