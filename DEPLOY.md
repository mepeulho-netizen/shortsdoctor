# 쇼츠닥터 실연동 배포 기록 (2026-11-28 · v4.0.0)

정적 웹앱(쇼츠닥터) + YouTube Data API v3 + Google Sheets DB(Apps Script 웹앱)로 구성한 실서비스입니다.
**v3에서 롱폼 1편 → 쇼츠 3컷 추출(`action=repurpose`)과 비공개 테스트 잠금(접속 코드)을,
v3.5에서 컷편집·자막 대행 신청 퍼널(`action=agency` + `대행문의` 시트 + 관리자 탭·CSV)을 추가했고,
v4에서 브라우저 안에서 9:16 쇼츠 mp4를 직접 만드는 `쇼츠 자동 편집` 탭을 추가했습니다.**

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
| `ADMIN_KEY` | 관리자 키 (값은 스크립트 속성 화면 또는 `showAdminKey()` 로그에서만 확인. 문서·저장소에 적지 말 것). 교체는 `rotateAdminKey()` 실행 |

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
  config.js             API_BASE, TYPES, CTA, VERSION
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
| 라이브 사이트 잠금 | 코드 입력 전 잠금 화면만 표시 → 틀린 코드 오류 → 올바른 코드 입력 후 정상 진입 |
| 라이브 3컷 화면 | CUT 1~3 카드·구간 링크·복사 버튼·업셀 카드 렌더 확인 |

**자막 실패 원인**: Apps Script가 유튜브 페이지는 받지만(702KB), `timedtext` 본문은 빈 문자열로 돌아옵니다(2025년 이후 유튜브의 PO 토큰 요구).
그래서 현재 실서비스는 **설명란 챕터 + 댓글 타임스탬프 + 길이**로 3컷을 만들고, 자막 코드는 그대로 두어 접근이 풀리면 자동으로 쓰입니다.

## 10. 알려진 사항 / 다음 손볼 것

1. **검증용 리드 1건은 삭제**했습니다(`test-v2@shortsdoctor.local`). `리드DB`에는 실제 사용자 행(zhoma@naver.com)만 남아 있습니다. 진단로그에는 검증 중 발생한 이벤트(진단·검색·해제)가 남아 있습니다.
2. **`@taewonppa` 핸들은 없음**: 태원빠는 커스텀 핸들이 없어 `youtube.com/channel/UCgil4B6Ag7wC9j0nXLPEhpQ`로 입력해야 합니다.
3. **검색은 공개 엔드포인트**: `action=search`는 누구나 호출할 수 있어 하루 10,000유닛을 소진시킬 수 있습니다. 필요하면 `search`에 간단한 토큰(`?k=`)이나 호출 제한을 붙이세요.
4. **공개 연락처는 사이트에 노출하지 않음**: 검색 결과 화면에는 이메일/인스타를 표시하지 않고 `발굴채널`(관리자 전용)에만 저장합니다.
5. **관리자 화면**: `?admin=1` → 서버 `ADMIN_KEY` 입력(서버가 직접 검증). 2026-12-13 부터 config.js 에는 관리자 비밀번호를 두지 않습니다.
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

## 12. v4 추가 (2026-11-28 · 브라우저 9:16 쇼츠 자동 편집기)

### 12-1. 무엇이 늘었나
- 상단 탭 4번째 `✂️ 쇼츠 자동 편집` (`data-tab-btn="edit"`, `#viewEdit`, `?tab=edit` 으로 바로 진입)
- 원본 영상 파일(MP4·MOV·WebM) 드래그&드롭 → 시작~끝 구간 자르기 → 화면 모드 2종(블러 배경 / 세로 꽉 채우기) → 상단 후킹 제목 + 하단 자막 + 강조 색 → **진행률(%) → 완성 mp4 미리보기 · 즉시 다운로드**
- `롱폼→쇼츠 3컷` 카드마다 `이 구간 바로 편집` 버튼: CUT 의 시작·끝 초, 추천 제목, 첫 3초 후킹 대본이 자동 입력된 상태로 편집 탭으로 이동(원본 롱폼 링크도 프리필 배너에 표시)
- 파일은 서버로 전송되지 않습니다(브라우저 메모리 안에서만 처리). 서버비 0원.

