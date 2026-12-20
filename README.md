# Nexivail

**Nexivail은 웹을 이용하는 과정에서 마주치는 위험 신호를 사용자가 직접 확인하고, 필요한 보호 기능을 선택할 수 있도록 설계한 로컬 중심 브라우저 보안 프로젝트다.**

## 기획 의도

### 개발 배경과 해결하려는 문제

웹사이트가 HTTPS를 사용하거나 익숙한 브랜드 이름을 표시하더라도 사이트의 신뢰성이 보장되지는 않는다. 유사 도메인과 복잡한 URL, 개인정보를 입력하는 양식의 제출 방식, 다운로드 파일의 유형 등은 일반 사용자가 일상적인 탐색 과정에서 판단하기 어려운 요소다. 광고·추적기 차단과 URL 검사 역시 서로 다른 문제이며, 하나의 검사 결과만으로 전체 위험을 판단하기 어렵다.

보안을 위해 설치한 확장 프로그램 자체가 과도한 접근 권한을 요구하거나 민감한 이용 정보를 수집한다면 또 다른 개인정보 노출 위험이 생길 수 있다. 이에 Nexivail은 위험을 알리는 기능뿐 아니라 보안 도구 자체의 권한, 데이터 처리 범위, 오탐 가능성, 자원 사용량도 설계 대상으로 삼는다.

### 핵심 설계 방향

| 해결하려는 문제 | Nexivail의 접근 |
| --- | --- |
| 피싱·사칭 주소의 판단 어려움 | URL 구조, 등록 가능 도메인, 브랜드 유사성, 인코딩 등 여러 신호를 구분해 판단 근거를 표시한다. |
| 개인정보 제출 과정의 불투명성 | 사용자가 요청하면 현재 문서의 양식 선언을 검사하여 암호화되지 않은 제출, GET 방식 및 외부 출처 제출 등의 위험 가능성을 안내한다. |
| 다운로드와 AI 모델 파일의 불확실성 | 사용자 요청에 따라 다운로드 메타데이터와 Chrome 경고를 확인하고, 직렬화 데이터·체크포인트를 포함한 파일 유형별 주의점을 제시한다. |
| 원치 않는 도메인·추적 요청 | Chrome의 선언적 요청 차단 기능과 사용자가 관리하는 차단·예외 목록을 활용하며 실제 규칙 적용 상태를 구분해 표시한다. |
| 보안 도구 자체의 개인정보 위험 | 브라우저 내 처리를 기본으로 하고 필요한 권한만 사용한다. 전체 방문 주소, 입력값, 인증 정보는 수집·저장·전송하지 않는다. 활동 기록은 기본적으로 비활성화한다. |
| 보호 기능으로 인한 사용성 저하 | 선택 가능한 보호 기능과 예외 설정을 제공하고, 분석 지연·메모리·CPU·Worker 수명 및 회귀 시험을 통해 자원 사용과 호환성을 검증한다. |

### 대상 사용자와 제품의 가치

일상적인 웹 탐색에서 의심스러운 주소나 개인정보 제출 위험을 이해하려는 사용자, 외부 자료·개발 도구·AI 모델을 자주 다운로드하는 사용자, 브라우저의 보호 설정을 직접 통제하려는 사용자를 대상으로 한다. 특정 위험 신호를 발견했을 때 이유를 확인하고 행동을 결정할 수 있도록 하는 것이 목표다. 모든 위협을 자동으로 차단하거나 안전을 보증하는 제품을 지향하지 않는다.

### 확장성과 개발 원칙

