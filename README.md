# 쇼츠닥터 (ShortsDoctor) — 쇼츠 진단 · 추천 편집 · 협찬 유망주

채널 주소만 넣으면 최근 쇼츠를 분석해 **0~100점 등급 · 떡상 배율 · 업로드 리듬 · 참여율 · 처방 3가지**를 보여주고,
결과를 보는 과정에서 **리드(이름·이메일·연락처·운영유형)를 자동으로 DB에 쌓는 3단계 퍼널**이 붙어 있는 웹앱입니다.

```
work/shorts-analyzer/
├─ web/                     ← 웹앱 (정적 파일, 서버 없이 GitHub Pages/Vercel 배포 가능)
│  ├─ index.html            화면
│  ├─ config.js             ★ 설정 파일 (API 주소·관리자 비밀번호·동의·CTA 링크)
│  ├─ assets/js/core.js     입력 파싱 + 진단 알고리즘(5지표 100점) + 처방 생성
│  ├─ assets/js/api.js      데이터 계층 (Apps Script 프록시 / YouTube API 직접 / 샘플)
│  ├─ assets/js/store.js    로그·리드 저장, UTM, CSV
│  ├─ assets/js/ui.js       점수 링·차트·표·게이트 렌더
│  ├─ assets/js/admin.js    관리자 화면 (?admin=1)
│  ├─ assets/js/editor.js   ★ v4 쇼츠 자동 편집기 (9:16 렌더 · Canvas 한글 오버레이)
│  ├─ assets/js/ffmpeg-client.js  ffmpeg.wasm 클라이언트 (CDN 이중화)
│  ├─ assets/js/ffworker.js ffmpeg.wasm 단일스레드 워커 (SharedArrayBuffer 미사용)
│  ├─ assets/js/samples.js  샘플 채널 3종 (크리에이터 S / 매장 C / 브랜드 B)
│  ├─ assets/css/style.css  디자인 (1440px · 390px 반응형)
│  └─ fonts/                Pretendard 5종
├─ Code.gs                  ← Google Apps Script 백엔드 (시트 3개 자동 생성 + YouTube 프록시 + 캐시)
├─ tests/e2e.py             브라우저 자동검수 27개 항목 (Playwright)
├─ tools/test-core.js       진단 로직 단위 테스트
├─ tools/test-gas.js        Apps Script 모의 실행 테스트 28개 항목
└─ manual/                  한글 매뉴얼 생성기 (HWPX + PDF)
```

## 빠른 시작 (API 없이 화면부터)
```bash
cd web && python3 -m http.server 8100
# 브라우저에서 http://127.0.0.1:8100  → 샘플 채널 3종으로 전체 기능 확인
```

## 실제 채널 연결 (5분)
1. Google Cloud Console → 프로젝트 생성 → **YouTube Data API v3 사용 설정** → **API 키 발급**
2. script.google.com → 새 프로젝트 → `Code.gs` 전체 붙여넣기
3. 프로젝트 설정 → 스크립트 속성에 `YT_API_KEY` 추가
4. `setup()` 실행 (시트 3개 자동 생성, `ADMIN_KEY` 자동 생성)
5. 배포 → 새 배포 → **웹 앱 / 실행 계정 "나" / 액세스 "모든 사용자"** → `/exec` 주소 복사
6. `web/config.js` 의 `API_BASE` 에 그 주소 붙여넣기 → 배포

상세 절차·오류 대응·운영 플레이북은 **`downloads/쇼츠닥터_상용화_퍼널_및_운영매뉴얼.hwpx`(PDF 동봉)** 에 있습니다.

## 관리자
- `?admin=1` → Apps Script 스크립트 속성의 `ADMIN_KEY` 입력(서버가 직접 검증) → 리드DB / 진단로그 조회, 검색, **CSV 다운로드**
- 관리자 키는 `config.js`·문서·저장소에 절대 적지 않습니다. 교체는 Apps Script 편집기에서 `rotateAdminKey()` 실행.

