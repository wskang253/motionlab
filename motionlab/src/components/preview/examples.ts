import type {Analysis,Exercise,Session} from '../../lib/types';
export type PreviewExample={file:File;analysis:Analysis;session:Session;video_url:string};
const examples=new Map<Exercise,Promise<PreviewExample>>();
/** Approved media and its saved analysis only. No user files, inference or camera input. */
export function previewExample(exercise:Exercise):Promise<PreviewExample>{
 if(!examples.has(exercise)){
  const task=Promise.all([fetch(`/demo/${exercise}.mp4`),fetch(`/app-preview-data/session-${exercise}.json`)]).then(async([video,result])=>{
   if(!video.ok||!result.ok)throw new Error('공개 예시 영상과 분석 결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
   const data=await result.json() as {session:Session;analysis:Analysis;video_url:string};
   if(data.analysis?.exercise!==exercise||!Array.isArray(data.analysis.frames)||!data.analysis.frames.length)throw new Error('이 예시의 관절 분석 결과가 준비되지 않았어요.');
   return {...data,file:new File([await video.blob()],`${exercise}.mp4`,{type:'video/mp4'})};
  }).catch(error=>{examples.delete(exercise);throw error;});
  examples.set(exercise,task);
 }
 return examples.get(exercise)!;
}
