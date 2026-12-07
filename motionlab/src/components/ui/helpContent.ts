// "도움말" drawer content (HelpLink). Each screen has numbered steps (also used by 화면 따라보기, `target` is the spotlight
// selector) and some help buttons point at one item on the screen (`topic`). Keep wording in line with guide/content.ts.
import {OFFLINE} from '../../lib/build.ts';

export type HelpStep={title:string;text:string;target:string};
export type HelpTopic={title:string;points:string[];guide:string};

const ONLINE_ACCOUNT:HelpStep[]=[
 {title:'로그인 없이도 분석해요',text:'로그인하지 않은 동안의 분석은 이 브라우저에 연결돼요. 가입하거나 로그인하면 계정 기록으로 옮겨져요.',target:'main h1'},
 {title:'계정에 기록 보관',text:'운동 기록과 통계는 계정에 저장돼요. 다른 기기에서도 같은 아이디로 로그인하면 기록을 볼 수 있어요.',target:'main h1'},
];
const OFFLINE_ACCOUNT:HelpStep[]=[
 {title:'계정 없이 바로 써요',text:'오프라인판에는 회원가입·로그인이 없어요. 분석과 운동 기록이 이 PC에 바로 저장돼요.',target:'main h1'},
 {title:'이 PC의 기록은 하나예요',text:'이 PC를 쓰는 사람은 모두 같은 기록을 봐요. 실행 창을 닫고 앱 폴더의 기록_백업.cmd를 두 번 클릭하면 백업돼요. 복원은 백업 파일을 기록_복원.cmd 위로 끌어다 놓아요. 지금 기록은 지우지 않고 남겨 둬요. API 키는 새 PC에서 다시 입력해요.',target:'main h1'},
];