## 테스트
```bash
node tools/test-core.js     # 진단 로직 (파싱·채점·경계값)
node tools/test-gas.js      # Apps Script doGet/doPost 모의 실행
python3 tests/e2e.py        # 실제 브라우저 1440x900 · 390x844 자동검수 (스크린샷: tests/shots)
python3 tests/e2e_v4.py       # v4 쇼츠 자동 편집기 — 실제 ffmpeg.wasm 렌더까지 21항목
python3 tests/live_v4_check.py # 실서버(GitHub Pages) 1080p 렌더 + 콘솔 에러 0 검증
python3 tests/e2e_v4_5.py      # v4.5 무음 점프컷·펀치줌·배속·진행바 26항목
python3 tests/live_v4_5_check.py # 실서버 v4.5 1080p 검증 (tests/live_v45_1080.mp4 저장)
```

## v4 쇼츠 자동 편집기 (2026-11-28)
- `✂️ 쇼츠 자동 편집` 탭: 영상 파일(MP4·MOV·WebM)을 올리고 구간·제목·자막만 넣으면 **9:16 mp4** 가 브라우저 안에서 만들어집니다(서버 업로드·서버비 0원).
- 화면 모드 2종: **블러 배경 9:16**(원본을 가운데, 위아래는 블러) · **세로 꽉 채우기**(중앙 크롭).
- 한글 자막은 FFmpeg `drawtext` 대신 **Canvas + Pretendard → 투명 PNG → overlay** 로 합성합니다(한글 100% 선명).
- `롱폼→쇼츠 3컷` 카드의 **이 구간 바로 편집** 버튼으로 시작·끝 시간·추천 제목·후킹 문구가 자동 입력됩니다.
- 엔진: `@ffmpeg/core 0.12.6` **단일스레드** + 자체 워커(`ffworker.js`). COOP/COEP 헤더가 없는 GitHub Pages 에서도 동작합니다(SharedArrayBuffer 미사용). 처음 한 번 32MB 내려받습니다.
- 설정은 `config.js` 의 `EDIT` 블록(기본 컷 길이·최대 길이·crf·프리셋·강조색).

## v4.5 맛있는 무료 편집 4종 (2026-11-28)
편집 탭 5번 카드에서 토글·배속만 고르면 아래가 자동으로 들어갑니다(전부 브라우저 안에서 계산, 서버비 0원).
- **무음 자동 점프컷**(기본 ON): 0.35초 이상 무음을 잘라 이어 붙입니다. 선택 구간만 16kHz WAV 로 뽑아 `AudioContext.decodeAudioData` 로 20ms 블록 RMS 를 보고 판단하며, 오디오가 없으면 한 컷으로 안전 폴백합니다. 결과에 `무음 X.X초 제거 · N개 컷 연결` 이 표시됩니다.
- **리듬 펀치 줌**(기본 ON): 컷마다 1.00x ↔ 1.07x 로 살짝 확대·복귀(3.5초 넘는 컷은 3.5초마다 교차).
- **쇼츠 텐션 배속**: 1.0x / 1.1x(기본) / 1.2x — `setpts` + `atempo`.
- **진행 게이지 바**(기본 ON): 하단에 재생 시간만큼 차오르는 강조색 바.
- 설정은 `config.js` `EDIT.jumpCut / zoom / tempo / progressBar`.

## v5 (2026-12-12) — 추천 편집 · 자막/BGM · 협찬 유망주

### 1. 떡상 쇼츠 검색
- 카드 썸네일·제목 = **유튜브 원본 새 탭**(`youtube.com/shorts/{id}`), 별도 `유튜브로 보기 ↗` 버튼.
- **채널명 클릭 → 페이지 이동 없이 모달**: 떡상한 이유 분석(노출 배율·떡상 비율·업로드 주기·반응도·길이·제목 패턴), 떡상 비율 %, 업로드 주기, 평균 조회수, 최근 영상 목록 + 바로가기.
- 데이터: 기존 Apps Script `action=channel` 재사용 (**재배포 불필요**) → 실패 시 검색 결과로 즉시 계산.