### 12-2. 엔진 선택 (중요 · 삽질 기록)
| 시도 | 결과 |
|---|---|
| `@ffmpeg/ffmpeg@0.11.6` + `@ffmpeg/core@0.11.0` (단일스레드) | **실패** — 라이브러리가 내부 워커 통신에 `SharedArrayBuffer` 를 요구. GitHub Pages 는 COOP/COEP 헤더가 없어 `SharedArrayBuffer is not defined` 로 즉사 |
| `@ffmpeg/ffmpeg@0.12.10` UMD + `classWorkerURL`(blob) + UMD 코어 | **실패** — `classWorkerURL` 은 워커를 `{type:'module'}` 로 띄우므로 `importScripts` 불가 → `failed to import ffmpeg-core.js` |
| `@ffmpeg/ffmpeg@0.12.10` + ESM 워커·ESM 코어 | 워커 LOAD 응답이 오지 않아 멈춤(무한 대기) |
| **자체 워커(`assets/js/ffworker.js`) + `@ffmpeg/core@0.12.6` UMD 단일스레드** | **성공** — 같은 출처 클래식 워커에서 `importScripts(코어)` → `createFFmpegCore({mainScriptUrlOrBlob: 코어URL#base64(wasmURL)})` → `exec/FS` 직접 제어. **SharedArrayBuffer 0개** |

- CDN 이중화: `unpkg` → `jsdelivr` 순서로 시도(`assets/js/ffmpeg-client.js` 의 `CDN_LIST`).
- 코어 파일: `ffmpeg-core.js`(약 114KB) + `ffmpeg-core.wasm`(**약 32MB**, 첫 1회만 내려받음).
- 메시지 프로토콜: `load·exec·write·read·unlink` (대용량 배열은 transferable 로 전달).

### 12-3. 한글 자막 = Canvas → 투명 PNG → overlay
FFmpeg `drawtext` 는 폰트·한글 조합에서 깨지므로 쓰지 않습니다.
1. `editor.js` 의 `drawTextLayer()` 가 1080×1920 캔버스에 제목 바(좌측 강조 막대 + 반투명 박스)와 하단 자막(강조색 박스, 밝기에 따라 글자색 자동 반전)을 그림
2. `canvas.toBlob('image/png')` → `ov.png` (배경 투명)
3. FFmpeg `overlay=0:0:eof_action=repeat` 로 영상 위에 합성
- 같은 `drawTextLayer()` 를 실시간 9:16 미리보기에도 재사용 → 미리보기와 결과물이 동일
- 폰트는 페이지가 이미 쓰는 Pretendard(`fonts/*.otf`, 같은 출처) → `document.fonts.load('800 92px Pretendard')` 로 로드 보장

### 12-4. FFmpeg 명령 (실제 동작 확인본)
```
-ss {시작} -t {길이} -i in.{ext} -i ov.png
-filter_complex
  블러: [0:v]split=2[b1][f1];
        [b1]scale=W/4:H/4:force_original_aspect_ratio=increase,crop=W/4:H/4,gblur=sigma=8,scale=W:H,setsar=1[bg];
        [f1]scale=W:H:force_original_aspect_ratio=decrease,setsar=1[fg];
        [bg][fg]overlay=(W-w)/2:(H-h)/2[base];
        [base][1:v]overlay=0:0:eof_action=repeat,format=yuv420p[v]
  크롭: [0:v]scale=W:H:force_original_aspect_ratio=increase,crop=W:H,setsar=1[base];[base][1:v]overlay=0:0:eof_action=repeat,format=yuv420p[v]
-map [v] -map 0:a? -c:a aac -b:a 128k
-c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -r 30 -movflags +faststart out.mp4
```
- 해상도: 1080×1920(기본) / 720×1280(고속). 모바일에서는 720p 가 기본.
- 오디오가 없는 파일은 첫 시도 실패 후 `-an` 으로 자동 재시도.
- 진행률: 코어의 `progress` 값은 파일에 Duration 이 없으면 음수/NaN 이라 쓰지 않고, **stderr 의 `time=HH:MM:SS` 를 파싱해 컷 길이로 나눈 값**을 %로 표시(10~98%).
- 30fps 고정(`-r 30`): MediaRecorder 로 만든 webm 처럼 tbr 이 1000 인 입력에서 프레임이 30배로 늘어나는 것을 막습니다.