export const HELP_STEPS:Record<string,HelpStep[]>={
 home:[{title:'메뉴에서 시작하세요',text:'왼쪽 위 메뉴 버튼을 누르면 영상 분석·운동 기록·실시간 웹캠을 고를 수 있어요. 메뉴를 열어 둔 채 본문을 써도 돼요.',target:'.menu-trigger'},{title:'내 운동부터 기록해 보세요',text:'영상을 올리거나 세트를 시작해 운동을 남겨 보세요. 막히면 각 화면의 도움말 버튼을 누르세요.',target:'.hero'}],
 guide:[{title:'궁금한 기능으로 이동',text:'기능 바로가기에서 항목을 누르면 사용 방법과 알아 둘 점으로 이동해요.',target:'.gd-toc'},{title:'화면에서도 안내를 열어요',text:'각 화면의 도움말 버튼을 누르면 그 화면의 사용 순서가 열려요. 화면 따라보기로 버튼 위치를 짚어 볼 수 있어요.',target:'.menu-trigger'}],
 upload:[
  {title:'내 영상, 필요하면 기준 영상까지',text:'내 영상만 분석하거나 비교할 기준 영상을 함께 올려요. MP4·WebM·MOV, 최대 3분·300MB예요.',target:'.pair-upload-grid'},
  {title:'원판 지름을 입력하세요',text:'영상마다 실제 원판 지름을 mm로 넣어요. 지름이 틀리면 이동폭·속도도 틀려져요. 바 전체 무게(kg)와 키(cm)는 선택이에요.',target:'.plate-fields'},
  {title:'종목을 고르고 분석 시작',text:'종목을 고르거나 자동 인식을 고른 뒤 분석 버튼을 누르면 영상 미리보기와 실제 처리 단계를 보여 줘요. 자동 인식은 영상 앞 10초 동작으로 종목을 정해요.',target:'.pair-form'},
  {title:'최근 결과도 여기서',text:'최근 분석 기록에서 처리 중인 영상과 완료된 결과를 다시 열 수 있어요.',target:'.upload-history'},
 ],
 plate:[
  {title:'핵심 수치부터 보세요',text:'맨 위 카드에 횟수, 평균 깊이(원판 이동), 올리는 속도, 템포가 있어요. 깊이·속도는 원판 지름으로 환산한 추정값이에요.',target:'.plate-kpis'},
  {title:'진행 바로 장면 찾기',text:'진행 바는 내림·멈춤·올림 구간을 색으로 보여 줘요. 눌러서 이동하고, 번호 점은 설명 카드와 같은 장면이에요.',target:'.plate-tline'},
  {title:'회차와 포지션으로 이동',text:'회차 탭을 누르면 그 반복으로 가요. 포지션 1–5 버튼(키보드 1–5)은 시작·하강 중간·바닥·상승 중간·락아웃이에요.',target:'.plate-reptabs'},
  {title:'골격 설정과 설명 읽기',text:'골격 설정에서 2D 골격·관절 각도·3D를 켜고 꺼요. 그 아래 세트에서 찾은 점과 AI 설명은 영상을 보면서 읽어요.',target:'.plate-settings'},
  {title:'기준 영상과 비교',text:'아래 기준 영상에서 저장한 영상이나 새 파일을 고르면 같은 바 높이의 순간을 나란히 볼 수 있어요.',target:'.plate-reference-picker'},
 ],
 pose:[{title:'보고 싶은 선만 켜세요',text:'어깨·골반·무릎 선과 손목 경로를 각각 켜거나 끌 수 있어요. 벤치프레스의 가슴·골반 기준선은 바닥과 평행해요.',target:'.inline-settings .pose-options,dialog[open] .pose-options,.plate-settings .pose-options'},{title:'3D 시야 바꾸기',text:'정면·측면·후면은 3D 골격을 바라보는 방향이에요. 실제 촬영 방향이나 분석 결과는 바뀌지 않아요.',target:'.inline-settings .pose-controls .cmp-seg,dialog[open] .pose-controls .cmp-seg,.plate-settings .pose-controls .cmp-seg'}],
 result:[{title:'확인할 반복을 고르세요',text:'세트 전체를 분석한 결과예요. 살펴볼 반복에서 횟수를 고르고 선택 반복 재생을 누르세요.',target:'.rep-first'},{title:'보기와 설정은 따로',text:'2D·3D 보기 버튼은 화면 구성을, 골격 표시 설정은 시야·기준선·손목 경로를 바꿔요.',target:'.skeleton-settings-row'},{title:'기록 또는 기준 영상과 비교',text:'내 과거 기록이나 기준 영상을 골라 같은 반복의 진행률을 나란히 봐요.',target:'.compare-entry'}],
 compare:[{title:'비교할 반복을 고르세요',text:'내 반복과 비교 대상의 반복을 고르면 같은 진행률로 맞춰 재생해요. 어긋나면 시간 보정으로 맞춰요.',target:'.cmp-selection'},{title:'골격과 손목 경로 보기',text:'표시 설정에서 시야·기준선을 골라요. 손목 경로는 왼손 하늘색, 오른손 주황이고 가려진 구간은 끊겨요.',target:'.cmp-sheet-actions'},{title:'차이는 숫자로 확인',text:'관절 수치 · 차이 보기에서 각도·비율 차이를 봐요. 촬영 방향이 다르면 값이 달라지고, 자세 점수는 아니에요.',target:'.cmp-pair'}],
 live:[{title:'카메라 방향부터 고르세요',text:'전면 또는 후면 카메라를 고르고 전신이 보이게 삼각대를 두세요. 분석 중에는 카메라를 바꿀 수 없어요.',target:'.camera-choice'},{title:'종목을 고르고 시작',text:'종목을 고른 뒤 분석을 시작하세요. 시작 자세를 잠깐 유지해 촬영 각도 확인이 끝나면 횟수를 세요.',target:'.exercise-select'},{title:'필요하면 음성 안내',text:'음성 피드백을 켜면 촬영 상태와 반복 횟수를 읽어 줘요. 실시간 분석은 한 번에 60초예요.',target:'.tr-voice'}],
 records:[{title:'다음 운동을 계획하세요',text:'종목 버튼을 고르고 무게·횟수를 정해요. 숫자 버튼을 누르면 휠로 조절해요.',target:'.tr-fields'},{title:'세트와 휴식을 기록하세요',text:'세트 시작 → 세트 중단 → 기록 입력 순서예요. 촬영을 켜면 영상 분석을 기다리지 않고 기록을 입력해요.',target:'.tr-actions'},{title:'운동 종료는 1.5초 동안',text:'운동 끝 버튼을 1.5초간 누르고 있으면 기록 정리로 넘어가요. 중간에 떼면 취소돼요. 키보드는 스페이스나 엔터를 길게 누르세요.',target:'.hold-finish'},{title:'저장하고 공유',text:'저장한 기록은 공유에서 사진과 합성할 수 있어요. 활동·달력과 루틴은 위 탭에서 열어요.',target:'.tr-segment'}],
 stats:[{title:'카드로 주요 통계 확인',text:'요약 카드를 누르면 해당 그래프나 표만 크게 열려요. 기간·종목 선택은 모든 카드에 함께 적용돼요.',target:'.stats-dashboard'},{title:'더미 기록은 구분돼요',text:'더미 기록이 섞이면 위쪽에 건수가 표시되고, 추정 1RM·최고 무게는 실제 기록을 먼저 써요.',target:'.stats-dashboard'}],
 account:OFFLINE?OFFLINE_ACCOUNT:ONLINE_ACCOUNT,
};

