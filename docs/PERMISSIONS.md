# Chrome 권한과 데이터 처리

| 권한 | 사용 목적 | 처리 범위 |
| --- | --- | --- |
| `activeTab` | 사용자가 요청한 활성 탭의 주소 검사 | 사용자가 확장을 실행한 탭에서 Chrome이 제공하는 주소를 메모리에서 검사한다. 팝업에는 호스트와 분석 결과만 표시한다. |
| `scripting` | 명시적 개인정보 위험 검사 | 활성 탭의 최상위 프레임에서 로컬 함수로 양식 속성만 확인하고, 문서 확인용으로 DOM 접근이 없는 함수를 실행한다. 페이지 입력값은 접근 범위에 포함하지 않는다. |
| `storage` | 프로필별 설정과 선택적 작업 기록 보존 | 표시 옵션, 보호 설정, 차단 호스트·예외를 `chrome.storage.local`에 보관한다. 활동 기록을 켜면 별도 키에 분 단위 시각, 작업 코드와 결과 코드만 보관한다. |
| `declarativeNetRequest` | 사용자가 활성화한 HTTP·HTTPS 도메인 차단 및 광고·추적기 필터링 | Chrome이 정확 호스트의 요청과 선별된 제3자 광고·추적기 요청을 처리한다. Chrome 권한 경고는 **모든 페이지의 콘텐츠 차단**(영문 *Block content on any page*)이다. |

차단에는 DNR `block`을 사용한다. 필터링 예외는 `allow`와 원본의 제한된 문서 예외에 한해 `allowAllRequests`를 사용한다. 상시 호스트 권한, `tabs`, `webRequest`, `webRequestBlocking`, `declarativeNetRequestFeedback`, `downloads`, `cookies`, `history`, `clipboardRead`, `debugger`, `unlimitedStorage`는 요구하지 않는다. [Chrome 권한 목록](https://developer.chrome.com/docs/extensions/reference/permissions-list) · [DNR 권한](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#permissions)

확장은 요청별 이벤트를 수집하지 않는다. 저장·등록하는 데이터는 사용자가 제공한 호스트와 로컬 설정이다. 전체 방문 URL, 요청 헤더·본문, 쿠키, 인증 정보, 차단 이력과 차단 횟수는 수집하지 않는다. 런타임 서버와 외부 전송 경로가 없으며 기존 확장 페이지 CSP를 사용한다.

웹 스토어 제출 시 활성 탭 분석과 사용자가 선택한 로컬 도메인 보호·광고·추적기 필터링을 설명한다. 개인정보처리방침에는 프로필의 차단·예외 목록과 주소의 일시적 로컬 처리를 반영하고 권한 사용 목적을 개발자 대시보드에 기재한다. [웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

0.3.3의 추가 권한 설명에는 팝업 버튼, 검사 대상 최상위 문서, 일시적으로 처리하는 양식 대상 스킴·정규화 호스트 및 필드 유형, 결과의 미저장·외부 미전송을 기재한다. 양식 원문, 입력값, 사이트 저장소, 요청 본문과 헤더는 처리하지 않는다. [Chrome 웹 스토어 Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

0.3.4 스토어 데이터 공개 항목에는 활동 기록이 기본 비활성이고, 명시적 선택 시에만 최대 200개·32 KiB·7일간 기기에 저장하며 조회·새 기록 저장 시 만료분을 정리한다고 적는다. 끄거나 전체 삭제를 확인하면 삭제된다. 개인정보 검사에는 작업 종류와 제한된 결과 코드만 사용한다. 도메인, 경로, 탭·문서 ID, 입력 정보와 요청별 차단 결과는 활동 기록에 포함하지 않는다. 동기화, 외부 전송 및 백업 경로가 없다. [데이터 공개 요건](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)

## Phase 3.5 권한 재검증

0.3.4와 0.3.5의 Manifest를 비교했다. 버전 필드를 제외한 권한, 호스트 접근 설정, CSP 및 런타임 엔트리의 값이 모두 일치했다. 개인정보 검사 완료 뒤 활동 기록 저장이 지연되는 시험에만 별도 루프백 시험본을 사용했다. 제품 ZIP에는 기존 `activeTab` 및 `scripting` 경로가 적용된다. [시험 범위와 수동 권한 확인](PHASE_3_5_REPORT.md)

## Phase 4.1 페이지별 메시지

Manifest 권한과 CSP는 0.3.5 구성을 유지했다. Worker는 확장 ID 및 정확한 내부 페이지 URL을 확인한다. 설정 페이지는 목록 조회 및 두 양식의 저장만 요청할 수 있다. 개인정보 검사, 활성 탭 URL 검사, 활동 기록 관리는 팝업에서 시작한다. 테마는 `storage.local`의 별도 키에 저장한다.

## Phase 4.2 선택적 다운로드 권한

`downloads`는 `optional_permissions`에 등록된다. 사용자가 보호 화면에서 활성화를 누를 때 팝업이 직접 권한을 요청한다. 승인과 기능 활성화는 별개로 확인한다. 기능을 끄면 설정을 먼저 끄고 권한 제거를 요청한다. 제거 실패 시 검사 기능은 꺼진 상태로 유지되며 현재 권한을 표시한다. 검사 버튼을 누를 때에만 최근 기록을 조회하고 전체 경로·URL·다운로드 ID·MIME 원문은 UI나 Storage에 전달하지 않는다. [권한 선언](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions) · [사용자 개인정보](https://developer.chrome.com/docs/extensions/develop/security-privacy/user-privacy)

## Phase 4.3 비활성화 실패 복구

선택적 다운로드 권한은 사용자가 활성화 버튼을 눌렀을 때 팝업에서 요청한다. 비활성화 요청은 Worker가 설정에 반영하고 권한 제거까지 수행한다. 제거 실패 또는 승인 중 팝업 종료로 권한만 남은 경우 보호 화면에서 기능이 꺼져 있음을 표시하며 남은 권한 제거를 다시 요청할 수 있다. 검사 결과의 저장 범위와 필수 권한·CSP는 동일하다.