- **설명 가능한 판단:** 규칙 기반 위험 점수, 목록 일치, Chrome의 경고, 검사 불가 상태를 구분한다. 확인하지 못한 위험을 안전하다고 표시하지 않는다.
- **로컬 우선 및 최소 권한:** Chrome Manifest V3의 기본 기능을 활용하며 기본 보호 기능이 계정·서버 응답에 의존하지 않도록 한다.
- **기능별 책임 분리:** 분석 엔진, 브라우저 API 제어, 저장소, UI, 규칙 데이터를 분리한다. Phase 6.1의 Spring Boot·MySQL 기반도 확장 프로그램과 독립적으로 구성한다.
- **검증 중심 개발:** 기능 추가 전후의 회귀 시험과 성능 측정, 의존성·라이선스 검토를 통해 변경의 영향을 확인한다. 측정하지 않은 성능이나 탐지율은 보장하지 않는다.

### 현재 범위와 한계

Chrome 확장 0.5.1은 규칙 기반 위험 안내와 선택형 보호 기능을 구현한 출시 후보다. 내장 알려진 위험 도메인 목록은 비어 있으며 광고·추적기 차단은 선별된 규칙에 한정된다. URL 점수는 악성 확률이 아니고 인증서 검증, 실제 양식 제출 감시, 다운로드 파일 내용·악성코드 검사까지 수행하지 않는다. 실제 공격 탐지율이나 전체 사이트 호환성을 검증했다는 의미도 아니다.

Phase 6.1에서는 별도 백엔드와 데이터베이스의 로컬 통합 검증을 완료했다. 현재 확장 프로그램과 서버는 연결되어 있지 않다. 외부 위협 데이터의 검증된 갱신, 선택적 설정 동기화, 계정 및 이용 권한 관리는 향후 설계 후보이며 실제 도입 시 개인정보 보호, 데이터 출처와 라이선스, 운영 비용, 장애 대응 및 정확성을 별도로 검증한다.

[현재 구현과 로드맵](ROADMAP.md) · [권한 및 데이터 처리](docs/PERMISSIONS.md) · [확장성 검토](docs/architecture/EXTENSIBILITY_REPORT.md) · [백엔드 기반 검증](docs/PHASE_6_1_REPORT.md)

Phase 6.1은 별도 Java 21·Spring Boot 백엔드와 MySQL 마이그레이션을 추가한다. Chrome 0.5.1은 기존 방식으로 실행하고 배포한다. [백엔드 실행](backend/README.md) · [MySQL 준비](database/README.md) · [검증 결과](docs/PHASE_6_1_REPORT.md)

Phase 5.2.1에서 향후 백엔드·설정 동기화·위협 데이터·이용 권한을 위한 확장 경계를 검토했다. 0.5.1의 배포 구성은 기존 로컬 기능을 그대로 사용한다. [아키텍처 검토와 설계 초안](docs/architecture/EXTENSIBILITY_REPORT.md)

0.5.1은 기존 보호 기능을 유지하는 Chrome 웹 스토어 등록 후보다. [한국어 등록 문안](docs/store/listing-ko.md) · [English listing](docs/store/listing-en.md) · [등록 자료 및 최종 ZIP 검증](docs/store/FINAL_RELEASE_VERIFICATION_REPORT.md) · [출시 체크리스트](docs/store/pre-release-checklist.md) · [한국어 개인정보처리방침 초안](docs/store/public-policy/ko.html) · [English privacy policy draft](docs/store/public-policy/en.html)

0.4.1부터 보호 화면에서 선택적 다운로드 위험 검사를 켤 수 있다. 검사 버튼을 누르면 최근 24시간의 다운로드를 최대 10개 분석한다. 파일 형식과 URL 메타데이터에서 찾은 신호 및 Chrome이 제공한 경고를 별도로 표시한다. [Phase 4.2 검사 범위와 검증](docs/PHASE_4_2_REPORT.md)

