# WorkToolkit Desktop 1.0.1 · 브라우저 확장 · 개발자용 설명서

[운영자용](operator.md) · [유저용](user.md) · [상세 안내](../README.md)

## 개발 환경과 소스

데스크톱은 Desktop/desktop.py, browser.py, documents.py에서 화면·브라우저·문서 처리를 확인한다. test_desktop.py와 test_collection.py로 변경 부분을 검사한다.

## 검증

확장은 WorkToolkit/manifest.json의 권한과 적용 사이트를 확인한다. Chrome과 Whale 테스트 프로필에서 기존 탭을 새로고침해 버튼 중복을 확인한다.
