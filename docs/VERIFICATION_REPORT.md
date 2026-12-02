# Nexivail 1~3단계 검증 보고서

검증 기준은 `main`의 `96a7f60`과 그 위의 안정화 변경이다. 현재 Manifest 버전은 0.2.0이다. **1·2단계의 구현 범위를 검증했고, 3단계 실시간 보호는 미구현 상태다. 4단계 진입을 보류한다.**

## Git 및 파일 구조

- 작업 시작 시 작업 트리와 스테이징 영역은 깨끗했다. 미추적 소스는 없었으며, 무시 대상은 로컬 `.idea/`와 `Nexivail.iml`이었다.
- `36d32a7`에서 1단계가 기록됐고, `bc72350`은 IDE 파일 5개를 추적에서 제외했다. `f45f929`의 `src/` 이동은 14개 모두 `R100`이었다. `96a7f60`은 2단계 엔진과 목록 설정을 추가했다. 실시간 보호 모듈 또는 규칙을 추가하거나 삭제한 이력은 확인되지 않았다.
- `src/manifest.json`, Worker 및 팝업 진입점, 모듈 import, HTML·CSS·JS 연결과 한국어·영어 번역 경로를 확인했다. `AGENTS.md`의 작업 규칙과 기존 폴더 구조를 유지했다.

## 단계별 검증

| 범위 | 결과 |
| --- | --- |
| 1 · 확장 등록 및 팝업 | Chrome 158에서 MV3 확장, 모듈 Worker와 팝업을 로드했다. 팝업 표시, 스타일, 재검사 이벤트와 한국어·영어 UI를 확인했다. |
| 1 · 활성 탭 | DevTools Protocol로 확장 버튼과 같은 기본 작업을 실행했다. `chrome.tabs.query`를 대체하지 않고 두 루프백 탭에서 각 호스트를 확인했다. 루프백 페이지의 `history.pushState` 이후 팝업 재검사도 확인했다. |
| 1 · 저장 및 복원 | Worker를 종료한 뒤 팝업 메시지로 새 Worker가 시작되고 저장된 값이 복원됨을 확인했다. Chrome을 종료·재실행한 뒤 임시 프로필에 동일 ID의 압축 해제 확장을 다시 로드해 호스트 표시 설정과 두 목록이 유지됨을 확인했다. |
| 1 · 실패 상태 | 권한을 얻지 못한 주소, 미지원 스킴, 대기 중인 다른 주소가 제공된 경우를 검사 불가로 처리한다. 모의 Chrome API 실패가 원본 오류 문구를 팝업에 전달하지 않는지 검증했다. |
| 2 · 보안 엔진 | URL 정규화와 유효성, IPv4·IPv6, IDN, 브랜드 경계, 인증 문맥, 위험 근거와 합산을 테스트했다. 평범한 IDN, 로컬 IP, 보호 도메인, 인증 단어만 있는 경로의 오탐 방지를 포함했다. HTTP와 HTTPS는 별도로 표시하고 점수에 가감하지 않는다. |
| 2 · 목록과 예외 | 로컬 설정에서 정확한 호스트를 비교하며 예외 → 사용자 차단 → 알려진 위험 목록 순서다. 팝업에서 저장, 잘못된 입력의 저장 거부, 우선순위를 확인했다. 알려진 위험 목록 매칭은 합성 데이터로 검증했다. 배포 카탈로그의 위험 목록은 비어 있다. |
| 3 · DNR과 요청 차단 | 위험 도메인·광고·추적기 차단, DNR 규칙 파일·동적 등록, 기능별 토글, 규칙 예외, 추가·삭제 및 ID 충돌 처리 모두 미구현이다. 팝업의 차단 목록은 호스트 일치 표시를 제공한다. |
| 3 · 관측 및 활동 기록 | 제3자 요청 분석, 개인정보 유출 의심 요청 경고 및 활동 기록 저장·삭제 경로가 없다. 실시간 규칙의 재시작 복원 및 탭 간 상태 관리는 검증할 구현이 없다. 1단계 로컬 설정 복원과 구분한다. |

## 재현한 오류와 수정

