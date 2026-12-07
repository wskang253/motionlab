# Team plate pipeline

Source: user-provided capstone_exercise-plate-pipeline, https://github.com/junyoungking/capstone_exercise.git. Imported core and server/jobs.py on 2026-11-04. Import namespace adapted to app.plate_vendor; recognition and measurement rules retained. MotionLab uses pose=False here and its own RTMPose/VideoPose3D. Original sources and weights remain unchanged.

2026-11-06: llm_feedback/ copied from team-plate-feedback/source/plate_pipeline/server/llm_feedback (Codex, report-3). MotionLab changes: provider_payload drops `body` (height/segments never sent); FeedbackService adds per-owner daily cap (5, Asia/Seoul) and forget(session). Rules, prompt, schema and validation unchanged.

2026-12-07 (2): llm_feedback/provider.py delegates app-entered key persistence to MotionLab app/key_store.py (Windows current-user DPAPI, verified legacy migration, no plaintext fallback). Prompt/report/count rules unchanged.

2026-12-07: core/recog/track.py `PlateTracker._seed` searches corners in a crop around the plate mask instead of the whole frame (speed only; identical points and tracks on 4 dataset videos, 1,770 frames). Rules unchanged.

2026-11-06 (2): llm_feedback/service.py worker pool 1 -> 4 (CONCURRENCY) with one running generation per owner (OWNER_CONCURRENCY, code owner_busy; owner id kept in the state row, never returned by view). Each generation still holds its own budget reservation. MotionLab plate_report additionally calls core.geometry.pose3d.body_basis (unchanged) to orient VideoPose3D frames.