/** Help for one item on a screen (the button sits next to it). */
export const HELP_TOPICS:Record<string,HelpTopic>={
 'upload-limits':{title:'촬영 방법과 파일 제한',guide:'upload',points:['MP4·WebM·MOV, 최대 3분·300MB까지 올릴 수 있어요. MOV·4K·90MB가 넘는 영상은 Full HD MP4로 바꿔 저장해요.','원판 전체와 전신이 보이게 측면에서 카메라를 고정해 찍어 주세요.','화면에는 운동하는 한 사람만, 준비 자세부터 마지막 반복을 마친 순간까지 담아 주세요.','원판 지름이 틀리면 이동폭·속도도 틀려져요. 결과 화면에서 다른 지름으로 다시 분석할 수 있어요.']},
 camera:{title:'카메라 두는 법',guide:'live',points:['전신이 화면 안에 들어오고 주변 사람과 겹치지 않게 서 주세요.','벤치프레스·데드리프트는 측면에서 찍어야 촬영 각도 확인을 통과해요.','관절이 보이지 않는다는 안내가 나오면 카메라를 조금 멀리 두거나 높이를 바꿔 보세요.','휴대폰을 카메라로 쓰려면 휴대폰 웹캠 앱(DroidCam·Iriun 등)으로 PC와 연결한 뒤, 카메라를 켜고 카메라 장치에서 고르세요.','종목별 배치 예시 그림은 자세한 안내의 실시간 웹캠에 있어요.']},
 wrist:{title:'손목 경로 읽는 법',guide:'result',points:['하늘색은 왼손, 주황색은 오른손 손목이 지나간 길이에요.','관절이 가려져 찾지 못한 구간은 선이 끊겨요.','손목 관절로 그린 선이라 원판 추적 경로(바 경로)와는 달라요.','좌우 선이 크게 벌어지면 영상에서 바가 기울었는지 함께 확인해 보세요.']},
 metrics:{title:'관절 지표 읽는 법',guide:'compare',points:['2D 영상에서 추정한 참고값이에요. 자세 점수나 진단이 아니에요.','측면 촬영에서는 몸통·목 기울기, 정면 촬영에서는 발 너비·그립 너비 같은 좌우 지표가 보여요.','비교 중이면 상대 값과 차이를 함께 보여 주고, 단순 허용 범위로 비슷함·차이 있음을 표시해요.','두 영상의 촬영 방향이 다르면 같은 지표라도 값이 달라요.']},
 'view-metrics':{title:'촬영 방향별 관찰 읽는 법',guide:'result',points:['먼저 영상을 실제로 찍은 방향(정면·측면·후면)을 고르세요. 고른 방향에서 잴 수 있는 지표만 보여 줘요.','측면은 몸통 기울기, 후면은 어깨·골반 높이처럼 그 방향에서 보이는 값만 다뤄요.','척추 모양, 근육 사용, 발 아치처럼 관절점으로 알 수 없는 것은 판단하지 않아요.']},
 overlay:{title:'겹쳐보기 읽는 법',guide:'compare',points:['두 골격의 골반 중심을 한 점에 두고 몸통 길이를 같게 맞춰 겹쳐요. 키·체형 차이를 빼고 관절 방향 차이만 봐요.','진하기 슬라이더로 상대 골격을 흐리게 하고, 좌우 반전으로 반대쪽에서 찍은 영상을 맞춰요.','2D 영상 기준이라 촬영 방향이 다르면 차이가 실제보다 커 보일 수 있어요.']},
 demo:{title:'더미 기록이란',guide:'records',points:['최근 8주의 가상 운동 기록을 만들어 화면을 둘러보는 기능이에요. 실제 분석이 아니에요.','다시 불러오면 이전 더미만 바뀌고, 지우면 더미만 지워져요. 직접 남긴 기록은 그대로예요.','통계와 월 달력에는 더미가 합쳐지되 표시가 붙고, 활동·달력 탭의 최근 1년 활동 칸에서는 빠져요.']},
};

/** Result and comparison help buttons describe the plate report when that is the screen being shown. */
export function helpSection(section:string,plateReport:boolean):string{
 return plateReport&&(section==='result'||section==='compare')?'plate':section in HELP_STEPS?section:'upload';
}

/** Feature-guide anchor for a help section or topic (?view=guide#guide-…). */
export function guideHref(section:string,topic?:HelpTopic):string{
 const id=topic?.guide??(section==='pose'||section==='plate'?'result':section);
 return id==='home'||id==='guide'?'/?view=guide':`/?view=guide#guide-${id}`;
}
