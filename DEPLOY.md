# 쇼츠닥터 실연동 배포 기록 (2026-11-28 · v3.5.0)

정적 웹앱(쇼츠닥터) + YouTube Data API v3 + Google Sheets DB(Apps Script 웹앱)로 구성한 실서비스입니다.
**v3에서 롱폼 1편 → 쇼츠 3컷 추출(`action=repurpose`)과 비공개 테스트 잠금(접속 코드)을,
v3.5에서 컷편집·자막 대행 신청 퍼널(`action=agency` + `대행문의` 시트 + 관리자 탭·CSV)을 추가했습니다.**

## 1. 라이브 주소

| 항목 | 값 |
|---|---|
| 사이트 | https://mepeulho-netizen.github.io/shortsdoctor/ |
| 저장소 | https://github.com/mepeulho-netizen/shortsdoctor (백엔드 원본 `Code.gs` 포함) |
| API(Apps Script 웹앱 /exec) | https://script.google.com/macros/s/AKfycbwPTe3CD07_lG4CKLQS_REJSXJMb5Ff2MqztBBSAqmGfBPIotcx0uY2kAA9y3E-sbkaaw/exec |
| DB 스프레드시트 | https://docs.google.com/spreadsheets/d/1r0ot813gke83Vwum9GUW0_QpNf83Psj5MJcPSKeeTIw/edit (이름: 쇼츠닥터_DB) |
| Apps Script 프로젝트 | `쇼츠닥터 백엔드 (ShortsDoctor API)` — id `1lOD-SGDPsVN8ann7biSq2powHgOtBaF-Cy8D_vu94yxk5vGAjUmUy0uV` (쇼츠닥터_DB에 바인딩) |
| 현재 배포 버전 | 버전 8 (2026-11-28 15:33), 설명 `쇼츠닥터 API v3.5 (컷편집·자막 대행 접수)` |

## 2. Google Cloud (YouTube Data API)

- 프로젝트: `shortsdoctor` (계정 mepeulho@gmail.com)
- `YouTube Data API v3` 사용 설정 완료
- API 키 이름 `shortsdoctor-yt-proxy`, **API 제한: YouTube Data API v3만 허용**, 애플리케이션 제한 없음(Apps Script 서버에서 호출하므로 리퍼러/IP 제한 불가)
- 키는 **Apps Script 스크립트 속성 `YT_API_KEY`** 에만 보관. `web/config.js`의 `YT_API_KEY`는 빈 값 유지(공개 저장소 노출 금지)

## 3. Apps Script 스크립트 속성

| 속성 | 값/설명 |
|---|---|
| `YT_API_KEY` | YouTube Data API v3 키 (값은 스크립트 속성 화면에서만 확인) |
| `SHEET_ID` | `1r0ot813gke83Vwum9GUW0_QpNf83Psj5MJcPSKeeTIw` |
| `ADMIN_KEY` | `sd-d8560c12` (사이트 `?admin=1`에서 서버 로그/리드/발굴채널 조회 시 입력) |

## 4. 시트 구조 (5탭)

- `진단로그` (19열): 로그ID·일시·이벤트(진단/검색/게이트열림/해제/CTA클릭)·채널정보·점수·등급·떡상배율·주당업로드·참여율·데이터소스·UTM·유입ref·세션ID·페이지
- `리드DB` (21열): 리드ID·일시·이름·이메일·연락처·운영유형·동의·채널정보·상태(드롭다운)·메모. 같은 이메일 재제출 시 새 행 대신 갱신
- `API캐시` (5열): 채널/키워드/댓글 응답 JSON 24시간 캐시 (할당량 절약)
- `발굴채널` (12열, v2 신규): 채널ID·채널명·핸들·구독자·영상수·**공개이메일**·**인스타그램**·채널URL·수집경로·최초수집·최근수집·채널설명
  - 채널 진단·키워드 검색 때 `channels.list` 설명란에서 공개 이메일/인스타를 정규식으로 추출해 채널ID 기준 업서트
  - `cleanDiscover()` 를 편집기에서 실행하면 잘못 저장된 연락처(예: `https`, 도메인)를 비웁니다
- 기본 탭 `Sheet1` / `시트1`은 setup()·ensureSheet_ 가 자동 삭제 (v2에서 한국어 탭까지 처리)

