# Phase 6.1.2 안정성과 의존 관계

실선은 현재 호출과 데이터 경로를, 점선은 경계 또는 후속 설계를 표시한다. 수정 전후 검증 결과는 [Phase 6.1.2 보고서](../PHASE_6_1_2_REPORT.md)에 기록한다.

## 1·2. 전체 구조와 기능 호출

```mermaid
flowchart LR
  subgraph E[Chrome 확장 0.5.1]
    Popup -->|검사·설정 메시지| Worker
    Options -->|목록 편집 메시지| Worker
    Popup --> Theme[테마 전용 Storage]
    Options --> Theme
    Worker --> URL[inspection.mjs]
    Worker --> Privacy[privacy-inspection.mjs]
    Worker --> Download[download-inspection.mjs]
    Worker --> Rules[rule-manager.mjs]
    Worker --> Filter[filtering-manager.mjs]
    Worker --> Activity[activity-manager.mjs]
    URL --> Core[core 분석]
    Privacy -->|격리 DOM 검사| Content[content/privacy-inspector.mjs]
    Privacy --> Core
    Download --> Core
    Download -->|선택 권한 확인| ChromeDownloads[Chrome Downloads]
    URL --> Settings[storage/settings.mjs]
    Rules --> Core
    Rules --> Settings
    Filter --> Settings
    Download --> Local[(Chrome Storage Local)]
    Settings --> Local
    Activity --> Store[storage/activity-store.mjs] --> Local
    Theme --> Local
    Rules --> DNR[Chrome DNR]
    Filter --> DNR
  end
  subgraph B[Spring Boot 0.1.0]
    Actuator --> Hikari[DataSource / HikariCP]
    Catalog[ThreatCatalog] --> Repository[ThreatSourceRepository]
    Repository --> Entity[ThreatSource]
    Repository -->|Hibernate| Hikari --> SQL[(MySQL)]
    Flyway -->|별도 접속 계정| SQL
  end
  E -.-|연결 없음| B
```

`worker.mjs`는 허용된 내부 발신 페이지와 메시지를 검사하고 기능을 조립한다. `ThreatCatalog.sourceName`은 생성자 주입으로 패키지 내부 저장소를 호출하며 읽기 전용 트랜잭션에서 이름만 반환한다. 패키지 내부 `ThreatSource`와 JPA 저장소는 HTTP 응답을 만들지 않는다. 업무 HTTP 경로가 생기면 필요한 기능 패키지에 Controller와 DTO를 두고 서비스 경계에서 변환한다. 현재 HTTP 표면은 루프백 Actuator 상태 응답이다.

## 3. URL 검사 시점

```mermaid
sequenceDiagram
  participant T as Chrome 활성 탭
  participant I as inspection.mjs
  participant S as 설정·DNR 상태
  participant P as 팝업
  T->>I: 최초 탭·창·URL
  I->>S: 비동기 상태 조회
  Note over T,I: 활성 페이지 또는 문서가 바뀔 수 있음
  S-->>I: 상태 결과
  Note over I,P: 수정 전 최초 페이지 결과를 표시할 수 있었음
  I->>T: 응답 직전 활성 탭 조회
  alt 페이지 변경 또는 조회 권한 상실
    I-->>P: changed 및 재검사 안내
  else 최초 URL 결과의 대상이 일치함
    I-->>P: 호스트·위험 근거
  end
```

URL 검사는 탭 속성과 검사 중에 받은 `onUpdated`만 사용한다. 같은 URL의 재로드는 탐색 이벤트가 검사 종료 전에 도착하면 폐기한다. 이미 완료된 동일 URL 문서 교체의 알림까지 늦으면 문서 ID 없이 구분할 수 없다. DOM을 검사하는 개인정보 경로의 문서 ID 재확인과 기록 저장 후 확인은 별도로 유지한다.

## 4·5. 큐와 DNR 상태 경계

```mermaid
flowchart LR
  Before[수정 전 모든 쓰기 직렬 등록] -.-> Delay[Storage 또는 DNR 지연 시 대기 축적]
  Popup[Popup / Options] --> Limit[쓰기 8건 및 비활성화 예약 1건]
  Limit -->|초과| Busy[busy 및 편집 초안 유지]
  Limit -->|수락 순서| Expected[최신 저장값과 expected 비교]
  Expected -->|불일치| Conflict[conflict]
  Expected -->|일치| Write[저장 의도 반영]
  Write --> DNR[원자적 DNR 업데이트]
  External[외부 변경] -.-> Write
  External -.-> DNR
  DNR --> Verify[업데이트 후 Storage 재검증]
  Verify -->|동일 의도| Response[적용 상태]
  Verify -->|상이한 의도| Schedule[미확인 및 합쳐진 재조정]
  External --> Schedule
  Schedule --> DNR
```

