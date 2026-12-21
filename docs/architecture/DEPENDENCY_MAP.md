# Phase 6.1 의존 관계 검토

```mermaid
flowchart LR
  Options["options/options.mjs"] --> UI["ui · 편집·테마·다운로드"]
  Popup["popup/popup.mjs"] --> UI
  Popup --> Rules["rules · 정책·번들 데이터"]
  Worker["background/worker.mjs"] --> Inspect["background · 검사·활동·DNR"]
  Worker --> Storage["storage · 설정·활동"]
  Inspect --> Core["core · 정규화·분석·컴파일"]
  Inspect --> Content["content/privacy-inspector"]
  Inspect --> Rules
  Storage --> Core
  Storage --> Rules
  Core --> Rules
```

Worker는 Chrome API와 메시지 권한, 저장소와 기능 조립을 담당한다. 다운로드, 개인정보 및 URL 검사는 별도 모듈이 담당하고 DNR 관리자 두 개는 정확 호스트와 광고·추적기의 서로 다른 정책을 적용한다. 팝업과 옵션은 편집·테마를 공유한다. 다운로드 UI의 권한 요청과 Worker의 사용 직전 권한 확인은 사용자 동작과 실행 경계에서 각각 필요하다. 데이터 검증은 `core/domain-validator.mjs`를 재사용하며, 설정 스냅샷과 활동 삭제 세대는 저장소에 남긴다.

확장 모듈 32개와 상대 ESM import 51개를 순회했다. 순환과 미해결 경로는 0개였다. HTML에서 불러오는 페이지 스크립트, Manifest의 Worker 진입점, Chrome 메시지 경계는 파일 import 외 연결이다. 규칙 컴파일과 내장 데이터 입력을 서버로 옮길 이유가 없으며 파일 길이에 따른 분할도 필요하지 않았다. 향후 위협 목록을 도입할 때 URL 판정과 DNR 적용에 같은 검증 버전을 연결한다. [기존 파일·함수 분석](EXTENSIBILITY_REPORT.md)

```mermaid
flowchart LR
  Catalog["ThreatCatalog · Service"] --> Repository["ThreatSourceRepository · JPA"]
  Repository --> Source["ThreatSource · Entity"]
  Repository --> Db["실행 DB 계정"]
  Boot["Spring Boot · 구성"] --> Catalog
  Boot --> Flyway["Flyway · 마이그레이션 DB 계정"]
```

Java의 기능 의존은 `threat` 패키지 안에 닫혀 있다. 서비스는 Repository를 생성자로 받고 Entity를 외부로 반환하지 않는다. 공통 Repository, 중복 영속 계층, 프레임워크 추가가 필요하지 않았다. Gradle은 Java 의존성과 테스트만 관리한다. [외부 의존성 및 검증](../BACKEND_DEPENDENCIES.md)

Phase 6.1.2의 탭 재확인, 도메인 쓰기 접수·병합, DNR과 Storage의 비동기 순서는 [안정성 의존 관계도](STABILITY_DEPENDENCY_REVIEW.md)에 기록했다. 장시간 결과 분석기는 개발용 스크립트이며 확장 런타임 import 그래프에 포함되지 않는다.