## 5. API 엔드포인트 (GET, JSON)

| action | 파라미터 | 설명 |
|---|---|---|
| `ping` | – | 서비스/버전/기능 목록 |
| `channel` | `q=채널주소·핸들·영상URL` | 채널 + 쇼츠 최대 100개(3분 이하) + 공개 연락처 |
| `video` | `id=영상ID` | 영상 → 소속 채널 진단 |
| `search` | `q=키워드&days=7·30·90&order=views·outlier·reaction` | 떡상 쇼츠 검색. `search.list(videoDuration=short)` + `videos.list` + `channels.list`, 24h 캐시, `stats`(p25·median·p75·avg·max·min) 포함 |
| `comments` | `id=영상ID` | 관련도순 상위 댓글 10개(24h 캐시) |
| `discover` | `key=ADMIN_KEY` | 발굴채널 목록 [관리자] |
| `stats`·`leads`·`logs` | `key=ADMIN_KEY` | 관리자 통계·리드·로그 |

POST(`Content-Type: text/plain`): `{type:'log'}` 진단로그, `{type:'lead'}` 리드DB 저장.

## 6. 할당량 (YouTube Data API 무료 일 10,000 유닛)

| 호출 | 유닛 | 비고 |
|---|---|---|
| 채널 진단 1회 | 약 5 | channels 1 + playlistItems 1~2 + videos 1~2. 24h 캐시로 재진단 0 |
| 키워드 검색 1회 | 약 102 | search 100 + videos 1 + channels 1. 같은 키워드·기간은 24h 캐시(정렬 변경은 0) |
| 댓글 1회 | 1 | 24h 캐시 |

→ 하루 키워드 검색 약 90회 + 채널 진단 수백 회까지 무료.

## 7. 프런트엔드 구조 (v2 → v3)

> **게시본은 저장소 루트입니다** (`index.html` · `config.js` · `assets/`). GitHub Pages가 루트를 서빙합니다.
> `web/` 폴더는 작업 사본이고, 로컬 원본은 워크스페이스 `work/shorts-analyzer/web/` 입니다.
> 수정 시 루트와 `web/` 중 **루트를 먼저** 반영해야 사이트에 보입니다. 에셋 주소 뒤 `?v=` 값을 올리면 캐시가 즉시 갱신됩니다.

```
web/
  index.html            탭(내 채널 진단 / 떡상 쇼츠 검색) + 검색 화면 + 성적표 버튼
  config.js             API_BASE, ADMIN_KEY, TYPES, CTA, VERSION 2.0.0
  assets/css/style.css  기존 디자인
  assets/css/v2.css     탭·검색카드·댓글모달·히트맵·성적표 스타일
  assets/js/core.js     진단 알고리즘 + goldenTime/lengthBuckets/extractKeywords/viewRange
  assets/js/api.js      프록시 진단/검색/댓글/발굴채널
  assets/js/store.js    로그·리드·UTM·CSV
  assets/js/ui.js       렌더러 (검색·댓글·골든타임 추가)
  assets/js/report.js   Canvas 1080×1350 성적표 PNG (외부 이미지 미사용 → 캔버스 오염 없음)
  assets/js/admin.js    관리자: 리드DB / 진단로그 / 발굴채널 탭 + CSV
  assets/js/app.js      탭·검색·댓글·성적표·게이트 흐름
```

## 8. 검증 결과 (2026-11-28 v2)

로컬 E2E(`tests/e2e_v2.py`, Playwright + 가짜 API `tests/mock_api.py`): **25/25 통과, 콘솔 에러 0건**

| 검증 | 결과 |
|---|---|
| `?action=ping` | `version 2.0.0`, features 8종 |
| `?action=search&q=남자 머리&days=30` | 49개, p25 1,411 / 중앙 4,349 / p75 41,863 / 최대 1,732,557 |
| `?action=search&q=자취 요리&days=7&order=outlier` | 50개, 떡상배수 내림차순 정렬 확인 |
| `?action=comments&id=c58JGtHc3NU` | 댓글 10개(좋아요 520 등) 정상 |
| `?action=discover&key=…` | 36행(공개 이메일·인스타·수집경로) |
| 라이브 떡상 검색 | "남자 머리" 30일 49개 · 기대범위 배너 · 정렬 · 카드 렌더 정상 |
| 라이브 베스트 댓글 | 키워드 칩 + 댓글 10개 표시 |
| 라이브 성적표 PNG | `쇼츠닥터_성적표_태원빠_남자머리_컨설턴트_20261128.png` 실제 1080×1350 |
| 라이브 골든타임 | 게이트 통과 후 28칸 히트맵(토 18~24시 최고) + 길이 4구간(46초 이상 최적) |
| 관리자 발굴채널 탭 | 3탭 + CSV 다운로드 확인 |