도메인 쓰기를 사용자 활동 삭제나 개인정보 검사와 같은 큐에 넣지 않는다. 필터링의 쓰기 상한 8과 활동의 일반 24·예약 포함 26을 유지한다. 새 도메인 상한은 브라우저 UI가 창마다 편집 저장 한 건만 제출하는 점과 필터링의 기존 상한을 기준으로 정했고, 지연 중 100건 제출을 포함한 회귀 시험으로 동작을 확인했다. 비활성화 예약도 앞서 받아들인 작업의 순서를 따른다. Storage에는 트랜잭션 또는 비교 교환이 없으므로, 외부 쓰기가 `expected` 비교 직후 개입하는 경우까지 차단할 수 없다.

## 6. 위협 데이터 공급

```mermaid
flowchart LR
  Fixture[단위 시험 목록] --> Risk[risk-engine.mjs]
  Bundle[domain-catalog.mjs 내장 목록] --> Risk
  Bundle --> Manager[rule-manager.mjs]
  Manager --> Compiler[정확 호스트 컴파일] --> Capacity[DNR 용량·RE2 지원 검사]
  Future[Phase 6.2 후보 검증된 버전 스냅샷] -.-> Risk
  Future -.-> Manager
  SQL[(MySQL 위협 버전 메타데이터)] -.- Future
  classDef future stroke-dasharray:5 5,color:#555;
  class Future future;
```

실행 환경에서는 동일한 번들 목록을 사용하며 현재 그 목록은 비어 있다. 분석 호출자가 별도 목록을 넘기는 경로는 테스트에서 사용한다. 도메인 관리자는 내장 데이터를 초기화 때 한 번 검증하고 URL 엔진은 검증된 사용자 목록을 재사용한다. 동적 규칙 및 정규식 용량에서 다른 규칙 사용분을 뺀 뒤 컴파일하며 미지원 정규식이나 용량 초과 시 기존 DNR 규칙을 보존한다. 공급원이 생길 때 정규화된 목록과 버전을 함께 전달하고, 분석의 최신 버전과 브라우저에 실제 적용된 버전을 각각 확인하는 것이 후속 범위다.

## 7·8. 스키마 검증과 DB 계정

```mermaid
flowchart TD
  Flyway[Flyway V1·V2] --> Users[users] --> Devices[devices]
  Flyway --> Sources[threat_sources] --> Versions[threat_data_versions]
  JPA[Hibernate validate 및 JPA 저장] --> Sources
  JDBC[실제 MySQL JDBC 제약 시험] --> Users & Devices & Sources & Versions
  Dev[개발 실행 SELECT] --> DevSchema[(nexivail_dev)]
  Test[격리 테스트 실행 DML] --> TestSchema[(nexivail_test)]
  Migration[스키마별 마이그레이션 계정] --> DevSchema & TestSchema
  Test -.-> History[현재 테스트 Flyway 이력도 DML 범위]
  Narrow[후속 테이블별 GRANT] -.-> Business[업무 테이블만 실행 권한]
```

Hibernate는 매핑된 `threat_sources`만 검증한다. JDBC 시험은 다른 테이블의 제약조건까지 직접 확인한다. 개발 실행 계정에는 같은 스키마의 SELECT만 있다. 테스트 실행 계정의 스키마 DML은 격리된 테스트에만 사용하며, 이력 행을 수정하지 않는 `UPDATE ... WHERE 1=0`으로 권한 범위를 확인한다. 운영에 도입할 테이블별 권한의 초기화 순서는 [DB 준비 문서](../../database/README.md)에 기록한다.

## 9·10. 장시간 증거와 문제 연결

```mermaid
flowchart TD
  URL[01 검사 대상] --> UI[현재 페이지 안내]
  Queue[02 쓰기 폭주] --> Intent[03 저장 의도와 적용 상태]
  Catalog[04 위협 공급 경계] --> Intent
  Schema[05 스키마 제약] --> DB[실제 MySQL 통합 검증]
  Roles[06 계정 분리] --> DB
  Logs[07 원본 안정성 로그] --> Integrity[ZIP 일치 및 시각·간격 확인]
  Integrity --> Resources[CPU·메모리·Worker 표본 검토]
  Resources --> Functional[규칙 내용·순위 및 루프백 사후 확인]
  Intent --> Functional
  Functional --> Review[기능 증거와 자원 검토를 구분해 출시 판단]
  Hypothesis[Phase 6.2 외부 공급] -.-> Catalog
```

프로파일러의 `complete` 표본은 경과 시간을 뜻한다. 실행기의 `complete`는 사후 검사까지 완료했다는 뜻이고, 자원 수치는 별도로 판정한다. 로그 분석기는 비교할 수 있는 표본과 공백을 보여주며 자원 추세의 원인을 단정하지 않는다.