0.5.0은 파일명으로 AI 모델·직렬화 데이터·체크포인트 후보를 구분하고, 신뢰할 수 없는 직렬화 파일을 불러올 때의 코드 실행 가능성을 안내한다. 모델과 직렬화 데이터의 범위 안내는 결과 영역에서 유형별로 한 번씩 표시한다. [AI 모델 다운로드 위험 안내와 검증](docs/AI_MODEL_DOWNLOAD_SECURITY.md) · [최종 종합 최적화](docs/PRE_RELEASE_OPTIMIZATION_REPORT.md#최종-종합-최적화)

0.4.0의 팝업은 홈, 보호, 활동, 설정 네 화면으로 구성된다. 홈에서 현재 페이지의 연결과 위험 신호를 확인하고 보호 화면에서 차단과 개인정보 검사를 관리한다. 설정에서 별도 Chrome 설정 페이지를 열어 긴 목록을 편집할 수 있다. [Phase 4.1 화면과 검증 결과](docs/PHASE_4_1_REPORT.md)

Nexivail은 현재 탭 주소를 검사하고 사용자가 선택한 호스트의 HTTP·HTTPS 요청을 차단하는 Chrome Manifest V3 확장 프로그램이다. 선택 설정으로 일부 제3자 광고·추적기 요청도 차단한다. 팝업에는 요청 기반 개인정보 위험 검사와 다운로드 메타데이터 검사, 선택형 보호 활동 기록이 있다. 검사 결과와 설정은 Chrome의 한국어 또는 영어 UI 언어에 맞춰 표시한다.

## IntelliJ IDEA에서 열고 Chrome에 설치하기

1. IntelliJ IDEA에서 저장소 루트를 연다. 별도 빌드나 패키지 설치가 필요 없다.
2. Chrome 123 이상에서 `chrome://extensions`를 열고 **개발자 모드**를 켠다.
3. **압축해제된 확장 프로그램을 로드합니다**를 선택하고 `manifest.json`이 들어 있는 `Nexivail/src/`를 지정한다. 이전에 프로젝트 루트를 선택했다면 `src/` 경로로 다시 추가한다.
4. 웹 페이지를 연 다음 확장 프로그램 메뉴에서 **Nexivail**을 클릭한다. **다시 검사**는 해당 시점의 활성 탭을 확인한다.
5. 코드를 변경한 뒤 확장 프로그램 관리 화면에서 Nexivail을 다시 로드한다.

## 표시되는 결과

| 표시 | 의미 |
| --- | --- |
| HTTPS 주소 | URL의 스킴이 HTTPS다. 인증서나 사이트 운영자의 신뢰도를 검사하는 기능은 추후 범위다. |
| HTTP 주소 | URL의 스킴이 HTTP다. 암호화되지 않는 연결임을 표시한다. |
| 추가 URL 의심 신호 | 호스트가 IP 주소 또는 퓨니코드 형식이거나 주소의 호스트 앞에 사용자 정보 필드가 있다. 정상 사이트에도 나타날 수 있다. |
| 주소 없음·미지원·오류 | 주소 권한이 없거나 다른 주소로 이동 중인 경우, 브라우저 내부 페이지, 미지원 스킴, API 오류 등으로 분석 결과를 표시할 수 없다. 탐색이 끝난 후 다시 검사할 수 있다. |
| 위험 수준 | 규칙 점수에 따라 특이 신호 없음(0), 낮은 위험(1~19), 주의 필요(20~59), 높은 위험(60 이상)으로 표시한다. URL 검사 자체가 불가능한 경우에는 검사 불가를 표시한다. |
| 검사 범위 | URL 규칙 검사 여부와 확인하지 못한 항목을 구분한다. 등록 가능 도메인 경계와 알려진 위험 목록의 상태도 표시한다. |

**호스트 의심 신호 표시**를 끄면 기존 IP 주소 및 퓨니코드 안내 항목을 숨긴다. 위험 점수는 같은 규칙으로 계속 계산한다. 설정은 동일 Chrome 프로필에서 유지된다.

## 위험 점수와 목록 일치

HTTP와 HTTPS는 연결 방식으로 따로 표시한다. 인증 관련 단어, 평범한 국제화 도메인, HTTPS 여부만으로 점수를 부여하지 않는다. 점수는 아래 근거의 합이며 악성 사이트일 확률을 의미하지 않는다. 0점에서도 URL만으로 사이트의 안전을 확인할 수 없다.

| 점수 | 근거 |
| --- | --- |
| +20 | URL 호스트 앞에 사용자 정보 필드가 있음 |
| +15 | 일반적인 로컬 범위 밖의 IPv4 또는 IPv6 주소를 직접 사용 |
| +45 | 보호 도메인 밖에서 Google, Microsoft, PayPal, GitHub 또는 KB국민은행 사칭을 의심할 수 있는 호스트 형태가 발견됨 |
| +30 / +25 | 등록 가능 도메인의 브랜드 철자가 한 글자 다름(+30), 또는 실제 호스트와 다른 공식 도메인이 경로 앞에 등장(+25). 두 경우 모두 인증·복구·결제 문맥이 필요함 |
| +12 | 같은 라벨에서 라틴·키릴·그리스 문자 중 여러 체계 사용. 브랜드 사칭 점수가 적용되면 중복 계산하지 않음 |
| +10 / +5 | 인증 문맥과 깊이나 하이픈이 결합한 호스트(+10), 깊은 하위 도메인이나 과도한 특수문자(+5). 구조 근거는 하나만 집계 |
| +15 | 호스트 또는 경로의 인증·복구·결제 문맥이 사용자 정보, 비로컬 IP, 유니코드·공식 도메인 삽입 사칭 또는 문자 혼합 신호와 동반됨. 인증 문맥을 전제로 한 사칭 점수에는 동일 문맥을 다시 더하지 않음 |
| +10 / +6 | 중첩 퍼센트 인코딩(+10), 잘못된 인코딩 또는 인코딩된 URL 구분자 과다(+6). 인코딩 근거는 하나만 집계 |
| +8 | 스킴 기본 포트, HTTP 8080, HTTPS 8443 및 로컬 주소를 제외한 비표준 포트 |
| +5 | 주소 길이 2,048자 초과 |

브랜드 규칙은 등록된 공식 도메인과 그 정상 하위 도메인을 점 경계로 비교한다. 확인한 국가별 공식 도메인도 포함한다. 로컬 Public Suffix List의 ICANN·PRIVATE 규칙으로 등록 가능 도메인과 하위 라벨을 구분하며, 목록에 없는 접미사는 경계를 추정하지 않는다. Punycode와 국제화 도메인 자체에는 점수를 부여하지 않는다. 유사 문자 비교는 일부 라틴·키릴·그리스 형태로 제한된다. [Public Suffix List](https://publicsuffix.org/list/) · [RFC 3492 Punycode](https://www.rfc-editor.org/rfc/rfc3492.html)

팝업의 **도메인 목록**에서 한 줄에 호스트 하나씩 입력한다. 대소문자, 끝점과 IDN 표기를 정규화하고 정확한 호스트만 일치시킨다. **예외 → 사용자 차단 → 알려진 위험 목록** 순서로 적용한다. URL 검사에서는 목록 일치와 위험 점수를 함께 표시한다.

알려진 위험 목록을 대조하는 엔진은 구현되어 있다. 배포본의 목록이 비어 있는 상태는 팝업에 표시한다. 테스트의 합성 도메인은 테스트 파일에만 둔다. 추후 외부 위험 목록을 추가할 때는 출처, 라이선스, 정확성, 갱신 주기와 상업적 재배포 가능 여부를 먼저 확인한다.

## 실시간 도메인 보호

1. **설정 → 도메인 목록**에서 차단 호스트와 예외 호스트를 입력하고 저장한다.
2. **실시간 도메인 보호 → 도메인 차단 사용**을 켠다. 새 설치와 기존 0.2.0 업데이트의 기본값은 꺼짐이다.
3. 적용 결과와 Chrome에 등록된 도메인 규칙 수를 확인한다. 보호가 켜져 있어도 차단할 호스트가 없으면 별도 상태로 표시한다.

차단은 HTTP·HTTPS 요청 대상의 정확한 호스트에 적용된다. 예를 들어 `example.test`를 등록하면 `example.test:8080`과 `example.test.`도 포함하고, `sub.example.test`는 별도 항목으로 관리한다. DNS의 등록 가능 도메인과 공개 접미사 판단은 URL 위험 분석에 사용한다. 예외는 같은 호스트의 도메인 차단 규칙만 제외한다. 위험 점수로 차단 규칙을 만들지 않는다. 차단된 최상위 페이지는 Chrome의 기본 오류 화면을 표시한다.

팝업은 설정 갱신 중, 적용 실패, 데이터 손상을 구분한다. Chrome이 정규식 조건을 지원하지 않을 때는 수정할 호스트를 표시하고 이전 규칙이 유지된다. 목록을 다시 저장하거나 **규칙 다시 확인**으로 적용 여부를 확인할 수 있다. 등록 규칙 수는 차단된 요청 수와 별개의 값이다. [규칙 설계 및 검증](docs/PHASE_3_1_REPORT.md)

## 광고 및 추적기 차단

팝업에서 **광고 차단**과 **추적기 차단**을 각각 선택하고 **필터링 설정 저장**을 누른다. 새 설치와 0.3.1에서 업데이트한 프로필에서는 둘 다 꺼져 있다. 현재 실제 활성 규칙 세트, 데이터 버전 및 적용 오류는 URL 분석과 별도로 표시한다.

두 기능의 공통 예외는 사이트 호스트를 한 줄에 하나씩 최대 50개 저장한다. 요청을 시작한 예외 사이트와 그 하위 도메인의 광고·추적기 필터링에 적용된다. 기존 실시간 도메인 보호는 계속 적용된다. 사이트 예외는 DNS 호스트 및 `localhost`를 받으며 `co.kr`, `co.uk`, `github.io` 같은 공개 접미사와 IP 주소는 거부한다.

선별된 제3자 HTTP·HTTPS 광고 스크립트·이미지·프레임·XHR/Fetch와 추적 스크립트·픽셀·XHR/Fetch·비콘만 대상으로 한다. 동일 사이트 광고, 영상 내 광고, CSS와 DOM 조작, WebSocket은 범위 밖이다. 차단 횟수는 제공하지 않는다. [데이터 출처 및 라이선스](docs/FILTER_DATA.md) · [구현 및 실제 요청 검증](docs/PHASE_3_2_REPORT.md)

## 개인정보 위험 검사

활동 기록을 처리하는 동안 같은 주소의 문서가 교체되면 이전 문서의 결과를 폐기한다. [검사 단계 측정과 장시간 검증 절차](docs/PRIVACY_PERFORMANCE_AND_STABILITY_REPORT.md)

현재 페이지에서 툴바의 Nexivail을 열고 **개인정보 위험 검사**를 누른다. 최상위 문서에 선언된 양식에서 HTTP 민감 입력·전송, GET의 주소 노출 가능성, 다른 출처나 등록 도메인으로의 제출을 확인한다. 일반 URL 검사와 별도이며 실제 제출을 감시하거나 차단하지 않는다. 검사 결과와 대상 호스트는 자동 저장되지 않는다. [검사 범위 및 검증](docs/PHASE_3_3_REPORT.md)

## 보호 활동 기록

팝업의 **보호 활동 기록**을 열고 직접 활성화하면 보호 설정 변경, 보호 재확인, 명시적 개인정보 위험 검사의 결과를 이 기기에 기록한다. 설치·업데이트 시 기본값은 꺼짐이다. 분 단위 시각, 작업 코드, 결과 코드만 최대 200개·32 KiB·7일간 보관한다. 팝업에는 최근 20개를 표시한다.

전체 삭제는 확인 버튼을 누르면 적용된다. 기록을 끄면 기존 기록도 삭제되며 보호 기능은 계속 작동한다. 기록 또는 조회 시 만료 항목을 정리하므로 Worker가 유휴 상태일 때 물리적 삭제가 늦어질 수 있다. 기록은 사용자가 수행한 작업을 표시한다. 실제로 차단된 요청 수는 집계하지 않는다. [보존·복구 정책과 검증](docs/PHASE_3_4_REPORT.md)

## 권한 및 데이터 처리

- `activeTab`은 사용자가 확장을 실행한 탭의 주소를 일시적으로 읽는 데 사용한다.
- `scripting`은 사용자가 개인정보 위험 검사를 누른 경우에만 해당 탭의 최상위 문서에서 로컬 검사 함수를 한 번 실행하고 문서가 그대로인지 확인하는 데 사용한다.
- `storage`는 호스트 의심 신호 표시, 보호 사용 여부, 차단·예외 호스트, 광고·추적기 설정과 사이트 예외를 해당 프로필의 `chrome.storage.local`에 저장하는 데 사용한다.
- `declarativeNetRequest`는 브라우저 차단 규칙을 등록한다. Chrome은 **모든 페이지의 콘텐츠 차단**을 권한 경고로 표시할 수 있다. 확장이 모든 페이지 주소를 읽는 호스트 권한은 요청하지 않는다. [권한과 데이터 처리](docs/PERMISSIONS.md)
- 주소는 브라우저 안에서 일시적으로 분석한다. 경로는 최대 4,096자까지 분석하며 쿼리와 프래그먼트의 내용은 검사하지 않는다. 전체 주소, 경로의 원문이나 복호화된 내용, 탭 기록, 인증 값은 팝업으로 전달하거나 저장·외부 전송하지 않는다. 서버, 유료 API, 외부 실행 코드가 없다.
- 확장 페이지의 콘텐츠 보안 정책(CSP)은 로컬 스크립트만 허용하고 스크립트에서 시작하는 네트워크 연결과 기본 폼 제출을 제한한다. 도메인 목록은 확장 메시지를 통해 로컬 저장소에 기록한다.

## 테스트

기본 테스트 환경은 `.nvmrc`의 Node.js 24.23.0 LTS이며, 26.14.0 LTS에서도 검증했다. 저장소 루트에서 `npm test`를 실행한다. 테스트는 합성 문자열과 Chrome API 대역을 사용하며 패키지 설치나 네트워크 접속이 필요 없다. GitHub Actions는 24.x와 26.x를 모두 실행한다.

브라우저에서 직접 확인하려면 Node 터미널에서 다음 명령으로 루프백 HTTP 페이지를 실행한다.

```powershell
node -e "require('node:http').createServer((req,res)=>res.end('Nexivail local test')).listen(8765,'127.0.0.1')"
```

1. `http://127.0.0.1:8765/`에서 팝업을 열어 HTTP 주소와 IP 신호가 표시되는지 확인한다.
2. 호스트 신호를 끄고 팝업을 닫았다 열어도 HTTP 표시는 유지되고 IP 신호는 사라지는지 확인한다.
3. `chrome://extensions`에서 팝업을 열어 주소를 읽을 수 없거나 지원되지 않는 상태가 표시되는지 확인한다.
4. 팝업 차단 목록에 `127.0.0.1`을 저장하고 도메인 차단을 켠다. 같은 루프백 URL을 다시 탐색해 Chrome의 차단 화면을 확인한다. 동일 호스트를 예외에 넣은 뒤 다시 탐색해 페이지가 열리는지 확인한다.
5. 시험이 끝나면 시험용 목록 항목을 지우고 테스트 터미널에서 `Ctrl+C`로 종료한다.

[아키텍처](docs/ARCHITECTURE.md) · [진행 현황](ROADMAP.md) · [Phase 2 완료 보고서](docs/PHASE_2_REPORT.md) · [1~3단계 이전 검증 기록](docs/VERIFICATION_REPORT.md)

[Chrome 및 Node 호환성](docs/COMPATIBILITY.md) · [의존성과 데이터 라이선스](docs/DEPENDENCIES.md) · [Phase 2.5 검증 보고서](docs/REFACTORING_REPORT.md)

## 출시

웹 스토어 제출용 ZIP에는 아래 실행 파일, 정적 규칙 및 라이선스 고지를 포함한다. 저장소 루트에서 PowerShell로 실행한다.

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
tar.exe -a -cf dist/Nexivail.zip -C src manifest.json `
  background/worker.mjs background/inspection.mjs background/rule-manager.mjs background/filtering-manager.mjs core/url-analyzer.mjs `
  core/domain-validator.mjs core/idn.mjs core/phishing-detector.mjs core/risk-engine.mjs rules/domain-catalog.mjs `
  core/domain-boundary.mjs core/url-structure.mjs rules/public-suffix-rules.mjs rules/risk-policy.mjs `
  core/rule-compiler.mjs rules/protection-policy.mjs storage/settings.mjs popup/index.html popup/popup.css popup/popup.mjs `
  rules/filtering-policy.mjs rules/ads-rules.json rules/tracker-rules.json rules/filter-data-NOTICE.txt `
  background/privacy-inspection.mjs content/privacy-inspector.mjs core/privacy-analyzer.mjs `
  background/activity-manager.mjs storage/activity-store.mjs `
  _locales/en/messages.json _locales/ko/messages.json `
  assets/icon-16.png assets/icon-32.png assets/icon-48.png assets/icon-128.png `
  options/index.html options/options.css options/options.mjs ui/editors.mjs ui/theme.mjs `
  background/download-inspection.mjs core/download-analyzer.mjs rules/download-policy.mjs ui/downloads.mjs
tar.exe -tf dist/Nexivail.zip
```

목록에 파일 45개가 표시되고 `manifest.json`이 ZIP 최상위에 있어야 한다. PSL 모듈의 MPL 2.0 고지와 변환 필터 데이터의 CC BY-SA 3.0 고지를 포함한다. 두 데이터의 원본과 생성기는 저장소에서 확인할 수 있다. ZIP에는 실행 리소스와 라이선스 고지만 포함한다. [PSL 출처 및 갱신 방법](docs/DEPENDENCIES.md#psl-전처리) · [필터 데이터 재현](docs/FILTER_DATA.md) · [Chrome 웹 스토어 패키지 안내](https://developer.chrome.com/docs/webstore/prepare)

로컬 개발과 현재 기능의 운영에 별도 비용이 없다. Chrome 웹 스토어에서 처음 발행할 개발자 계정에는 일회성 등록비가 있다. [개발자 등록 안내](https://developer.chrome.com/docs/webstore/register)

공개 배포 전 실제 데이터 처리와 일치하는 개인정보처리방침을 공개하고, 개발자 대시보드에 해당 링크와 데이터 처리 내역을 등록한다. 로컬 처리도 공시 대상이다. [Chrome 확장 문서](https://developer.chrome.com/docs/extensions/) · [웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

## 0.3.5 종합 검증

일반 URL 검사에 포함되는 필터링 설정은 매번 실제 Storage 값과 대조한다. 정규화된 사이트 예외 목록이 같을 때는 확인된 스냅샷을 재사용한다. 개인정보 검사가 완료된 뒤 기록을 저장하는 중에 페이지가 바뀌면 팝업은 이전 페이지의 결과를 숨긴다. 이미 완료된 검사는 활동 기록에 남을 수 있다. [종합 검증 결과 및 수동 시험 절차](docs/PHASE_3_5_REPORT.md)