스크린샷: `tests/shots/20~31_*.png`, `tests/shots/25_report_download.png`

## 9. v3 추가 (2026-11-28 · 롱폼→쇼츠 3컷 · 비공개 잠금)

### 9-1. 새 엔드포인트 `action=repurpose&v=영상주소|ID`

- 응답: `{ok, repurpose:{video, cuts[3], signals, notices, version, fetchedAt}}`
- 컷 1개 필드: `no, startSec, endSec, durationSec, timeRange("02:14 ~ 02:56"), youtubeJumpUrl("https://youtu.be/ID?t=134"), suggestedTitle, hookLine, hookSource, reason, excerpt, score`
- 할당량: `videos.list` 1 + `channels.list` 1 + `commentThreads.list` 1 = **3유닛** (24h 캐시 키 `rp5:영상ID`, 정렬 변경은 0)
- 점수화(가중치, 없는 신호는 자동 제외·재분배): ① 댓글 타임스탬프+좋아요 30 ② 다시 본 구간(히트맵) 25 ③ 자막 후킹·숫자·질문 밀도 20 ④ 설명란 챕터 전환점 15 ⑤ 인트로/아웃트로 회피 10
- 후보 시작점: 챕터 시작 · 댓글 타임스탬프(±1s) · 자막 문장 시작 · 히트맵 상위 8개 · 길이 균등 그리드(14등분)
- 길이: 28/35/42/50초 중 최적, 최종 범위 25~55초. 3개는 시작 간격 `min(45초, 길이/12)` 이상 떨어뜨려 겹치지 않게 고름
- 자막은 공개 페이지의 `captionTracks` → `timedtext`로 읽고, 실패하면 히트맵 → 챕터 → 댓글 → 균등 분할로 **반드시 3컷을 반환**(오류·빈 화면 없음)
- `action=pageprobe&id=영상ID` : 서버가 유튜브 페이지에서 실제로 무엇을 받았는지(바이트·상태·자막 트랙 수·히트맵 수) 확인하는 진단용
- 응답은 `API캐시`에 24시간 저장되고, 실행 시 `진단로그`에 `이벤트=리퍼포징`으로 1행 기록(`페이지='롱폼→쇼츠 3컷'`, `유입ref=영상ID`)

### 9-2. 프런트엔드

- 상단 탭 3개: `내 채널 진단` · `떡상 쇼츠 검색` · `롱폼→쇼츠 3컷`
- 결과: 원본 요약 카드(썸네일·제목·길이·조회수·신호 칩) + CUT 1~3 카드(구간·초·적합도·추천 제목·첫 3초 대본·근거·구간 내용) + `구간 바로 재생`(`?t=`) + `대본·타임코드 복사` + 하단 컷편집·자막 대행 업셀 카드
- 신호가 막힌 영상은 결과 상단에 안내 문구를 띄우고, 제목·후킹은 ‘챕터 기반’으로 표기

### 9-3. 비공개 테스트 잠금 (`web/config.js`)

```js
PREVIEW_LOCK: true,       // false 로 바꾸면 즉시 공개
PREVIEW_PASS: '<4자리>',  // 접속 코드 (값은 저장소에 그대로 있으니 필요 시 교체)
```

- 잠금 상태에서는 서비스 화면(헤더·탭·본문)을 `display:none`으로 감추고 잠금 화면만 표시하며, API 호출을 하지 않음
- 코드를 한 번 맞히면 그 브라우저는 `localStorage(sd_preview_ok)`로 계속 열림(브라우저 데이터 삭제 시 재입력)
- **한계**: 코드가 공개 JS에 있어 소스를 보는 사람은 우회할 수 있음(단순 차단용). 확실한 차단은 서버측 검증이나 호스팅 레벨 보호가 필요