### 2. 쇼츠 추천 편집 (비선형 리믹스)
- 톤 전환: "3개 완성해 드립니다" → **"어디서 잘라야 할지 모르겠다면 추천 편집"**.
- 롱폼 1편 → 컷마다 **선정 이유**(후킹·전환점·댓글/챕터 근거) + **비선형 타임라인**(클라이맥스를 0~2초에 먼저 → 인트로 → 전개 → 마무리).
- **대본/타임스탬프 붙여넣기**만으로도 타임라인 생성(서버 불필요). 후킹 키워드가 가장 강한 줄을 맨 앞에 배치.
- 추천 화면에서 ←→로 순서 변경 → **"이 편집안으로 편집 스튜디오 열기"** → 그대로 FFmpeg 렌더.

### 3. 편집 스튜디오
- **멀티컷 타임라인**: 조각 추가/삭제, 드래그·↑↓ 순서 변경, 초 단위 미세조정, 무음 기준 자동 조각.
- **자막**: ON/OFF · Pretendard/Noto Sans KR/검은고딕/시스템 · 크기(작게~아주 크게, px 직접) · 모양 4종(외곽선/반투명 박스/형광 강조/2줄 하이라이트) · 미리보기 즉시 반영.
- **BGM**: `assets/audio` 의 직접 합성한 **CC0 트랙 4종**, 볼륨 슬라이더, `amix` 로 목소리와 실제 믹싱.
- **레퍼런스 쇼츠 스타일 학습**: 좋아하는 쇼츠 링크 1~5개(+MP4) → 컷 템포·점프컷 임계값·줌·배속·자막 스타일·BGM 무드를 **스타일 프로파일 #N**으로 추출. **채널명·계정·원본 URL은 표시·저장하지 않음**. 링크만 분석할 때는 길이/제목/댓글 기반 **추정**임을 UI에 명시하고, 정확한 컷 템포는 MP4 오디오 온셋 분석으로 계산.

### 4. 협찬 유망주 찾기 (브랜드 시딩)
- 키워드 자유 입력 + 예시 칩. **구독자 1만 미만**만 필터(200명 이상), 상위 8명은 채널 액션으로 최근 영상까지 정밀 분석.
- 카드: 평균 조회수(구독자 대비 배율) · **최근 떡상 비율(구독자 2배 이상)** · 업로드 주기 · 참여율 + **왜 지금 협찬하면 가성비인지 문장** 자동 생성.
- 공개 이메일 복사 / `mailto:` 메일 보내기, 인스타 핸들.
- **무료 4명 고정 + 5번째부터 잠금**(잠금 카드는 수치·이유는 보이고 연락처만 가림, DOM에도 이메일 미포함) → 멤버십 신청 모달(기존 `agency` 접수 엔드포인트 재사용).
- 인스타그램은 **공개 API가 없어 자동 수집하지 않음**을 명시하고, 담당자가 직접 저장하는 수동 DB만 제공.

### 검수 스크립트
```bash
python3 tests/e2e_v5_live.py           # 실API: 검색·채널모달·추천편집·대본·유망주·스타일
python3 tests/e2e_v5_editor.py         # ffmpeg.wasm 비선형 렌더(색 구간 픽셀 검증)·BGM·자막
python3 tests/e2e_v5_jumpcut_mobile.py # 무음 자동 조각·자막 4종·모바일 레이아웃
python3 tests/e2e_v5_misc.py           # 스타일 MP4 분석·데모·관리자
```

## 주의
- `config.js` 에는 **개인 전화번호·계정 정보를 넣지 마세요.** 공개 배포되는 파일입니다.
- YouTube API 키는 `config.js` 가 아니라 **Apps Script 속성**에 두는 방식(프록시)을 권장합니다.
- 수집한 개인정보는 동의 범위(진단·상담 목적) 안에서만 사용하고, 광고성 정보는 마케팅 동의자에게만 발송하세요.