### 12-5. 배포 (GitHub 연결이 needs_reauth 라 CLI 푸시 불가 → 브라우저 웹 업로드, 3커밋)
| 커밋 | 파일 |
|---|---|
| `feat(v4): 쇼츠 자동 편집기 JS …` | `assets/js/app.js`, `ui.js`, `editor.js`, `ffmpeg-client.js`, `ffworker.js` |
| `feat(v4): 편집기 스타일 v4.css` | `assets/css/v4.css` |
| `feat(v4): 9:16 쇼츠 자동 편집 탭 — index.html/config.js (VERSION 4.0.0)` | `index.html`, `config.js` |
> 저장소의 `web/` 폴더는 예전 작업 사본이며 이번에는 갱신하지 않았습니다(게시본은 저장소 루트). 로컬 원본은 `work/shorts-analyzer/web/`.

### 12-6. 검증 결과 (2026-11-28)
| 검증 | 결과 |
|---|---|
| 로컬 E2E `tests/e2e_v4.py` (Playwright + 실제 ffmpeg.wasm 렌더) | **21/21 통과** — 탭 4개·잠금해제·파일인식·컷길이·미리보기 렌더·mp4 생성·다운로드 ftyp·3컷 편집 버튼·시작/끝/제목/후킹 자동입력·프리필 배너·모바일 넘침 없음·콘솔 에러 0 |
| 기존 회귀 `tests/e2e_v3_5.py` | **46/46 통과** (아래 12-7 수정 반영) |
| 실서버 720×1280 · 10초 컷 | 생성 성공 — `720×1280 · 00:10.0 · 0.9MB · 29.2초 소요`(엔진 첫 다운로드 포함), 다운로드 936,682바이트, 프레임 육안 확인(한글 제목·자막 선명, 위아래 블러) |
| 실서버 1080×1920 · 5초 컷 (`tests/live_v4_check.py`) | 생성 성공 — `1080×1920 · 00:05.0 · 0.9MB · 23.9초 소요`, 다운로드 950,226바이트, **콘솔 에러 0건** |
| 잠금 게이트 | 새 브라우저 컨텍스트에서 잠금 화면 표시 → 접속 코드 입력 → 통과 확인 |
| 3컷 → 편집 | 실서버에서 CUT 2 클릭 → `03:13 ~ 03:48`·제목 `드라이 · 이건 알고 가야 합니다`·후킹 `지금부터 35초, 드라이만 보세요.` 자동 입력, 원본 롱폼 링크 표시 |
| 세로 꽉 채우기 | 720×1280 · 3초 렌더 성공(438KB), 중앙 크롭 프레임 확인 |
| 속도(참고) | 720p 5초 ≈ 6초, 720p 10초 ≈ 12초, 1080p 5초 ≈ 10초(엔진 로드 후, 이 검증환경 기준) |

스크린샷: `tests/shots/40_edit_preview.png`, `41_edit_result.png`, `42_edit_prefill.png`, `43_edit_mobile.png`, `44_out_frame.png`, `45_live_frame.png`, `47_live1080_frame.png`, `48_crop_frame.png`

### 12-7. 이번에 같이 고친 것 / 알아 둘 것
1. **`tests/e2e_v3_5.py` 자체 버그 2건 수정**(제품 아님): ① `?tab=cut&u=` 에 영상 ID만 넘겨 파싱 실패 → 전체 URL 인코딩해 전달 ② 모달 닫기를 배경(`[data-close]`) 클릭 → 카드에 가려 클릭 불가 → 헤더 `.modal-close` 클릭.
2. **떡상 검색 화면에서 대행 모달을 열면** 이전에 분석한 롱폼 3컷 정보가 엉뚱하게 붙던 것을 비우도록 수정(`openAgencyModal` 에 명시적 빈 값 전달).
3. `tests/e2e_v2.py` 의 "상단 탭 2개" 단언을 4개로 갱신(탭이 늘어난 것은 의도된 변화).
4. **아이폰(사파리) 실기기 검증은 못 했습니다** — 이 환경에 iOS 가 없습니다. 모바일에서는 720p 가 기본이고 `playsinline/muted` 로 캔버스 미리보기를 쓰도록 해 두었으니, 실제 아이폰에서 한 번 열어 확인해 주세요. HEVC(.mov)는 사파리에서만 미리보기가 됩니다.
5. 첫 사용 시 32MB 엔진 다운로드가 있어 10~40초 대기가 필요합니다(이후 브라우저 캐시).
6. 변환은 CPU 로만 돌기 때문에 1080p 30초 영상은 1~3분 정도 걸립니다. 인코딩 중 탭을 닫으면 사라집니다.