### 9-4. v3 검증 (2026-11-28)

| 검증 | 결과 |
|---|---|
| 로컬 백엔드 단위 테스트 `tests/test_v3_backend.py` (quickjs로 Code.gs 실제 실행) | **55항목 전부 통과** — 정상/자막·챕터·댓글 전부 차단 fallback/댓글 꺼짐/2분 영상/잘못된 주소/30초 미만/캐시·로그/영상 없음 |
| `/exec?action=ping` | `version 3.0.0`, features에 `repurpose` 포함 |
| `/exec?action=repurpose&v=…aVCkZMH5Rco` | 3컷 반환, 챕터 11개 인식, 45초 내외 분산 |
| `/exec?action=pageprobe&id=…` | 페이지 702KB 수신 · 자막 트랙 6개 인식(단, timedtext 본문은 빈 응답) |
| 라이브 사이트 잠금 | 코드 입력 전 잠금 화면만 표시 → 틀린 코드 오류 → `1128` 통과 후 정상 진입 |
| 라이브 3컷 화면 | CUT 1~3 카드·구간 링크·복사 버튼·업셀 카드 렌더 확인 |

**자막 실패 원인**: Apps Script가 유튜브 페이지는 받지만(702KB), `timedtext` 본문은 빈 문자열로 돌아옵니다(2025년 이후 유튜브의 PO 토큰 요구).
그래서 현재 실서비스는 **설명란 챕터 + 댓글 타임스탬프 + 길이**로 3컷을 만들고, 자막 코드는 그대로 두어 접근이 풀리면 자동으로 쓰입니다.

## 10. 알려진 사항 / 다음 손볼 것

1. **검증용 리드 1건은 삭제**했습니다(`test-v2@shortsdoctor.local`). `리드DB`에는 실제 사용자 행(zhoma@naver.com)만 남아 있습니다. 진단로그에는 검증 중 발생한 이벤트(진단·검색·해제)가 남아 있습니다.
2. **`@taewonppa` 핸들은 없음**: 태원빠는 커스텀 핸들이 없어 `youtube.com/channel/UCgil4B6Ag7wC9j0nXLPEhpQ`로 입력해야 합니다.
3. **검색은 공개 엔드포인트**: `action=search`는 누구나 호출할 수 있어 하루 10,000유닛을 소진시킬 수 있습니다. 필요하면 `search`에 간단한 토큰(`?k=`)이나 호출 제한을 붙이세요.
4. **공개 연락처는 사이트에 노출하지 않음**: 검색 결과 화면에는 이메일/인스타를 표시하지 않고 `발굴채널`(관리자 전용)에만 저장합니다.
5. **관리자 화면**: `?admin=1` → 로컬 비밀번호 `sd-admin-2026`(config.js) → 서버 데이터는 `ADMIN_KEY`(`sd-d8560c12`)를 따로 입력.
6. **API 키 교체**: Cloud 콘솔 `shortsdoctor` → 새 키 발급 후 스크립트 속성 `YT_API_KEY`만 갱신.
7. **GitHub 연결**: `needs_reauth` 상태라 이번에도 브라우저 GitHub 웹 업로드로 커밋했습니다(12커밋). CLI 푸시를 쓰려면 재인증 필요.

## 11. v3.5 추가 (2026-11-28 · 컷편집·자막 대행 신청 퍼널)

### 11-1. 새 시트 `대행문의` (12열)
`접수일시 · 문의ID · 이름 · 연락처 · 패키지 · 자막스타일 · 롱폼URL · 영상제목 · 추출3컷요약 · 요청사항 · 상태 · 개인정보동의`
- `setup()` 이 5번째 탭으로 자동 생성하고, `상태` 열에 드롭다운(신규/상담중/완료)을 건다.
- 실제 컬럼 순서는 스펙 그대로이며, `개인정보동의`(Y/N)는 동의 이력 보관용으로 끝에 덧붙였다.

