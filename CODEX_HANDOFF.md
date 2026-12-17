# WorkToolkit 인수인계

- 프로젝트 및 환경 — [jjkkkk/dinky-wonky-tool](https://github.com/jjkkkk/dinky-wonky-tool) main, Chrome 및 Whale Manifest V3 확장, JavaScript, Windows 업데이트 도구.
- 현재 버전 — [v3.3.3 배포 완료](https://github.com/jjkkkk/dinky-wonky-tool/releases/tag/v3.3.3). 실행 ZIP은 릴리스 본문에 연결했다. CharacterGate는 별도 프로젝트다.
- 주요 기능 — 주문과 장바구니 이미지 캡처, 영수증 자동 선택과 합본, 다중 탭 저장, 이카운트 작업기록.
- 소스 구조 — WorkToolkit/ 아래 manifest.json 및 worker.js가 단축키와 실행을 담당한다. capture-page.js와 result.js는 영역 감지와 저장, receipts.js와 receipt-detail.js는 영수증, batch.js는 일괄 처리, trace/는 팝업과 작업기록을 담당한다. 루트 Update.cmd와 Update.ps1은 기존 설치를 업데이트한다.
- 최근 변경 — 3.3.3에서 스크롤에 따라 상품 행이 교체되는 경우를 처리했다. [버전 기록](CHANGELOG.md)
- 검증 결과 — 모의 장바구니 선택 6건 중복 제거, 위치 복원, 상품 사진 영역, 배포 ZIP 대조 통과. 로그인한 네이버와 웨일에서 전체 동작은 미검증.
- 알려진 문제 — 장바구니 0건 현상의 실환경 해결 여부와 릴리스 첨부 권한을 확인해야 한다. [오류 기록](BUGS.md)
- 제작 예정 — [목록](ROADMAP.md)의 WT-05는 제안 단계다.
- 사용자 요구사항 — 판매자 사업자번호가 모두 같으면 네이버 기본 창에서 통합 원본을 저장하고 완료 시 새 영수증 창만 닫는다. 다른 사업자 또는 확인 불가 시 개별 저장한다. 단축키와 기존 설정을 보존한다.
- 다음 작업 및 승인 — 신규 구현 승인 없음. 최신 지침과 목록을 읽고 ‘제작’ 요청 시 명세를 제시한다. ‘확인’은 기본 명세만 승인하며, 번호와 제작 의사를 함께 밝히면 해당 제안까지 포함한다. 승인 후 구현, 검증, GitHub 배포 및 문서 갱신까지 진행한다. 소스 ZIP은 별도 요청 시에만 만든다.

## WorkToolkit Desktop

[WIN-01](ROADMAP.md#win-01-기본-명세) 1.0.0 명세 승인 대기. 네이버 장바구니, 주문내역, 영수증 관리와 이카운트 지출결의서 수집·병합을 한 프로그램에 포함한다. 원본 PDF 4개의 실제 경계와 브라우저 인쇄 대화상자 동작은 미확인이다. 아직 구현 및 배포 전이다.
