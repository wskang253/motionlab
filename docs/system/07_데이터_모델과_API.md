# 데이터 모델과 API

- 문서 ID: SYS-07 · 버전: 3.5 · 최종 수정: 2026-12-07 · 작성: MotionLab 팀
- 목적: 저장 구조·요청 경로·응답 필드·소유권 요약.
- 관련 문서: [문서 안내](00_문서_안내_및_변경_절차.md), [수치·계산식](11_수치와_지표_계산식.md)

## 0. 실행 위치별 API 범위 (2026-11-25)

| 실행 위치 | 제공 범위 |
|---|---|
| 오프라인판(제품, 127.0.0.1:47300) | 아래 HTTP·WS·미디어 API 전부. 단 회원가입·로그인·로그아웃·계정 보안(§8)은 404, /api/auth/me는 고정 사용자 "이 PC"(§9) |
| 공개 웹(Vercel) | /version과 정적 화면만. /api/*는 410 OFFLINE_APP_REQUIRED(§10) |
| Azure API(기존) | 전체 API가 남아 있으나 웹에서 호출하지 않음. 이전 웹 데이터 보존용 |

## 1. 저장 위치

| 저장소 | 내용·현재 상태 |
|---|---|
| 오프라인판 %LOCALAPPDATA%\MotionLabOffline\data | 제품의 저장소. SQLite·videos·results·feedback·.offline-owner(고정 로컬 토큰). 영상 500개까지 보관. 앱 종료 후 검증 백업·새 폴더 복원으로 경로 재배치. DB의 영상·분석 경로는 절대 경로여서 단순 폴더 복사는 같은 절대 경로로 되돌릴 때만 사용. 백업에서 API 키 제외 |
| 브라우저 | (오프라인판) 테마·일부 화면 설정·녹화 임시 보관(IndexedDB). (웹) 저장 없음; 체험은 메모리 상태만 |
| Vercel | 웹 정적 화면·/version. 영상·결과·계정 저장 없음 |
| Azure /srv/motionlab/data | 2026-11-25까지의 웹 계정·기록 보존(웹에서 더 이상 접근하지 않음). /srv/motionlab/models 읽기 전용 모델 |
| 로컬 개발 | 기본 backend/data. 오프라인판·Azure 데이터와 별개 |
| 선택 어댑터 | PostgresStorage 코드만 존재; 운영 연결 없음 |

## 2. 테이블

| 테이블 | 주요 키·내용 |
|---|---|
| owners | id; 익명/계정 소유권 기준 |
| accounts | id, owner_id(unique), username(unique), display_name, password_hash |
| owner_tokens | token_hash, owner_id, created_at, last_used_at. 토큰 원문 저장 안 함 |
| owner_aliases | 이전 익명ID→병합된 owner, 생성 시각 |
| sessions | id, owner_id, kind(session/reference), exercise(squat·bench_press·deadlift, 자동 인식 대기 중에는 auto), exercise_detection(JSON, nullable: 자동 인식 결과), status, generation, 영상/결과 경로, request_key, 선택 인물, plate_options(JSON, nullable), pending_conversion(0/1), analyzer(폐기된 도우미 기록용) |
| session_references | session_id→reference_id. 기준 영상 또는 같은 소유자 세션 연결 |
| workout_entries | 날짜, 종목, sets, reps(세트당), weight_kg, duration_minutes, rpe, memo, session_id, source, metrics |
| training_documents | (owner_id,kind,id) 복합키; routine/draft/complete JSON·갱신시각 |
| training_video_links | session_id→entry_id(unique); 분석 자동 기록과 수동 세트 중복 방지 |
| account_recovery | owner_id PK/FK, code_hash(SHA-256), created_at. 복구 코드 원문 저장 안 함(서버 전용 기능) |
| garbage | 삭제 재시도 파일 경로 |
| app_meta | 일회성 마이그레이션·자동 기록 backfill 표식 |

AI 설명은 별도 {data}/feedback/feedback.sqlite3(§7). 원본: `motionlab/backend/app/storage.py`, `motionlab/backend/app/training.py`. SQLite WAL·외래키·busy_timeout=15000ms. 스키마를 바꾸면 이 문서를 함께 고침.

## 3. 핵심 JSON

| 객체 | 필드·의미 |
|---|---|
| Session | id/title/exercise/exercise_detection/input_type/status/progress/stage/created_at/duration_seconds/rep_count/error/quality/filename. exercise는 세 종목 또는 auto(인식 전). exercise_detection: 사용자가 고른 종목이면 null, 모델 인식이면 {exercise, source:model, probabilities{squat,bench_press,deadlift}, confident(최고 확률≥0.6, 스쿼트로 판정하면 ≥0.75; 2026-12-07 이전 기록은 0.6 기준 그대로), seconds, frames, model}, 비교 기록을 따랐으면 {exercise, source:linked}(2026-12-07 이전). 2026-12-07부터 비교로 연결된 기록의 종목이 정해져 있으면 linked(그 종목)를 더함: 같으면 모델 결과+linked, 확실하게 다르면 모델 결과+linked+linked_mismatch:true(두 기록을 비교하지 않음), 확실하지 않으면 {exercise:linked 종목, source:linked, linked, model_exercise, probabilities…}, 인식 실패(운동자 프레임 부족)면 {exercise, source:linked, linked, recognition:failed}, 인식 모델이 없으면 같은 형식에 recognition:unavailable(2026-12-07 재검토 보완). 그 밖의 오류(영상을 읽지 못함·관절 모델 파일 검사 실패)는 비교 연결이 있어도 그 원인으로 분석 실패. Reference도 같은 두 칸 |
| 상태 | queued, processing, needs_selection, completed, failed, cancelled |
| Selection | needs_selection일 때 selection{time, width, height, scanned_frames, candidates[{box(0~1 정규화 xyxy), area(가장 큰 후보 대비 비율, 소수 셋째 자리), largest(가장 큰 사람 한 명만 true, 2026-12-07 재검토 보완: 반올림으로 두 사람의 area가 모두 1이 될 수 있음), plate_near?:true}], plate?{box, score}}. 후보는 큰 순서이고, 2026-12-07부터 그 프레임에서 원판이 확실히 보이면 원판과 가장 가까운 사람이 첫 후보(plate_near)가 되며 plate에 그 원판 상자를 담음. 화면은 첫 후보를 미리 골라 두고 사용자가 확인. 기준값은 SYS-11. 이전 기록에는 plate_near·plate 없음, largest가 없는 기록은 area 1을 가장 큰 사람으로 표시 |
| Analysis | 관절 분석 schema_version=1, engine=rtmpose(원판 분석 v2는 §6), model_version, rules_version, exercise, duration_seconds, fps/source_fps, width/height, valid_frame_ratio, frames, repetitions, feedback, pose3d_status/message, tracking_diagnostics |
| Frame | time(초), keypoints(COCO17 [x,y,c]), foot_keypoints?(6점), keypoints3d?(H36M17 [x,y,z]), angles, phase, rep_count, quality, tracking_reason |
| Rep | index(1시작), start/end/duration(초), phases[], quality, metrics(min/max 각도, 스쿼트 min_hip_height) |
| WorkoutEntry | sets×reps가 총횟수; weight_kg/duration_minutes/rpe/session_id/metrics는 nullable. source=auto/manual/demo |
| Plan | exercise,weight,reps,sets |
| Training | id,started/ended/active(Unix ms),plan,sets[]. 세트: id,started,ended,rest(ms),exercise,weight,reps,video(session id 또는 null) |
| Routine | id,name,exercises(Plan[]) |
| 관절 횟수 모델 | analysis.count_model{version, sha256?(실제로 로드한 모델 지문, 이전 결과에는 없음), action(종목 확률, 참고용), rule_rep_count, rule_repetitions}. 반복 source=stgcn, 관절이 잡힌 프레임의 phase는 ready·lowering·rising. count_model이 없으면 규칙 카운터 결과(과거 분석 포함) |

숫자별 식·범위·결측은 [SYS-11](11_수치와_지표_계산식.md). 원판·AI 설명·오프라인 관련 필드는 아래 §6~§11.

## 4. HTTP API

| 메서드·경로 | 용도·권한 |
|---|---|
| GET /api/health, /api/config | 모델/서버 상태, direct_upload·업로드 한도·WSS 주소 |
| GET /api/sessions | 현재 owner의 내 분석 목록 |
| POST /api/sessions/upload | 로컬/프록시 경로 multipart(file,exercise,title,input_type). exercise는 세 종목 또는 auto(기준 영상 POST /api/references도 같음) |
| POST /api/uploads/ticket | 파일 정보·종목·종류·request_key로 단일 사용 업로드 URL 발급 |
| POST /api/uploads/direct | ticket URL에 파일 전송(호스팅 서버 경로; 오프라인판은 direct_upload=false) |
| GET /api/sessions/{id} | session, analysis, video_url, selection/target |
| POST /api/sessions/{id}/target | 인물 후보 index 선택→재대기 |
| POST /api/sessions/{id}/cancel, /retry | 취소/실패·취소 작업 재시도 |
| DELETE /api/sessions/{id} | 내 영상·결과·연결 자동기록 삭제; 수동 기록 연결은 해제 |
| GET /api/sessions/{id}/video | owner 확인 영상 재생 |
| GET /media/{token} | 서명 미디어; 단일 Range 지원(206/416) |
| GET/POST /api/references | 기준 목록/기준 영상 multipart 등록 |
| GET/DELETE /api/references/{id} | 기준 상세/삭제 |
| GET /api/references/{id}/video | 기준 영상 재생 |
| POST /api/references/{id}/target, /retry, /cancel | 기준 분석 작업 관리 |
| POST /api/sessions/{id}/reference | 같은 owner·종목 비교 연결/해제 |
| GET /api/sessions/{id}/reference-detail | 연결된 대상과 분석 조회 |
| GET /api/export/{id} | 완료 분석 JSON 다운로드 |
| GET /api/auth/me | user 또는 null |
| POST /api/auth/signup, /login, /logout | 자체 계정·쿠키 관리(서버 전용, 오프라인판 404). 계정 보안 경로는 §8 |
| GET /api/workouts?from=&to= | 로그인 필요, 기간 양끝 포함·최대400일 |
| POST /api/workouts | 수동 기록 추가 |
| PATCH/DELETE /api/workouts/{id} | 수정/삭제. auto 기록의 날짜·종목·횟수·영상 연결은 서버 소유 |
| GET /api/workouts/stats | summary/daily/weekly/by_exercise/trends |
| POST/DELETE /api/workouts/demo | 해당 계정 더미 생성/제거 |
| GET /api/training | routines/drafts/history(최근30)/notifications(최근20) |
| PUT /api/training/routines/{key} | UUID 루틴 생성·수정 |
| PUT /api/training/drafts/{key} | UUID 임시 운동 저장 |
| POST /api/training/finish/{key} | 세트 원자 저장·동일 key 재호출 중복 방지 |
| DELETE /api/training/{kind}/{key} | routine/draft만 삭제 |
| POST /api/live/ticket | 단일 사용 실시간 연결권한 |
| GET /api/sessions/{id}/plate-report · POST …/plate-options · GET/POST …/plate-feedback | 원판 리포트·지름 재분석·AI 설명(§6·§7) |

## 5. 실시간·인증·저장 규칙

| 항목 | 규칙 |
|---|---|
| WSS /ws/live | ticket·Origin 확인→ready→frame/result 왕복→stopped/error. 실시간3D 없음 |
| live 추가 필드 | target(searching/locked), camera(checking/ok). 확인 중 카운터 갱신하지 않음 |
| 녹화 저장 | 실시간 추론 결과 자체가 아닌 촬영 파일을 업로드해 재분석 |
| 익명→가입 | 기존 owner 유지·새 토큰 발급 |
| 익명→로그인 | 계정으로 세션·기준·운동기록 병합. 한도 초과 시 원자적으로 거절 |
| 자동기록 | kind=session 완료 시 1행 upsert. 재처리는 사용자 편집 중량·메모 등을 보존 |
| 세트 연결 | manual 횟수·중량 보존, analysis metrics만 보강; 영상1개를 여러 세트에 중복 연결 금지 |
| 완료 저장 | BEGIN IMMEDIATE; 실패 시 전체 rollback. 동일 운동 key 재저장 시 기존 complete 반환 |
| 오류 | detail 한국어; 400입력,401인증,404소유권/없음,409상태/한도,413크기,415형식,416Range,429로그인 제한,503연결/모델 |
| 파일 노출 | private,no-store. 서명 URL은 만료 전 재사용 가능한 bearer 권한; 문서·로그 공유 금지 |

## 6. 원판 분석 데이터

| 항목 | 규격 |
|---|---|
| 업로드 | POST /api/sessions/upload·/api/references multipart plate_options JSON 문자열 선택. 새 화면은 항상 전송 |
| 직접 업로드 | POST /api/uploads/ticket에 plate_options 객체. 서명된 티켓에 결합하여 /uploads/direct 저장까지 전달 |
| 검증 | plate_mm 50~1000 mm 기본450; load_kg null 또는 0 초과~1000; height_cm null 또는50~250. NaN/Infinity·추가 필드 거절 |
| SQLite | sessions.plate_options TEXT nullable 추가. Session/Reference 응답에서는 JSON 객체로 반환. 재시도에도 유지 |
| Analysis v2 | engine=plate+rtmpose, rules_version(현재 값은 아래 규칙 버전 행); repetitions·rep_count는 원판 기준 |
| 기존 관절 정보 | pose_repetitions·pose_rep_count로 기존 관절 카운터 결과 보존. frames 관절·3D 유지; phase는 원판 반복 구간 |
| plate 객체 | options·model_sha256·width/height·tracking_ratio·frames(time/center/box/depth_cm/source)·repetitions·geometry·work_kj |
| 원판 반복 | n,set,start,far_in,far_out,back,rom_cm,down,pause,up,velocity_m_s,loss_pct,power_w,knots |
| 소유권·상태 | 기존 require_record·비공개 미디어·Range·링크 동일. reference-detail에 selection도 포함 |
| Health | /api/health에 plate_ready 추가. 모델 파일 존재 여부; 실제 로드/추론 검사는 별도 |
| 자동 기록 | 처음 자동 행 생성 시 load_kg 반영. 기존 행이나 training_video_links 수동 행의 중량·횟수 편집 보호 유지 |
| 원판 반복 추가 필드 | far_pause(원값, 없으면 null), far_dist_m. 이전 결과는 없음 → far_dist 비교 생략 |
| 분석 결과 | 원판 업로드 대체: plate 없음 + count_source "joint" + plate_fallback{reason no_plate/no_reps, tracking_ratio, options, model_sha256}, rep_count는 관절 횟수 |
| 기준 연결 | completed·rep_count 0 기록은 400. plate-report에 ref_issue(no_reps: 기준 반복 없음 → has_ref false, no_plate: 원판 결과 없는 기준, exercise_mismatch: 종목이 다른 기준(2026-12-07 재검토 보완, 전에는 no_plate)) |
| 판정 값 | angle_judgments[pos][metric]에 n·nr(3D 값이 있는 회차 수) |
| 원판 | count_source joint/plate, pose_rep_count, count_review(status,plate_count,joint_count,joint_added,difference=기록 횟수−관절 횟수,message). 1.5.0부터 count_paths{version,hold_s,plate_seen,plate_reps,plate_counted,joint_added,plate_dropped,tail_until,joint_after_set}(관절 대체 결과에도 진단용으로 남을 수 있음)과 repetitions[].source(plate/joint). plate.repetitions는 원판 경로로 센 반복만, 관절 경로로 센 반복은 repetitions에만. plate_fallback.reason에 person_selection, 이때 tracking_ratio=null 가능 |
| 원판 대체 이유 | plate_fallback{reason: no_plate·no_reps·person_selection·low_plate_tracking(2026-11-13, 스쿼트 원판 추적<0.8이고 관절 횟수가 더 많음), tracking_ratio, options, model_sha256, plate_count(low_plate_tracking에서 경로 전환 기록 횟수, 1.4.0까지는 원판이 찾은 반복 수)}. 원판 결과 rules_version=team-plate-motionlab-1.5.0 |
| 인물-원판 연결 | plate_association(version=wrist-plate-1.1.0,status=supported/unverified,reason,message,repetitions). 반복별 wrist/samples/coverage/correlation/slope/offset_residual/failed/passed 기록(slope·failed는 1.1.0부터, 이전 결과에는 없음). 연결 임계값은 SYS-11; 선택 인물에만 적용. 저장된 과거 결과는 자동으로 다시 계산하지 않음 |
| 리포트 | version2, posture_comparison.status no_reference/available/source_mismatch 및 message. 출처 불일치 시 각도 비교 d/se/lim/k=null, hit=false. 개별 관찰은 유지 |
| 규칙 버전 | 현재 team-plate-motionlab-1.5.0(1.0.0 최초 → 1.1.0 벤치 코어 키 수정 → 1.3.0 11-12 검토 수정 → 1.4.0 11-13 스쿼트 low_plate_tracking → 1.5.0 11-29 원판+포즈 경로 전환). 관절 cycle-1.3.0(칼만 필터 관절). 피드백 feedback-service-3+motionlab-3. 기존 분석 JSON을 자동 덮어쓰지 않음 |
| plate_execution | 분석 최상위 선택 필드: requested(auto/cpu/cuda/dml), providers(최종 세션 provider 목록; 개별 연산 GPU 실행률 아님), fallback_reason(null/gpu_unavailable/gpu_initialization_failed/gpu_probe_failed/gpu_not_faster/gpu_runtime_failed), gpu_ms/cpu_ms(첫 입력 평균 측정시간 ms 또는 null; 12-07 오전 공개본에서는 이전 실행에서 재어 저장한 값일 수 있고, 12-07 오후 공개본부터는 항상 그 실행에서 잰 값). 관절 대체에도 보존, 과거 결과 필드 없음 허용. 예외 원문·모델 경로 노출 없음 |
| GPU 중도 실패 | 부분 결과를 버리고 원판 분석을 처음부터 CPU로 재실행한 결과만 저장 |

새 원판 분석에 대해서는 이 절이 관절 분석 설명보다 우선합니다. 이전 저장 결과·실시간 관절 분석은 기존 규격을 유지하며, 저장된 과거 결과를 새 규칙으로 자동 재계산하지 않습니다.

## 7. 원판 리포트·AI 설명 API

| 경로·항목 | 내용 |
|---|---|
| GET /api/sessions/{id}/plate-report | 소유자 전용. 저장 결과+연결 기준(같은 종목·원판 결과)에서 report{has_ref,sentences,findings{cards,extra,outliers,per_rep_angles},angle_judgments[5포지션][knee,hip,trunk],kpi,v_loss,summary,user/ref{skeleton_source,geo,set_median,reps,pose3d{basis(3×3 팀원 body_basis),anchor[x,z],upright}}} 계산. 원판 결과 없으면 404 |
| POST /api/{sessions 또는 references}/{id}/exercise | {exercise: 세 종목}(auto·다른 필드 422). completed/failed/cancelled 기록만 그 종목으로 queued 재분석(exercise_detection은 null로), 분석 중이면 409, 남의 기록 404 |
| POST /api/{sessions 또는 references}/{id}/plate-options | PlateOptions 본문. completed/failed/cancelled이고 원판 업로드인 기록만 queued로 재분석(운동자 선택 유지). 그 외 409, 원판 아님 400 |
| GET /api/sessions/{id}/plate-feedback?goal= | 소유자 전용. goal=comparison/consistency/tempo. 상태(ready/running/completed/fallback)·기본 또는 저장 설명·계산 지표·한계·사용량. 생성 요청 없음 |
| GET/PUT/DELETE /api/ai-key | AI 설명용 OpenAI API 키. GET {source: app(앱에서 입력)·file·env·null, saved, hint(끝 4자리), editable(오프라인판만 true)}. PUT {key}(형식 검사: 공백 없는 20~4096자, 다른 필드 422, 형식 오류 400)로 저장, DELETE로 삭제; 둘 다 오프라인판 전용(그 밖 404). 키는 {data}/.openai-key에만 저장하고 어떤 응답에도 원문을 넣지 않음. 우선순위 앱 입력 → 실행 전 설정, 요청마다 다시 확인 saved는 로컬 키 파일 존재 여부(읽기 실패도 true, 삭제 버튼용). 저장한 키를 쓰는 중인지는 source가 app인지로 판단(화면은 이때만 "저장된 키" 표시). 보호/읽기 실패면 warning 재입력 안내, PUT 보호 실패 503. 파일은 Windows 사용자 범위 DPAPI 보호, 평문 기존 파일은 읽을 때 검증 후 보호 형식으로 교체. 2026-12-07 재검토 보완(12-07 저녁 공개본부터): 교체에 실패해도 정상 키는 source app으로 계속 쓰고 읽을 때마다 다시 교체를 시도하며, 그동안 warning으로 알림(전에는 키를 버리고 재입력 안내). 422는 입력 원문 없는 고정 안내. 설정 파일·환경 변수 키는 기존 방식 유지. |
| POST /api/sessions/{id}/plate-feedback {goal} | 생성 요청. 저장본 있으면 재사용. 키 없음·예산·소유자 하루 5회·시도 3회·30초 대기·동시 생성 제한(전체 4건 busy, 소유자당 1건 owner_busy) 시 code로 응답. 반복 1회이고 차이 카드가 없으면 too_little(생성 안 함) |
| 응답·저장 세부 | report.omitted_findings(템포 목적에서 뺀 자세 카드 수). 공급자 입력 facts에 directions·direction_words(허용 방향). 검사 탈락 사유 direction·new_observation·prescription 추가. 모델에 닿지 않은 실패(HTTP 오류 응답·연결 불가·키 없음)는 feedback_spend 예약을 0으로 환불, 시간 초과는 유지. 캐시 키 VERSION motionlab-2·프롬프트 plate-synthesis-4: 이전에 저장된 AI 설명은 기본 설명으로 보이고 다시 생성 가능(삭제하지 않음) |
| 저장 | {data}/feedback/feedback.sqlite3: feedback(key,session,state), feedback_spend(월 예약·실사용 추정), feedback_owner(owner,day,count). 기록 삭제 시 feedback 행 삭제, 지출 행 유지 |
| 외부 전송 | OpenAI Responses(gpt-6-luna, store:false). 종목·반복 지표·카드 문장·원판 지름·바 무게. 영상·파일명·기록 이름·계정 미전송. 키·신체 길이(허벅지·종아리·몸통 추정)는 규칙 1.5.0 이후 결과에서 키를 입력했고 3D가 있으며 키 확인 경고가 없을 때만 전송, 그 밖에는 미전송. 키는 앱에서 입력한 키({data}/.openai-key) 또는 OPENAI_API_KEY·PLATE_OPENAI_KEY_FILE |

## 8. 계정 보안 API (호스팅 서버 전용, 오프라인판 404)

| 경로·항목 | 내용 |
|---|---|
| GET /api/auth/security | 로그인 필요. recovery_ready·created_at, 코드 원문 반환 안 함 |
| POST /api/auth/recovery-code | current_password. 일회용128bit code를 이번 응답에서만 반환. account_recovery(owner_id PK/FK, code_hash SHA256, created_at)에 원문 저장 안 함. 재발급은 이전 코드 폐기 |
| POST /api/auth/password | current_password·new_password(8~128자). 전체 기존 토큰·복구 코드 폐기, 현재 기기 새 토큰. 소유권·운동 기록 유지 |
| POST /api/auth/logout-all | current_password. 모든 owner_tokens 폐기, 현재 브라우저 익명 토큰 발급 |
| POST /api/auth/recover | username·code·new_password. 코드1회 원자 소비·비밀번호 변경·모든 토큰 폐기. 자동 로그인/익명 기록 병합 없음. 사전 발급 코드가 없으면 지원 안 함 |
| 시도 제한 | account_security 전용 LoginThrottle: 아이디+클라이언트5회/10분, 클라이언트20회/10분, 아이디 전체20회 이후 실패 이력 있는 클라이언트 제한. 실패 원문·코드 로그 없음. 오프라인판은 auth/me 외 인증 API404 |

## 9. 오프라인판 API 차이

| 경로 | 내용 |
|---|---|
| GET /version | {"build": offline-build.txt}(예 0.1.0+202611071011-offline). UpdateNotice가 EXE 교체 뒤 새로고침 안내 |
| GET / 및 정적 파일 | 정적 내보내기 화면(EXE 안 web/ 폴더). 없으면 404.html |
| /api/*, /ws/live, /media/* | 서버와 같은 계약. 상태 변경 /api는 Origin·Sec-Fetch-Site가 같은 출처가 아니면 403, Host 불일치 403 |
| 데이터 | 같은 SQLite 스키마(STORAGE_MODE=local 강제), 위치 %LOCALAPPDATA%\\MotionLabOffline\\data |
| 계정 | POST /api/auth/signup·login·logout → 404 {"detail":"오프라인판에는 회원가입·로그인이 없습니다…"}. GET /api/auth/me는 항상 {"user":{username:"local",display_name:"이 PC"}}(이전 계정을 이어받으면 그 계정). owners·accounts 행 1개, 토큰은 data/.offline-owner |

## 10. 공개 웹 경로

| 경로 | 내용 |
|---|---|
| GET /version (웹) | {build:"<버전>+<배포 ID>"}, no-store. Vercel 함수가 응답(분석 서버 경유 안 함) |
| /api/* (웹) | 웹 빌드의 모든 /api/* 메서드 → 410 {code:"OFFLINE_APP_REQUIRED",detail:"웹 분석 서비스는 종료되었습니다. 오프라인판에서 영상을 분석해 주세요."}, no-store. 오프라인판 /api는 그대로 |
| 랜딩 체험 파일 | 선택: public/demo/<종목: squat·bench_press·deadlift>[-reference].mp4 + 같은 이름 .json {source,exercise,width,height,duration,plate_mm,load_kg,frames:[[t,17×[x,y,score]]],plate:[[t,x,y]],reps:[{n,start,bottom,turn,end,rom,down,pause,up,speed}]} (정규화 좌표, scripts/make_landing_demo.py). 선택 필드: reps.knots=[시각[],높이 진행률[]], frames3d=[[t,H36M17]], angles=[[t,각도객체]]. 실제 영상과 해상도·길이 일치 확인. 유한 수치·시간순·반복 경계 검사; 원판 경계 보간 오차 0.15초 이내 허용. 형식 오류는 실제 결과로 표시하지 않으며, 실제 영상 오류는 도식으로 바꾸지 않고 재시도 안내 |
| 실제 앱 문서 | /app-preview/loader.html → 같은 오프라인 React 앱의 정적 문서. 범위를 제한한 브라우저 worker가 이 문서의 /api 요청에만 공개 응답·문서별 메모리 상태 제공. 원래 서버 API410 유지. 개인 파일·외부 분석·키 저장은 차단 |
| 체험 데이터 | /app-preview-data/manifest.json: 실제 백엔드 공개 예시 응답 목록. 3종 영상 SHA-256 확인, 로컬 경로·소유자·토큰 제거. 기록 CRUD·통계·훈련 세트 저장은 브라우저 안에서만 반영 |

## 11. 상태·업로드·오류 규칙

| 항목 | 내용 |
|---|---|
| GET /api/health | busy_mine 추가: 요청 쿠키의 소유자 기록이 서버에서 processing이면 true(읽기 전용, 소유자 생성 안 함) |
| 업로드 | 확장자 .mp4·.webm·.mov, 원본 ≤ MAX_RAW_UPLOAD_MB(기본 300MB, 티켓 bytes 상한 동일). 변환 필요 시 저장 mime video/mp4·크기는 변환본. 변환 대상: .mov, 90MB 초과, 브라우저 미지원 코덱·Full HD 초과, 프레임레이트가 0 이하·240 초과로 읽히는 .webm(브라우저 MediaRecorder 녹화). 코덱 확인·변환은 ffmpeg/ffprobe, 없으면 PyAV(오프라인판). 둘 다 없으면 변환 불가 400. /api/config에 max_upload_bytes(원본)·max_stored_bytes(90MB) |
| 변환 | sessions.pending_conversion INTEGER DEFAULT0. 원본을 먼저 queued로 저장, 변환 완료 트랜잭션에서 mime/bytes/duration/video_path 변경·원본은 garbage로 등록. generation/status 불일치 시 게시 금지 |
| health | status ok/degraded, worker_alive·worker_healthy·worker_last_progress·worker_last_tick. start_worker=False는 테스트/격리 모드 |
| 프록시 403 | 상태 변경 요청이 다른 사이트에서 오면 {detail:"다른 사이트에서 보낸 요청은 처리하지 않습니다."} |
| 4xx detail | MotionLab이 만든 안내 문구만 그대로, 라이브러리 오류는 "요청을 처리하지 못했습니다. 입력을 확인해 주세요." / 분석 실패는 "분석 처리 중 오류가 발생했습니다." |
| /api/health version | app/version.APP_VERSION |

## 12. 폐기된 API (기록)

| API | 현재 |
|---|---|
| 내 PC 분석 도우미(2026-11-07~09): analyzer=local 업로드, /api/{sessions,references}/{id}/local-progress·local-result·local-fallback, 127.0.0.1:47321 | 삭제. sessions.analyzer 열과 과거 결과의 "분석 정보 · 내 PC 분석 도우미" 표시만 유지, 시작 시 analyzer=local 처리 중 기록은 대기열로 1회 이관 |
| 웹 /api 프록시(Next → Azure) | 2026-11-25 운영에서 410으로 대체(FR-WEB-02) |

## 변경 이력

| 버전 | 날짜 | 변경 내용 |
|---|---|---|
| 3.5 | 2026-12-07 | /api/ai-key 이전 형식 키 유지의 적용 시점을 12-07 저녁 공개본으로 표기 |
| 3.4 | 2026-12-07 | 앱 코드 재검토 보완: exercise_detection recognition:unavailable과 그 밖 오류의 실패 처리, Selection 후보 largest, ref_issue exercise_mismatch, /api/ai-key saved·source 의미와 이전 형식 키 유지 |
| 3.3 | 2026-12-07 | gpu_ms/cpu_ms 매 실행 측정값이 12-07 오후 공개본부터임을 명시 |
| 3.2 | 2026-12-07 | 인물 선택 selection 형식과 원판 가까운 첫 후보(plate_near·plate), 자동 인식 스쿼트 0.75 기준과 비교 기록 종목 확인(linked·linked_mismatch·model_exercise·recognition), gpu_ms/cpu_ms가 다음 최종본부터 매 실행 측정값 |
| 3.1 | 2026-12-07 | count_model.sha256·키 DPAPI 저장/이전·warning·503·422 원문 비노출 |
| 3.0 | 2026-12-07 | 오프라인 기록의 절대 경로·검증 백업·다른 경로 복원·키 제외 명시 |
| 2.9 | 2026-12-07 | plate_execution의 gpu_ms/cpu_ms가 이전 실행에서 저장한 측정값일 수 있음 |
| 2.8 | 2026-12-03 | 업로드 변환 대상에 프레임레이트를 읽을 수 없는 WebM 추가 |
| 2.7 | 2026-12-03 | 종목 자동 인식: exercise auto, exercise_detection, POST …/exercise |
| 2.6 | 2026-12-01 | GET/PUT/DELETE /api/ai-key(앱에서 입력한 API 키) |
| 2.5 | 2026-11-30 | 업로드 변환 도구: ffmpeg 또는 PyAV. analysis.count_model·반복 source=stgcn |
| 2.4 | 2026-11-29 | count_paths·repetitions[].source·count_review.joint_added, 관절 cycle-1.3.0, AI 설명 신체 길이 전송 조건 |
| 2.3 | 2026-11-26 | 기능 소개·체험을 실제 오프라인 앱 문서와 브라우저 내 동작으로 연결 |
| 2.2 | 2026-11-25 | 실제 영상·분석 결과를 연결한 랜딩 체험, 오류·비교·수치 표시 기준 보강 |
| 2.1 | 2026-11-25 | 공유판 정리: 현재 시점 기준으로 통합, SYS 문서 밖 링크를 경로 표기로, 내부 운영·작업 기록 분리 |
| 1.0 ~ 2.0 | 2026-10-26 ~ 2026-11-25 | 개발 기간 변경 기록(팀 내부 보관) |