## 13. v4.5 추가 (2026-11-28 · 맛있는 무료 편집 4종)

### 13-1. 무엇이 늘었나
편집 탭에 **5번 카드 `맛있는 편집`(무료 배지)** 를 추가하고 렌더 카드를 6번으로 밀었습니다.

| UI | id | 기본값 | 하는 일 |
|---|---|---|---|
| 무음 자동 점프컷 | `#edJumpCut` | ON | 0.35초 이상 무음을 잘라 이어 붙임 |
| 리듬 펀치 줌 | `#edDynZoom` | ON | 컷마다 1.00x ↔ 1.07x 교차 |
| 진행 게이지 바 | `#edProgressBar` | ON | 하단에 차오르는 진행 바 |
| 쇼츠 텐션 배속 | `#edTempo` | 1.1x | 1.0 / 1.1 / 1.2 (setpts + atempo) |

`config.js` `VERSION 4.5.0`, 에셋 캐시 갱신용 `?v=4.5.0`, 설정은 `EDIT.jumpCut / EDIT.zoom / EDIT.tempo / EDIT.progressBar`.
`PREVIEW_LOCK: true` · `PREVIEW_PASS` 는 그대로입니다(공개 JS 라 보안 장치는 아님).

### 13-2. 무음 점프컷 동작 방식
- **선택 구간만** 16kHz 모노 WAV 로 뽑아 분석합니다(`-ss {start} -t {dur} -i in -vn -ac 1 -ar 16000 -c:a pcm_s16le sd_snd.wav`).
  롱폼 전체를 `decodeAudioData` 로 메모리에 올리면 20분 영상에서 500MB 급이 되므로 구간만 뽑습니다(최대 90초 → 약 2.9MB).
- `AudioContext.decodeAudioData` 로 PCM 을 얻고, 실패하면 WAV 헤더를 직접 파싱하는 백업 경로로 넘어갑니다.
- 20ms 블록 RMS → 임계값 자동 계산: `max(0.006, min(0.03, noise10% × 3 + 0.002))`, 말소리가 아주 작은 녹음이면 `loud92% × 0.45` 로 낮춤.
  (`EDIT.jumpCut.threshold` 에 값을 넣으면 자동 계산 대신 그 값 사용)
- `minSilence 0.35초` 이상 빈 구간만 제거, 말소리 앞뒤 `pad 0.08초` 유지, 겹치는 구간 병합,
  최대 24컷(넘으면 가장 짧은 공백부터 합침), 0.12초 미만 자투리는 앞 컷에 붙임.
- 컷은 `[0:v]split → trim → …` / `[0:a]asplit → atrim → …` → `concat` 으로 이어 붙입니다.
- **안전 폴백**: 오디오 트랙이 없거나, 분석 결과 잘라낼 게 0.15초 미만이거나, 전부 무음이면 **한 컷**으로 만들고 UI에 그 이유를 표시합니다.
- 결과 표시: `무음 4.1초 제거 · 3개 컷 연결 · 1.1x 배속 · 예상 길이 00:08.1`

### 13-3. 펀치 줌
- 조각(컷)마다 `1.00x → 1.07x → 1.00x …` 교차. 컷이 3.5초보다 길면 3.5초 단위로 쪼개 교차(최대 40조각).
- 구현은 조각별 **정적 확대**: `scale=ZW:ZH:force_original_aspect_ratio=increase,crop=ZW:ZH` 로 키운 뒤 `crop=W:H` 로 되돌립니다.
- `zoompan` 은 프레임 중복·지터·속도 문제로 쓰지 않았습니다.

### 13-4. 텐션 배속
- 영상 `setpts=PTS/1.1`, 오디오 `atempo=1.1`. 1.0x 면 필터 자체를 넣지 않아 원본과 동일합니다.