### 11-2. 새 엔드포인트 `action=agency` (GET·POST)
- 프런트 모달이 `POST {type:'agency', …}`(text/plain) 로 보낸다. GET 파라미터로도 동일하게 접수된다.
- 필수: `name`(2자 이상) · `contact`(휴대폰 9~11자리 또는 카카오톡 ID 3자 이상) · `consentPrivacy`
- 기본값: 패키지 `3컷 전부 편집 상담`, 자막스타일 `깔끔 정보형`
- 접수번호 `AG-yyMMdd-HHmmss-###` 를 생성해 시트에 저장하고, `진단로그`에도 `이벤트=대행문의` 1행(ref=접수번호)을 남긴다.
- 같은 연락처·같은 영상으로 다시 접수하면 새 행 없이 기존 접수번호를 `duplicate:true` 로 돌려준다.

### 11-3. 관리자
- `action=agencies&key=ADMIN_KEY` → 대행문의 목록
- `action=admin&key=ADMIN_KEY` → 통계(대행문의 건수 포함)·리드·로그·발굴채널·대행문의 통합 응답
- `stats` 에 `agencies`, `todayAgencies` 추가
- `?admin=1` 화면: `대행문의 (n)` 탭 + `쇼츠닥터_대행문의_YYYYMMDD.csv` 다운로드

### 11-4. 프런트엔드
- `config.js` `CUT_CTA`: 패키지 3종(무료 중심) · `kakaoLink` · `freeNote` · `captionStyles`
  - `packages[].price` 가 비면 `무료` 배지, 값을 넣으면 그 값이 그대로 가격 배지가 된다(지금은 전부 무료).
  - `kakaoLink` 를 채우면 접수 완료 화면에 오픈카톡 버튼이 자동으로 붙는다.
- 3컷 결과 하단 CTA → **대행 신청 모달**: 롱폼 URL·영상 제목·CUT 1~3 타임코드가 자동 입력되고, 이름·연락처·패키지·자막 스타일·요청사항을 넣어 접수한다. 완료 화면에 접수번호 표시.
- 떡상 검색 결과 하단에도 대행 신청 진입점을 붙였다.
- 개인정보 수집·이용 동의 체크는 필수(수집 항목·보관 6개월 안내 접이식).

### 11-5. v3.5 검증 (2026-11-28)
| 검증 | 결과 |
|---|---|
| 백엔드 `tests/test_agency_backend.py` (quickjs + 메모리 시트) | **61항목 전부 통과** — setup 탭 생성/헤더, GET·POST 접수, 검증 실패 4종, 중복 방지, 카톡ID, 관리자 목록·통계·admin 통합, 값 절단 |
| 기존 `tests/test_v3_backend.py` 회귀 | 55항목 전부 통과 |
| 라이브 `/exec?action=ping` | version 3.5.0, features에 agency·agencies·admin 포함 |
| 라이브 접수 → `대행문의` 시트 저장 → 관리자 탭·CSV | 확인 — 접수번호 `AG-261128-153516-695` 로 시험 접수 후 시트·관리자 탭·CSV(`쇼츠닥터_대행문의_20261128.csv`) 확인, **검증 행은 대행문의·진단로그 모두 삭제 완료** |
| 모바일 390×844 | 이 작업 환경에는 브라우저 런타임 라이브러리가 없어 Playwright 로컬/모바일 실행이 불가했습니다. 대신 실서버에서 PC 흐름(잠금 해제→3컷→모달 자동입력→접수→관리자)을 끝까지 검증했고, 모바일은 CSS(`@media max-width:620px`, 모달 카드 `max-width:430px`) 기준으로만 확인했습니다. 아이폰에서 한 번 열어 봐 주세요. |

### 11-6. 배포본과 저장소 Code.gs 의 차이 (알아 둘 것)
이번에는 Apps Script 편집기에서 **구간 교체(찾기·바꾸기)** 방식으로 반영했습니다. 그래서 배포본(버전 8)은 저장소 `Code.gs` 와 다음 두 곳만 다릅니다.
1. 파일 맨 위 주석의 버전 표기가 아직 `v3.0.0` (동작과 무관)
2. `getStats_()` 에 `agencies`·`todayAgencies` 집계가 없음 → `action=stats` 응답에 그 두 필드가 빠집니다. `action=admin` 의 `agencyCount` 는 `agencies` 목록 길이로 계산하므로 관리자 화면·CSV 에는 영향이 없습니다.
저장소의 `Code.gs` 를 편집기에 새로 통째로 붙여넣고 다시 배포하면 두 차이 모두 사라집니다.