| 증상 | 원인 및 변경 |
| --- | --- |
| 저장소가 응답하기 전에 탭이 바뀌면 다른 탭의 결과가 표시될 수 있었다. | `src/background/inspection.mjs`에서 설정 저장소 응답을 기다린 뒤 탭을 조회하던 순서를 바꿨다. 검사 요청 즉시 탭 조회를 시작하고 설정 읽기와 동시에 처리한다. |
| 대기 중인 다른 URL이 제공되어도 이전 주소의 점수가 표시됐다. | 같은 파일에서 마지막으로 확정된 `Tab.url`과 `Tab.pendingUrl`이 다른 경우 결과를 표시하지 않는다. Chrome이 권한 때문에 `pendingUrl`을 제공하지 않는 탐색은 구분할 수 없으므로, 팝업의 결과는 마지막으로 접근 가능한 확정 주소 기준이다. [Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#type-Tab) |
| 문자열 배열이 허용된 메시지 타입으로 변환될 수 있었다. | `src/background/worker.mjs`에서 발신 ID와 팝업 URL 검증을 유지하고, 핸들러를 조회하기 전에 타입을 문자열로 제한했다. 사용자 웹사이트에서 악용되는 경로는 확인되지 않았다. |
| 목록당 200개 제한 이내여도 최장 DNS 호스트의 끝점과 CRLF 때문에 유효한 입력이 거부됐다. | `src/core/domain-validator.mjs`가 끝점과 CRLF를 포함해 최대 51,200자의 입력을 허용한다. `src/popup/index.html`과 `src/popup/popup.mjs`에서 팝업 입력 한도를 동일 상수로 사용한다. |
| 기본 CSP는 현재 기능에 불필요한 스크립트 네트워크 연결이나 기본 폼 제출을 제한하지 않았다. | `src/manifest.json`의 확장 페이지 CSP에서 로컬 스크립트만 허용하고 객체 로드, `connect-src`, `base-uri`, 기본 폼 제출을 차단했다. Chrome에서 루프백 연결이 `connect-src`에 의해 차단됐고, 기존 목록 저장이 동작했다. [Manifest의 CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy) |

기존 주석을 유지했다. `tests/inspection.test.mjs`와 `tests/risk-engine.test.mjs`에 앞의 네 오류를 재현하는 테스트를 추가했다. `README.md`, `docs/ARCHITECTURE.md`, `ROADMAP.md`에 실제 구현 범위와 검증 상태를 반영했다.

## 확장 보안과 데이터 처리

- DOM 출력은 `textContent`와 `createElement`를 사용한다. 검사 범위에 HTML 문자열 삽입, 동적 코드 실행, 외부 스크립트, 콘텐츠 스크립트 주입, 외부 메시지 핸들러는 없다.
- URL의 사용자 정보는 필드 유무만 판단한다. 사용자 정보 값, 경로, 쿼리, 프래그먼트는 저장하거나 표시하지 않는다. 쿠키·인증 토큰·폼·요청 본문에 접근하지 않는다. 활동 기록을 남기는 코드도 없다.
- 검사 결과는 현재 UI에만 제공한다. 로컬 저장소에는 호스트 신호 표시 설정과 사용자가 입력한 차단·예외 호스트를 저장한다. 검토한 실행 파일에서 외부 전송 코드와 하드코딩된 인증 정보는 발견되지 않았다.
- 요청 권한은 `activeTab`, `storage` 두 가지다. 호스트 권한, `debugger`, `tabs`, DNR 피드백, 요청 감시 권한을 선언하지 않는다. 브라우저 자동화에 사용한 CDP는 확장 코드와 배포 파일에 포함되지 않는다. [activeTab 권한](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
- 런타임 외부 라이브러리와 외부 보안 데이터 피드가 없다. 게시 전 외부 목록을 추가하는 경우 출처, 라이선스와 상업적 이용·재배포 가능 여부를 따로 확인한다.

## 검증 결과와 남은 브라우저 확인

| 검증 | 실제 수행 결과 |
| --- | --- |
| Node.js 24.15.0 `node --test` | 기존 15개와 회귀 테스트 4개, 총 19개 통과. Chrome API를 대체한 테스트와 순수 모듈 테스트가 포함된다. |
| Chrome 158.0.8127.37 | 실제 확장 작업으로 활성 탭 주소 2개와 루프백 SPA 주소 변경 후 재검사를 확인했다. 정상 상태와 검사 불가 상태를 확인했다. 한국어·영어 UI, CSP 적용, Worker 재시작, 동일 프로필 재시작 후 저장값을 확인했다. |
| Chrome 158의 합성 입력 | 실제 팝업과 저장소를 사용하되 탭 데이터만 대체했다. 사칭 근거와 점수, 정확한 목록 일치, 예외 우선순위, 유효하지 않은 목록의 저장 거부, 대기 중 탐색의 이전 결과 숨김을 확인했다. |
| 배포 ZIP | Manifest를 최상위에 둔 실행 파일 15개를 확인했다. 테스트, 문서, IDE 데이터는 들어가지 않았다. |

Google·NAVER·YouTube의 공개 페이지를 임시 Chrome 프로필에서 열어 확인하려 했으나 정상 로드 확인 단계가 시간 초과됐다. 세 사이트의 실제 호환성은 미확인이다. 실제 계정 로그인, 쇼핑몰·결제, AdBlock·uBlock Origin·Tampermonkey 동시 사용, 장시간 브라우저 세션 및 여러 창 간 탭 전환도 수동 검증이 남아 있다. 실제 악성 사이트에 접속하지 않았다. 알려지지 않은 URL과 국제화 문자 전체를 포괄하는 탐지 정확도는 이번 테스트에서 측정하지 않았다.

## 호환성과 성능

- 검사 기능은 사용자 동작으로 실행된다. 주기 타이머, 브라우저 전체 감시, 콘텐츠 스크립트, 외부 네트워크 통신이 없다. Worker에는 모듈당 메시지 리스너가 한 번 등록되며, 검사 결과를 전역에 보관하지 않는다.
- 두 목록에 각각 200개의 최장 호스트를 넣은 Node 모의 검사 200회에서 검사당 탭 조회 1회와 저장소 읽기 2회를 확인했다. 이 환경에서 중앙값은 1.94ms, 95백분위는 2.72ms였으며 설정 직렬화 크기는 약 100KiB였다. 실제 Chrome IPC 지연과 장시간 메모리 누수 측정은 별도로 필요하다.

## Chrome 웹 스토어 사전 검토

- 현재 Manifest V3와 번들 로컬 코드에서 동작하는 목적은 **사용자가 요청한 활성 탭 주소의 위험 신호 확인**이다. 권한을 현재 기능에 맞췄다. 배포 설명에는 검사 범위, HTTPS 표기의 의미, 점수와 실제 악성 여부의 차이 및 실시간 보호 미구현 상태를 정확히 표시해야 한다. [Chrome 확장 문서](https://developer.chrome.com/docs/extensions/) · [Chrome 웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [단일 목적과 최소 권한](https://developer.chrome.com/docs/webstore/program-policies/policies)
- 로컬 URL 처리와 사용자 입력 도메인 저장도 개인정보처리방침과 대시보드 공시의 대상이다. 공개 배포 전 실제 처리 과정과 맞는 방침, 사용자 안내와 동의 흐름을 확정한다. 원격 실행 코드는 포함하지 않는다. [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [원격 호스팅 코드 제한](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code)
- DNR은 MV3에서 선언형 차단에 사용할 수 있다. `onRuleMatchedDebug`와 `testMatchOutcome`은 압축 해제 개발용 기능이다. `getMatchedRules`에도 별도 권한 또는 특정 탭과 유효 시간의 제한이 있어 모든 요청을 관측할 수 없다. 서비스 워커가 자체 생성한 응답 및 CacheStorage 경로도 DNR 관측 범위에 한계가 있다. [DNR API](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
- `webRequestBlocking`은 일반 배포 MV3 확장의 차단 경로로 사용할 수 없다. 관측용 `webRequest` 역시 권한과 요청 범위의 제한을 받는다. 향후 관측을 구현할 경우 실제로 확인한 신호만 UI에 표시하고 인증 정보나 요청 본문은 수집하지 않는다. [webRequest API](https://developer.chrome.com/docs/extensions/reference/api/webRequest)

이 검토는 스토어 제출이나 승인 결과를 뜻하지 않는다. **4단계 진입 전에는 3단계 구현과 Chrome에서의 실시간 보호 검증이 필요하다.** 현재 작업은 1·2단계 안정화와 3단계 상태 확인이다.

## Phase 3.5 후속 검증

이전 검증 기록은 당시 구현 상태를 기준으로 한다. 0.3.5의 URL 분석, 실시간 차단, 개인정보 검사, 활동 기록에 대한 최신 검증과 이전 미검증 항목의 상태를 별도 보고서에 기록했다. [Phase 3.5 종합 검증](PHASE_3_5_REPORT.md)