### 13-5. 진행 게이지 바
- `ov.png` 에 트랙(흰색 20%, 12px)을 굽고, 강조색 한 줄 `bar.png` 를 `overlay=x='-W+W*t/D':y=H-h:eof_action=repeat` 로 밀어 넣어 시간에 따라 차오르게 합니다.
- `drawbox` 는 시간(`t`) 변수를 지원하지 않아 이 방식(와이프)을 씁니다. D = (남긴 길이 ÷ 배속) = 최종 길이.

### 13-6. 삽질 기록 (다음에 또 밟지 말 것)
| 증상 | 원인 | 해결 |
|---|---|---|
| `concat` 이 `Input link … (720x1280, SAR 1233:1232) do not match … (SAR 1:1)` 로 죽음 | 줌용 `crop` 이 DAR 유지하려고 SAR 를 바꿔 놓음 | 조각 필터 끝에 `setsar=1` 필수 (블러 경로에도 추가) |
| `zoompan` 결과가 덜컥거림 | 프레임 단위 확대 합성 | 조각별 정적 스케일로 대체 |
| 엔진 로드 직후 `FFMPEG_EXIT_1` 만 보임 | 원인 로그가 UI에 없었음 | `state.ffLogs` 에 최근 80줄 보관 → 오류 화면에 마지막 오류 3줄 표시 |

### 13-7. 검증 결과 (2026-11-28)
| 검증 | 결과 |
|---|---|
| 로컬 E2E `tests/e2e_v4_5.py` (Playwright + 실제 ffmpeg.wasm) | **26/26 통과** — 토글 기본값 3종·원본 인식·무음 4.1초 제거·3컷 연결·결과 8.17초·진행 바 픽셀(좌 강조/우 트랙)·펀치 줌 필터(scale 770:1370)·setpts/atempo·전부 OFF 재렌더(6.0초 그대로, 줌·배속·바 필터 없음)·콘솔 에러 0 |
| 기존 회귀 `tests/e2e_v4.py` | **21/21 통과** |
| 기존 회귀 `tests/e2e_v3_5.py` | **46/46 통과** |
| 실서버 `?tab=edit` · 1080×1920 · 네 기능 전부 ON | 원본 13.6초 → **8.17초**(무음 4.1초 제거 ÷1.1배속), `1080×1920 · 00:08.1 · 1.1x 배속 · 무음 4.1초 컷 · 0.4MB · 28.9초 소요`, 콘솔 에러 **0건** |
| 진행 바 | 결과 프레임 하단 픽셀이 재생 위치와 일치 (4.2초 지점에서 폭 51%가 강조색) |
| 다운로드 파일 | `tests/live_v45_1080.mp4` 420,876바이트 · `ftyp` 확인 · 8.17초 · H.264+AAC |

### 13-8. 테스트 자산 (다음 검증 때 재사용)
| 파일 | 역할 |
|---|---|
| `tests/make_test_media.py` | 실제 대화 음성 6초 클립 + 1.4~1.8초 무음을 섞어 13.5초 테스트 영상 녹화 (MediaRecorder, mp4) |
| `tests/remux_to_mp4.py` | ffmpeg.wasm 으로 H.264+AAC 클린 MP4 로 변환 → `tests/test_speech_silence_h264.mp4` (13.64초) |
| `tests/inspect_media.py` | 길이·해상도·오디오 RMS 타임라인 확인 |
| `tests/frame_grab.py` | 결과 mp4 프레임 캡처(재생 중 rVFC 캡처) |
| `tests/live_v4_5_check.py` | 실서버 1080p 렌더 검증 |

### 13-9. 배포 (GitHub 재인증 없이 웹 업로드)
`https://github.com/mepeulho-netizen/shortsdoctor/upload/main/{폴더경로}` 로 올리면 **그 폴더에 그대로** 들어갑니다(경로 버그 없음). 이후 raw 로 내려받아 로컬과 바이트 단위 `diff` 동일 확인.

| 커밋 | 파일 |
|---|---|
| `ee33232` | `assets/js/editor.js` |
| `1b737f3` | `assets/css/v4.css` |
| `84b87c6` | `index.html`, `config.js` |

- 저장소 `web/` 폴더는 예전 사본이라 이번에도 갱신하지 않았습니다(게시본은 저장소 루트).
- 아이폰(사파리) 실기기 검증은 여전히 못 했습니다. `decodeAudioData` 실패 시 WAV 직접 파싱 백업이 들어가 있으니 실제 아이폰에서 한 번 확인해 주세요.
