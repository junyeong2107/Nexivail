# Chrome 권한과 데이터 처리

| 권한 | 사용 목적 | 처리 범위 |
| --- | --- | --- |
| `activeTab` | 사용자가 요청한 활성 탭의 주소 검사 | 사용자가 확장을 실행한 탭에서 Chrome이 제공하는 주소를 메모리에서 검사한다. 팝업에는 호스트와 분석 결과만 표시한다. |
| `storage` | 프로필별 사용자 설정 보존 | 표시 옵션, 보호 상태의 저장 의도, 차단 호스트와 정확 호스트 예외를 `chrome.storage.local`에 보관한다. |
| `declarativeNetRequest` | 사용자가 활성화한 HTTP·HTTPS 도메인 차단 | Chrome이 검증된 호스트에 해당하는 요청을 처리한다. Chrome의 권한 목록에는 **모든 페이지의 콘텐츠 차단**(영문 *Block content on any page*) 경고가 문서화되어 있다. |

네트워크의 차단 동작에는 `declarativeNetRequest`와 `block` 액션을 사용한다. 선언적 규칙을 적용할 때 페이지의 호스트 접근 권한이 필요하지 않다. 확장에는 상시 `host_permissions`, `tabs`, `webRequest`, `webRequestBlocking`, `declarativeNetRequestFeedback`, `downloads`, `scripting`, `unlimitedStorage`가 없다. 정식 배포 기능은 디버깅 API에 의존하지 않는다. [Chrome 권한 목록](https://developer.chrome.com/docs/extensions/reference/permissions-list) · [DNR 권한](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#permissions)

확장은 요청별 이벤트를 수집하지 않는다. 저장·등록하는 데이터는 사용자가 제공한 호스트와 로컬 설정이다. 전체 방문 URL, 요청 헤더·본문, 쿠키, 인증 정보, 차단 이력과 차단 횟수는 수집하지 않는다. 런타임 서버와 외부 전송 경로가 없으며 기존 확장 페이지 CSP를 사용한다.

웹 스토어 제출 시 활성 탭 분석과 사용자가 선택한 로컬 도메인 보호를 설명한다. 개인정보처리방침에는 프로필의 차단·예외 목록과 주소의 일시적 로컬 처리를 반영하고 권한 사용 목적을 개발자 대시보드에 기재한다. [웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
