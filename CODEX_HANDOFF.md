# WorkToolkit 인수인계

- 프로젝트 및 환경 — [jjkkkk/Work_Tool](https://github.com/jjkkkk/Work_Tool) main, Chrome 및 Whale Manifest V3 확장, JavaScript, Windows 업데이트 도구.
- 현재 버전 — [v3.3.3 배포 완료](https://github.com/jjkkkk/Work_Tool/releases/tag/v3.3.3). 실행 ZIP은 릴리스 본문에 연결했다. CharacterGate는 별도 프로젝트다.
- 주요 기능 — 주문과 장바구니 이미지 캡처, 영수증 자동 선택과 합본, 다중 탭 저장, 이카운트 작업기록.
- 소스 구조 — WorkToolkit/ 아래 manifest.json 및 worker.js가 단축키와 실행을 담당한다. capture-page.js와 result.js는 영역 감지와 저장, receipts.js와 receipt-detail.js는 영수증, batch.js는 일괄 처리, trace/는 팝업과 작업기록을 담당한다. 루트 Update.cmd와 Update.ps1은 기존 설치를 업데이트한다.
- 최근 변경 — 3.3.3에서 스크롤에 따라 상품 행이 교체되는 경우를 처리했다. [버전 기록](CHANGELOG.md)
- 검증 결과 — 모의 장바구니 선택 6건 중복 제거, 위치 복원, 상품 사진 영역, 배포 ZIP 대조 통과. 로그인한 네이버와 웨일에서 전체 동작은 미검증.
- 알려진 문제 — 장바구니 0건 현상의 실환경 해결 여부와 릴리스 첨부 권한을 확인해야 한다. [오류 기록](BUGS.md)
- 제작 예정 — [목록](ROADMAP.md)의 WT-05는 제안 단계다.
- 사용자 요구사항 — 판매자 사업자번호가 모두 같으면 네이버 기본 창에서 통합 원본을 저장하고 완료 시 새 영수증 창만 닫는다. 다른 사업자 또는 확인 불가 시 개별 저장한다. 단축키와 기존 설정을 보존한다.
- 다음 작업 및 승인 — 확장판 신규 구현 승인 없음. 최신 지침과 목록을 읽고 ‘제작’ 요청 시 명세를 제시한다. ‘확인’은 기본 명세만 승인하며, 번호와 제작 의사를 함께 밝히면 해당 제안까지 포함한다. 승인 후 구현, 검증, GitHub 배포 및 문서 갱신까지 진행한다. 소스 ZIP은 별도 요청 시에만 만든다.

## WorkToolkit Desktop

[Desktop 1.0.0](https://github.com/jjkkkk/Work_Tool/releases/tag/desktop-v1.0.0) · WIN-01 기본과 1~3번 승인 및 배포. 기존 확장과 별도 유지한다.
- Desktop/desktop.py는 한글 UI와 전역 단축키, browser.py는 전용 브라우저 연결과 수집, documents.py는 병합과 책갈피, update.py는 업데이트, package.py와 launcher.c는 Windows x64 패키징을 담당한다.
- 전용 창에서 최초 로그인한다. 동일 사업자는 통합 원본, 다르거나 불명확하면 개별 저장한다. 결의서별로 문서와 참조 기안 및 첨부를 모으고 사용자 약칭을 적용한다.
- 모의 장바구니, 단일·복수 사업자, 결의서 두 건과 PDF 책갈피 검사 통과. Windows Actions에서 실행 창과 빌드 확인. 배포 ZIP 해시와 내부 파일 검사 통과.
- 다음 검증은 WIN-02, Windows 10/11 사용자 환경과 웨일, 다음 버전 업데이트와 복구다. 일반 브라우저 세션과 연결되지 않는다. 별도 양식과 스크립트 전용 첨부는 수동 저장한다. 추가 개발 승인 없음.

### 현재 Desktop 1.0.1 · GitHub Releases 배포 완료

기본 명세와 선택 1~3 전체 승인 및 반영. Desktop/browser.py가 네이버 작업 전 연결 검사와 재시도, 단계별 진단을 담당한다. documents.py는 같은 주문의 연속 상품 PNG를 모으고 desktop.py의 PdfPreview가 pypdfium2로 출력 PDF를 표시한다. 기존 PDF는 보존하며, 다시 배치할 때는 원본 PNG가 필요하다. 미리보기 편집은 이번 저장에 한정한다.
- test_desktop, test_collection, test_101 및 별도 복수 사업자 모의 검사 통과. 긴 옵션 사진과 마지막 줄, 브라우저 재연결과 실패 재시도, 책갈피 및 순서 확인. Windows Actions에서 미리보기 생성과 EXE 실행을 검사했다. 공개 ZIP 다운로드 및 해시 검사 완료.
- WIN-02/03 실사용 검증 남음. 전용 창 재연결이 종료된 탭과 로그인 복구를 보장하지 않는다. 로그인한 네이버·이카운트·웨일과 Windows 사용자 PC 업데이트 확인 필요. 추가 개발 승인 없음.

- 다음 제작 예정 — [ROADMAP](ROADMAP.md)의 6·7·9·10·11·12번 선택 완료. 1.1.0 기본 및 선택 1·3 승인, 구현과 배포 완료. 중단·이어하기 제외.

### 현재 Desktop 1.1.0 · 배포 완료

- Windows x64 독립 앱. 기존 창 캡처는 windows.py에서 Windows UI Automation으로 탭을 선택하고 화면을 캡처한다. 자동 수집은 전용 프로필로 진행한다. browser.py는 지정 탭, 주문별 합본과 진행 집계를 담당한다.
- controls.py는 대상 선택과 작업 관리, 진단 ZIP 미리보기, 업데이트를 연결한다. activity.py는 사용자 PC의 SQLite 이력과 허용 항목만 추출한 진단 자료를 담당한다. update.py는 설치본 검증 후 새 버전을 별도 경로에서 실행하고 준비 상태 확인 뒤 전환한다. 1.0.1에서 처음 업그레이드할 때는 새 폴더에서 직접 실행한다.
- 로컬 12개 테스트와 Windows 실행·기본 화면 검사, 공개 ZIP 다운로드 및 해시 검증 통과. 실제 로그인된 업무 사이트와 일반 웨일·크롬 탭 접근, 사용자 PC에서의 이후 버전 자동 전환은 실환경 확인이 필요하다. WIN-02/03 유지. 추가 제작 승인 없음.

### 다음 작업 · WIN-06

전용 업무 창 및 재연결 기능을 모두 제거하고 기존 탭 선택으로 통일한다. 과거 전용 창 유지 계획은 폐기한다. 1.2.0 기본 명세와 선택 제안 작성 완료. 구현 승인 대기 중이다.
