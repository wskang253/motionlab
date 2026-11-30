# MotionLab 운동 보조 시스템

스쿼트·벤치프레스·데드리프트 영상을 반복 단위로 분석하는 Windows 오프라인 프로그램입니다. 설치한 PC에서 화면·분석·저장이 모두 이루어지고 계정이 없습니다.

| 구분 | 내용 |
|---|---|
| 횟수 | 원판 경로(원판 검출 YOLOX-Tiny·KLT 추적)와 포즈 경로(RTMPose 관절·칼만 필터·팀 ST-GCN/TCN 동작 단계 모델)를 함께 계산. 원판이 보이는 동안(+0.5초)은 원판 반복, 그 밖은 관절 반복을 셈 |
| 수치 | 원판 이동 거리·속도·템포, 2D 관절 각도, VideoPose3D 3D 골격 |
| 기능 | 영상 분석, 기준 영상 비교(포지션 1–5 동기화), 웹캠 실시간 횟수, 운동 기록·통계, 선택형 AI 설명(인터넷·OpenAI 키가 있을 때만) |
| 한계 | 영상에서 추정한 관찰값입니다. 자세 점수·의학적 진단이 아닙니다 |

## 내려받아 쓰기

다운로드: **[Releases](https://github.com/wskang253/motionlab/releases/latest)** · 소개·사용법: **https://motionlab-pearl.vercel.app**

| 판 | 대상 |
|---|---|
| 기본판 (약 326MB) | Windows 10·11 64비트. DirectX 12 GPU가 더 빠르면 GPU, 아니면 CPU로 분석 |
| NVIDIA CUDA판 (약 2.1GB) | NVIDIA 그래픽카드(RTX 등). 최신 NVIDIA 드라이버 필요. 압축을 푼 뒤 `GPU_확인.cmd`로 GPU 사용 여부 확인. 실제 NVIDIA GPU 실행은 아직 확인 전 |

ZIP을 **전부 압축 해제**한 뒤 `MotionLabOffline.exe`를 실행하면 브라우저에 http://127.0.0.1:47300 이 열립니다. 기록은 `%LOCALAPPDATA%\MotionLabOffline\data`에 저장됩니다. 서명되지 않은 프로그램이라 Windows 경고가 뜨면 "추가 정보 → 실행"을 누릅니다.

## 소스에서 실행

모델 가중치는 저장소에 없습니다(용량·라이선스). 처음 한 번 아래 순서로 준비합니다. 명령은 `motionlab` 폴더 기준, PowerShell입니다.

| 단계 | 명령 |
|---|---|
| Python 3.11 환경 | `py -3.11 -m venv backend\.venv-helper` → `backend\.venv-helper\Scripts\pip install -r backend\requirements-helper.txt` |
| 관절·3D 모델 | `backend\.venv-helper\Scripts\python.exe -X utf8 backend\scripts\download_models.py --with-3d` (VideoPose3D ONNX는 `backend\scripts\export_videopose3d_onnx.py`, requirements-export.txt 필요) |
| 원판 모델 | 팀 원판 검출 모델 `plate_tiny.onnx`를 `backend\models\plate\`에 넣음(팀 공유 폴더) |
| 동작 단계 모델 | 팀 최종 ST-GCN/TCN `stgcn_tcn_kalman_fold_0.onnx`를 `backend\models\stgcn\`에 넣음(팀 공유 폴더) |
| 화면 빌드 | Node 24 → `npm ci` → `backend\.venv-helper\Scripts\python.exe -X utf8 backend\scripts\build_offline.py` |
| 실행 | `start-offline.cmd` (옵션 `--port`, `--data`, `--no-browser`) |
| EXE 만들기 | `build_offline.py --exe` (CUDA판은 `backend\.venv-cuda`에 requirements-cuda.txt 설치 후 `--exe --cuda`) |

## 검사

| 대상 | 명령 |
|---|---|
| 타입 | `node node_modules/typescript/bin/tsc --noEmit -p .` |
| 화면 로직 | `node --test tests/*.test.ts` |
| 백엔드 | `backend\.venv`에 requirements.txt·requirements-dev.txt 설치 후 `backend\.venv\Scripts\python.exe -m pytest backend/tests` |

## 폴더

| 경로 | 내용 |
|---|---|
| `motionlab/src` | Next.js 화면. `components/`(결과·원판 리포트·비교·웹캠·기록·통계·랜딩), `lib/`(계산·흔들림 보정 칼만 필터) |
| `motionlab/backend/app` | FastAPI·분석 파이프라인. `plate.py`·`count_paths.py`(원판+포즈 경로 전환), `kalman.py`, `stgcn.py`(ST-GCN/TCN 관절 횟수), `counter.py`(관절 각도), `pose3d.py`, `plate_vendor/`(팀 원판 파이프라인을 옮겨 맞춘 부분) |
| `motionlab/backend/scripts` | 실행(`run_offline.py`)·빌드(`build_offline.py`)·모델 내려받기·평가 도구 |
| `motionlab/tests`, `motionlab/backend/tests` | 화면·백엔드 테스트 |
| `docs/system` | 시스템 설명서 SYS-00~11(요구사항·구조·API·배포·검증·계산식). 시작은 `00_문서_안내_및_변경_절차.md` |

## 라이선스 주의

| 구성 | 조건 |
|---|---|
| VideoPose3D 가중치 | CC BY-NC 4.0 — 비상업 이용만. 이 프로그램을 상업적으로 배포하지 마세요 |
| RTMPose·RTMLib·MMPose | Apache 2.0 (`backend/models/licenses`) |
| NVIDIA CUDA·cuDNN(CUDA판) | NVIDIA 재배포 조건(CUDA판 `licenses/cuda`) |
