/** Single-video result player (ResultViewer): pure helpers so the clock and repetition-segment rules are testable without a DOM. */

/** A repetition being played on its own: `loop` jumps back to `start` at `end`, otherwise playback stops there. */
export type PlaySegment={index:number;start:number;end:number;loop:boolean};

/** One step of the frame buttons: one analysed frame (the server samples about 10 fps), not one video frame. */
export const stepSeconds=(fps:number|null|undefined)=>1/(fps&&Number.isFinite(fps)&&fps>0?fps:10);

/** Seek target kept inside the video; an unknown duration (0, NaN) only clamps at 0. */
export function clampTime(time:number,duration:number):number{
 const t=Number.isFinite(time)?Math.max(0,time):0;
 return duration>0&&Number.isFinite(duration)?Math.min(t,duration):t;
}

/** What the player does when the clock reaches `time` while a segment plays: keep going, restart it (loop) or stop at its end. */
export function segmentStep(time:number,segment:PlaySegment|null):'continue'|'restart'|'stop'{
 if(!segment||segment.end-segment.start<=.05||time<segment.end)return 'continue';
 return segment.loop?'restart':'stop';
}

/** A user seek outside the playing segment ends it instead of being pulled back. */
export const leavesSegment=(time:number,segment:PlaySegment|null)=>!!segment&&(time<segment.start-.01||time>segment.end+.01);
