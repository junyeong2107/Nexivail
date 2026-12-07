# Nexivail Phase 5.2 · Chrome 웹 스토어 등록 준비

2026-12-06 KST · 기준 커밋 `0e73688d1f22e7b4e62d73413f8ec0ac27993182` · 제품 버전 0.5.1

이 보고서의 ZIP 수치는 최초 등록 준비판의 기록이다. 아래 이미지 링크는 보완판을 가리킨다. 최신 0.5.1의 ZIP 해시, 제3자 자료 재현 및 환경 검증 결과는 [최종 검증 보고서](FINAL_RELEASE_VERIFICATION_REPORT.md)에 있다.

## 등록 자료

[한국어 문안](listing-ko.md)과 [영어 문안](listing-en.md)에 제품명, 짧은 소개, 상세 설명, 권한의 사용 목적, 개인정보 보호, 카테고리 및 지원 안내를 정리했다. 단일 목적은 브라우징 중 보안과 개인정보 위험 신호를 확인하고 사용자가 선택한 로컬 보호 규칙을 적용하도록 돕는 것이다. 제안 카테고리는 개인정보 보호 및 보안이다. [변경 사항](release-notes.md) · [공식 등록 권장사항](https://developer.chrome.com/docs/webstore/best-listing) · [공식 등록정보 요건](https://developer.chrome.com/docs/webstore/program-policies/listing-requirements) · [스토어 카테고리](https://chromewebstore.google.com/category/extensions/make_chrome_yours/privacy)

공식 이미지 가이드 기준으로 128×128 스토어 아이콘과 스크린샷 최소 1개가 필요하다. 언어별로 최대 5개를 올릴 수 있으므로 두 언어에 1280×800 PNG 5개씩 준비했다. 소형 440×280 및 대형 1400×560 홍보 이미지는 가이드의 선택 자료다. 두 홍보 이미지는 문구 없이 같은 디자인으로 제작했다. 대시보드 입력 조건은 등록 담당자가 제출 시 재확인한다. [Chrome 웹 스토어 이미지 가이드](https://developer.chrome.com/docs/webstore/images) · [등록정보 대시보드](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)

| 자료 | 한국어 | 영어 |
| --- | --- | --- |
| 아이콘 128×128 | [PNG](assets/ko/icon-128.png) | [PNG](assets/en/icon-128.png) |
| 1. 대시보드와 URL 검사 | [PNG](assets/ko/01-dashboard.png) | [PNG](assets/en/01-dashboard.png) |
| 2. 도메인·광고·추적기 보호 | [PNG](assets/ko/02-protection.png) | [PNG](assets/en/02-protection.png) |
| 3. 개인정보 위험 검사 | [PNG](assets/ko/03-privacy.png) | [PNG](assets/en/03-privacy.png) |
| 4. 다운로드와 AI 모델 위험 안내 | [PNG](assets/ko/04-download-ai.png) | [PNG](assets/en/04-download-ai.png) |
| 5. 활동 기록과 설정 | [PNG](assets/ko/05-activity-settings.png) | [PNG](assets/en/05-activity-settings.png) |
| 소형 홍보 440×280 | [PNG](assets/ko/promo-small.png) | [PNG](assets/en/promo-small.png) |
| 대형 홍보 1400×560 | [PNG](assets/ko/promo-marquee.png) | [PNG](assets/en/promo-marquee.png) |

Chrome 158의 독립 프로필에서 실제 한국어·영어 팝업과 옵션 문서를 캡처하고 바깥에 제목과 기능 설명을 배치했다. URL과 개인정보 검사에는 루프백 시험 페이지를 사용했고, 다운로드는 합성 GGUF·CKPT 메타데이터를 기존 분석기와 UI에 전달했다. 다운로드 화면의 캡션에 합성 메타데이터 예시임을 표시했다. 화면 제작용 복사본에는 루프백 접근과 다운로드 시험 권한을 적용했다. 정식 ZIP은 기존 필수 권한과 선택 권한 구성을 사용한다. 스크린샷과 홍보 이미지는 투명 채널이 없는 RGB PNG, 아이콘은 사방 16px 이상을 투명하게 둔 RGBA PNG다.

## 개인정보 및 라이선스

[한국어 정책](public-policy/ko.html)과 [영어 정책](public-policy/en.html)은 기존 정책 초안과 0.5.1 데이터 처리 범위를 대조한 정적 HTML이다. 운영자명, 문의처, 시행일과 공개 URL은 확정 전으로 표시했다. [개인정보 공개 입력 자료](privacy-disclosure.md)에 0.5.1 정책 초안과 권한 설명을 연결했다. [공식 개인정보 대시보드 안내](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [Limited Use 정책](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

[라이선스 페이지](public-policy/licenses.html)에 배포판에 대응하는 MPL 2.0 PSL 소스와 생성 도구, EasyList·EasyPrivacy 입력과 CC BY-SA 3.0 변환 규칙, 저작권 고지를 [별도 ZIP](public-policy/third-party-data.zip)으로 연결했다. 고정 커밋의 PSL, EasyList, EasyPrivacy 원본 링크 3개는 HTTP 200을 확인했다. 별도 ZIP은 638,259바이트이며 SHA-256은 `09a96fbbe734aca757dd967a740cf6d5b05a38a7d24ddec37c4522f11f2424f4`이다. 공개 호스팅과 최종 URL에서의 비로그인 접근 확인은 출시 전 남은 작업이다. [MPL 2.0](https://mozilla.org/MPL/2.0/) · [EasyList 라이선스](https://easylist.to/pages/licence.html) · [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/legalcode)

## 배포 검증

로컬 패키지는 `dist/Nexivail.zip`이며 141,261바이트다. SHA-256은 `65041b737c029b1b7eb2f0b2bbb7835495b4bb9256641ae76bc3df1fec1c6b44`이다. README의 허용 목록 45개를 대조하고, ZIP에서 푼 각 파일의 SHA-256이 대응하는 `src/` 파일과 일치함을 확인했다. 최상위 Manifest는 제품 버전 0.5.1, MV3, 최소 Chrome 123, 필수 권한 4개와 선택적 `downloads`를 확인했다. CSP, 언어 리소스, 정적 DNR 규칙과 라이선스 고지를 확인했다. 스토어 이미지, 개발 문서, 시험 파일 및 별도 공개용 ZIP은 배포본에서 제외됐다.

기준 소스 대비 런타임 배포 파일의 변경은 Manifest 버전과 128px 아이콘이다. 서비스 Worker 및 분석기 실행 코드와 종속성은 기준판과 동일하다. CPU·메모리 비교 시험은 이 단계에서 수행하지 않았다.

| 시험 | 결과 |
| --- | --- |
| Node.js 24.23.0 | 146개 통과 |
| Node.js 26.14.0 | 146개 통과 |
| Chrome 123.0.6312.122 및 158.0.8127.108 · 정식 ZIP | 격리 프로필에서 팝업과 다운로드 기본 비활성 상태를 확인했다. 루프백 요청에서 광고 10개·추적기 15개 호스트, 기능별 활성화, 사이트 예외, 정확 호스트 우선순위, Worker 자연 종료와 브라우저 재시작 이후 DNR을 확인했다. |
| 두 Chrome의 다운로드 회귀 시험 · 격리 모의 권한 경로 | 합성 입력으로 권한 거부·승인, 결과 표시, 24시간·10개 검색 조건, 비활성화 시 결과 폐기와 권한 제거 경로를 확인했다. |

실제 툴바 `activeTab`, Chrome 다운로드 권한 확인창, 정상 공개 사이트 호환성, 화면 읽기 프로그램, 1·4·8시간 시험은 미검증이다. 최종 공개 정책의 운영자·문의처·시행일·공개 주소와 데이터 공개 입력을 확인한 뒤 출시 승인 여부를 판단한다. [출시 전 확인 절차](pre-release-checklist.md)
