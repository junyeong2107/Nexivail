# 호환성

0.5.1 등록 보완에서는 Chrome 123.0.6312.122와 설치된 Chrome 158.0.8127.108의 격리 프로필에서 정식 권한 구성과 루프백 DNR을 확인했다. 두 버전에서 공개 사이트 검색과 로그인 양식, 영상·정적 리소스, 텍스트 다운로드 및 공개 API를 비교했다. 실제 툴바, 네이티브 다운로드 확인창과 화면 읽기 프로그램은 미검증이다. [최종 검증 결과와 수동 절차](store/FINAL_RELEASE_VERIFICATION_REPORT.md#chrome과-접근성)

최소 지원 버전은 **Chrome 123**이다. 이는 확장 실행 하한이며, 일상 사용에는 보안 지원이 제공되는 최신 Chrome을 사용한다. Phase 3.2는 Chrome for Testing 123.0.6312.122와 설치된 Chrome 158.0.8127.89에서 검증했다.

| 사용 기술 | 지원과 판단 |
| --- | --- |
| MV3, 모듈 Worker, CSP | MV3는 Chrome 88부터 제공된다. Manifest의 `background.type: module`과 정적 ESM import를 사용한다. Worker가 재시작해도 최상위 리스너를 등록하고 저장소를 다시 읽는다. [Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/basics) · [생명주기](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) |
| `activeTab`, `tabs.query` | 한시적 `activeTab` 권한으로 접근 가능한 주소만 읽는다. `tabs.query`의 Promise는 Chrome 88 이상, `pendingUrl`은 Chrome 79 이상에서 문서화됐다. 추가 `tabs`·호스트 권한을 요구하지 않는다. [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs) |
| 사용자 요청 양식 검사 | `scripting.executeScript`는 Chrome 88 이상, `world: ISOLATED`는 Chrome 95 이상, `InjectionResult.documentId`는 Chrome 106 이상이다. 정적 Content Script 없이 `activeTab`으로 부여된 접근만 사용한다. Chrome 내장 페이지나 스토어처럼 Chrome이 제한하는 페이지에는 검사가 실행되지 않는다. [Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting) · [Content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) |
| `storage.local.get/set` | MV3 Storage Promise는 Chrome 95 이상이다. Chrome 123 실환경에서 배열 키 일괄 읽기, 저장, 팝업 재로딩 후 복원을 확인했다. `setAccessLevel`은 Chrome 102 이상이다. 현재 Content Script가 없어 접근 수준 변경은 추가하지 않았다. [Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage) · [Chrome 95의 Storage 변경](https://developer.chrome.com/docs/extensions/whats-new#chrome_95_promise_support_for_storage_api) |
| 보호 활동 기록 | Chrome 123에서 기존 Storage Promise API와 Worker의 `crypto.randomUUID()`, `TextEncoder`를 사용한다. 세대는 로컬 삭제 동시성 확인에만 쓰고 활동 조회 응답에 포함하지 않는다. [보호 활동 검증](PHASE_3_4_REPORT.md) |
| `chrome.runtime.sendMessage()` 및 `onMessage` | 확장 컨텍스트 송신 Promise는 Chrome 99 이상이다. 수신부는 `sendResponse()`와 리터럴 `return true`를 사용한다. Chrome 148 이후 `browser` 네임스페이스와 리스너 Promise가 제공되지만 후자는 순차 배포가 명시되어 있다. `chrome`과 기존 비동기 응답 방식은 계속 지원된다. [Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging) · [Runtime API](https://developer.chrome.com/docs/extensions/reference/api/runtime) · [browser 전환](https://developer.chrome.com/docs/extensions/develop/concepts/browser-namespace) |
| 동적 DNR 규칙 | `getDynamicRules`와 `updateDynamicRules`의 Promise는 Chrome 91 이상이다. RE2 검증용 `isRegexSupported`는 Chrome 87, Promise는 91 이상이다. 차단처럼 안전한 동적 규칙의 한도는 Chrome 121부터 30,000개이며 regex 규칙은 1,000개까지다. Chrome 123에서 규칙 설치와 실제 차단을 확인했다. [DNR API](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |
| DNR 조건 | 긴 호스트 조건에 사용하는 `requestDomains`는 Chrome 101 이상이다. `RuleCondition.responseHeaders`는 Chrome 128 이상, `topDomains`는 Chrome 145 이상이므로 3.1에서 사용하지 않는다. 최소 지원 버전은 123이다. [DNR RuleCondition](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-RuleCondition) |
| 정적 DNR 규칙과 사이트 예외 | Chrome 123에서 `rule_resources`, `getEnabledRulesets()`, `updateEnabledRulesets()`, `getAvailableStaticRuleCount()`와 ID로 필터링한 `getDynamicRules({ruleIds})`를 실행했다. `requestDomains`, `initiatorDomains`, `excludedInitiatorDomains`는 Chrome 101 이상이다. Chrome 120 이상에서는 정적 규칙 세트 최대 100개 선언 및 50개 활성화, 정적 규칙 30,000개 보장이 적용된다. 추가 가용량은 브라우저 상태에 따라 달라진다. [DNR API 및 한도](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |
| JavaScript 및 DOM | `Object.hasOwn`은 Chrome 93 이상이다. `URL`, `normalize`, Unicode 속성 정규식, `replaceAll`, 옵셔널 체이닝, `textContent`, `replaceChildren`과 `i18n`을 쓰는 팝업·Worker 경로는 Chrome 123 실환경에서 확인했다. [Object.hasOwn 호환성 데이터](https://web-platform-dx.github.io/web-features-explorer/features/object-hasown/) · [i18n](https://developer.chrome.com/docs/extensions/reference/api/i18n) |
| 팝업 스타일 | `color-scheme`과 `light-dark()`를 사용한다. 최종 하한은 `light-dark()`를 지원하는 Chrome 123으로 정했고 Manifest에 명시했다. Chrome 123에서 기능 지원과 실제 팝업 스타일 적용을 확인했다. [Chrome 123](https://developer.chrome.com/blog/new-in-chrome-123) · [Manifest의 지원 버전](https://developer.chrome.com/docs/extensions/reference/manifest/minimum-chrome-version) |

### 도메인 보호의 프로토콜 범위

DNR의 `resourceTypes`는 요청의 종류를, `regexFilter`는 요청 URL을 검사한다. 종류 열거에 `websocket`이 포함되어 있지만 규칙은 `http://` 또는 `https://`로 시작하는 URL에만 일치한다. `ws://` 및 `wss://`는 Phase 3.1 보호 범위 밖이다. HTTP·HTTPS에서는 정확 호스트, 포트, 끝점, IDN, IPv4·IPv6 및 하위 도메인 구분이 유지된다. [DNR 리소스 유형과 조건](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#type-ResourceType)

Chrome 123에서는 실제 팝업·메시지·Storage에 합성 탭 데이터를 공급했다. Chrome 158에서는 같은 회귀 경로와 루프백 활성 탭 동작, Worker 중지 후 재시작 경로를 분리해서 확인했다. 공개 사이트, 다른 확장과의 동시 사용, 스토어 설치 패키지는 이번에 검증하지 않았다.

Phase 3.2에서는 배포 호스트명을 루프백으로 매핑해 HTTP·HTTPS 차단과 WS/WSS 통과를 확인했다. 광고·추적기 세트 동작은 제3자 요청 및 지정 유형으로 제한한다. Chrome 및 다른 확장 프로그램의 독립 정책은 실제 요청 결과에 영향을 줄 수 있다. [Phase 3.2 브라우저 시험](PHASE_3_2_REPORT.md)

로컬 IntelliJ IDEA의 JDK 21 설정은 유지했다. 개발·테스트는 Node.js 24.23.0 LTS가 기본이며 26.14.0 LTS에서도 검증했다. Node는 브라우저 런타임이나 배포 ZIP의 의존성이 아니다. [Node.js 릴리스 정책](https://nodejs.org/en/about/previous-releases)

## Phase 3.5 호환성 재검증

Chrome 123.0.6312.122 및 158.0.8127.89에서 배포 구성으로 정확 호스트 보호, 정적 필터, Worker 자연 종료 및 재시작을 시험했다. 최소 Chrome은 123이다. 실제 툴바 클릭을 통한 `activeTab` 부여는 수동 검증 항목이다. 루프백 호스트 접근을 허용한 별도 시험본을 사용한 결과는 종합 보고서에서 확인할 수 있다. [브라우저별 시험 범위](PHASE_3_5_REPORT.md)

## Phase 4.1 화면 호환성

Manifest V3와 최소 Chrome 123을 유지했다. 팝업은 386px 너비와 570px 높이 상한으로 설계했으며 내용은 내부 스크롤을 사용한다. 테마는 CSS `color-scheme`, `light-dark()`와 시스템 설정을 이용한다. Chrome은 실제 툴바 팝업을 800×600px까지 허용한다. [Chrome action](https://developer.chrome.com/docs/extensions/reference/api/action#popup) · [Phase 4.1 검증](PHASE_4_1_REPORT.md)

## Phase 4.2 다운로드 API

최소 Chrome 123과 Manifest V3를 유지한다. 다운로드 검사에는 `downloads.search()`의 `limit`, `startedAfter`, `orderBy`를 사용한다. 선택적 권한은 버튼 클릭에서 요청한다. 알려지지 않은 Chrome 위험 코드는 미확인으로 처리한다. [다운로드 API](https://developer.chrome.com/docs/extensions/reference/api/downloads) · [권한 API](https://developer.chrome.com/docs/extensions/reference/api/permissions)

## Phase 4.3 검증 범위

0.4.2는 Manifest V3와 최소 Chrome 123을 유지한다. 기존 ES Modules 및 정적 모듈 불러오기 방식을 사용한다. 선택적 다운로드 권한과 실제 결정 상태를 구분하고, 실제 권한 확인창과 격리 시험본의 결과를 별도로 기록한다. [통합 검증 보고서](PHASE_4_3_REPORT.md)

## Phase 5.1 출시 후보

최소 Chrome 123을 유지한다. 기록 대기 뒤 문서 식별자를 다시 확인하며 기존 로컬 스크립트 주입 경로를 사용한다. [Chrome 123·현재 Chrome 비교](PRIVACY_PERFORMANCE_AND_STABILITY_REPORT.md)

0.5.0은 0.4.2의 MV3, 최소 Chrome 123, ES Modules, CSP와 권한을 유지한다. [출시 후보 검증 보고서](PHASE_5_1_REPORT.md)에는 실행한 시험을, [출시 체크리스트](store/pre-release-checklist.md)에는 툴바·권한 창·공개 사이트 및 장시간 시험의 상태와 재현 절차를 기록했다.
