# Chrome 웹 스토어 개인정보 보호 입력 자료

2026-12-06 KST 기준으로 검토한 0.5.1 제출 초안이다. 제출 전에 실제 대시보드의 항목명과 질문을 확인한다. 공개 정책 주소·운영자·문의처·시행일은 출시 책임자가 확정한다. [개인정보 항목 작성 안내](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [데이터 공개 요건](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)

공개용 정적 정책 초안은 [한국어](public-policy/ko.html)와 [영어](public-policy/en.html)로 제공한다. 데이터 처리 범위는 기준판과 동일하며, 시크릿 항목 제외는 Chrome의 응답을 받은 뒤 Nexivail에서 수행한다고 두 언어에 명시했다. 독립 공개 위치에서 로그인 없이 두 정책과 [라이선스 자료](public-policy/licenses.html)에 접근할 수 있는지는 배포 승인 뒤 확인한다. [게시 전 준비 절차](pre-release-checklist.md#정책과-라이선스-게시-준비)

## 단일 목적 입력문

사용자가 웹을 탐색할 때 보안 및 개인정보 관련 위험 신호를 확인하고, 선택한 로컬 보호 규칙을 적용할 수 있도록 지원하는 경량 브라우저 확장 프로그램.

English: Helps users identify security and privacy risk signals while browsing and apply local protection rules they choose.

## 설치 전 눈에 띄게 공개할 데이터 설명

Nexivail은 팝업을 열면 현재 탭 주소를 기기에서 분석합니다. 개인정보 검사 버튼을 누르면 해당 페이지의 양식 구조와 제출 속성을 확인합니다. 선택적 다운로드 권한을 승인한 뒤 검사를 요청하면 Chrome의 최근 24시간 다운로드 중 최대 10개의 메타데이터를 분석합니다. 사용자가 설정한 보호 옵션과 예외를 로컬에 보관하며, 활동 기록을 켠 경우에만 분 단위 시간과 작업·결과 코드를 최대 200개, 7일 및 32 KiB까지 저장합니다. 검사 원본과 결과는 외부로 전송하지 않습니다.

English: Nexivail analyzes the current tab address on your device when you open the popup. Clicking the privacy inspection button checks the page's form structure and submission attributes. If you grant the optional downloads permission and request an inspection, Nexivail analyzes metadata for up to ten Chrome downloads from the past 24 hours. Protection preferences and exceptions are stored locally. If you turn on activity logging, it stores up to 200 minute-level timestamps and operation and result codes for up to seven days and 32 KiB. Inspection inputs and results are never sent off your device by Nexivail.

게시 전 설치 화면에서 공개 문구가 잘 드러나는지 확인한다. 개인정보 검사·선택 권한·기본값이 꺼진 활동 기록의 실제 선택 화면을 함께 검토한다. Chrome이 요구하는 명시적·충분한 동의가 어떤 경로에서 성립하는지 제출 책임자가 확인한다. [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq/) · [공개 및 동의 요건](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)

## 데이터 항목 제안

공식 정책은 로컬 처리도 공개 대상으로 본다. 아래는 공개된 정책과 코드에 근거한 보수적 매핑이다. 대시보드가 동일한 개념을 별도 항목으로 분리하면 해당 항목에도 반영한다.

| 데이터 유형 | 권장 공개 및 근거 |
| --- | --- |
| 웹 방문 활동 / Web history | **예.** [활성 탭 검사](../../extension/src/background/inspection.mjs)의 현재 URL, 파생 호스트와 등록 가능 도메인, 다운로드 검사에서 읽는 최초·최종 주소를 공개한다. 방문 목록을 읽는 `history` 권한과 URL 저장은 없다. |
| 웹사이트 콘텐츠 / Website content | **예.** [양식 검사](../../extension/src/content/privacy-inspector.mjs)가 DOM의 제한된 구조, 필드 유형, 전송 속성을 처리한다. 필드 값과 페이지 본문은 읽지 않는다. |
| 사용자 활동 / User activity | **예.** 사용자가 활동 기록을 켠 경우에만 보호 설정 변경 및 검사 작업과 결과를 기록한다. 클릭 스트림, 키 입력, 스크롤 또는 네트워크 요청별 관찰은 없다. [활동 기록 관리자](../../extension/src/background/activity-manager.mjs) · [로컬 저장 및 보존](../../extension/src/storage/activity-store.mjs) |
| 다운로드 정보 | **명시 공개.** [다운로드 검사](../../extension/src/background/download-inspection.mjs)의 파일명·로컬 경로, URL, MIME, 완료 상태, Chrome 위험 코드와 범위 확인용 시각은 일시 처리한다. 파일명 확장자는 AI 모델·직렬화 데이터·체크포인트 후보 안내에도 사용한다. 별도 항목이 제공되면 표시한다. 파일 내용은 읽지 않는다. |
| 설정과 테마 | **명시 공개.** 차단·예외 호스트, 보호 옵션, 다운로드 활성 여부와 테마를 `storage.local`에 저장한다. 동기화와 외부 전달은 없다. [설정](../../extension/src/storage/settings.mjs) · [테마](../../extension/src/ui/theme.mjs) |
| 개인 식별·인증 정보 | **직접 수집 항목 없음.** 확장이 식별자·비밀번호·토큰을 별도 필드로 수집하지 않는다. 주소나 다운로드 경로의 원본 문자열에는 식별 정보가 포함될 수 있다. 이 원본의 로컬 일시 접근을 정책에 공개한다. 현재 URL의 사용자 정보는 존재 여부를 판정하고 값은 반환하지 않는다. 실제 대시보드가 이러한 원본의 일시 접근을 해당 유형으로 정의하면 그 유형도 명시한다. |
| 금융·결제, 건강, 개인 통신, 위치 | **전용 수집 없음.** 관련 API 또는 양식 입력값을 사용하지 않는다. IP 주소를 지리 위치로 변환하지 않는다. |
| 외부 전송 및 원격 코드 | **없음.** 로컬 API와 패키지된 코드·규칙만 사용한다. 확장 페이지 CSP의 `connect-src 'none'`을 유지한다. [Manifest](../../extension/src/manifest.json) |

권한 정당화는 [권한별 코드 및 대체 가능성](../PERMISSIONS.md)에 있다. 대시보드에 기입할 정책 URL은 로그인 없이 접근 가능한 공개 페이지여야 한다. 비공개 소스 저장소를 공개 전환할 필요 없이, 운영자가 승인한 별도 공개 위치에 확정된 두 언어 정책을 제공한다. [정책 URL과 데이터 인증 안내](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
