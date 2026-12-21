# Phase 6.1 백엔드 구조

```mermaid
flowchart TD
  root["Nexivail"] --> extension["src · Chrome 0.5.1"]
  root --> back["backend · 독립 Gradle 프로젝트"]
  root --> database["database/setup · DB 및 계정"]
  root --> ci[".github/workflows · Node / Backend"]
  back --> java["src/main/java · 앱 진입점과 threat"]
  back --> migration["src/main/resources/db/migration · V1 / V2"]
  back --> tests["src/test/java · 설정 / MySQL"]
```

```mermaid
flowchart LR
  Popup["Chrome 팝업·설정"] --> Worker["Service Worker"]
  Worker --> Local["로컬 분석기·Storage·DNR"]
  Operator["로컬 운영 도구"] --> Health["Actuator health"]
  Health --> Pool["HikariCP"]
  Caller["향후 서버 내부 호출"] -.-> Catalog["ThreatCatalog"]
  Catalog --> Repository["ThreatSourceRepository"]
  Repository --> Entity["ThreatSource"]
  Repository --> Pool
  Pool --> Mysql["MySQL · 실행 계정"]
  Flyway["시작 시 Flyway"] --> Migrator["MySQL · 마이그레이션 계정"]
  Migrator -. "스키마 반영" .-> Mysql
```

`NexivailApplication`에서 Spring Boot를 시작한다. Flyway가 버전 SQL을 적용하고 Hibernate가 JPA 매핑을 검증한다. 실행 요청과 시작 시 SQL 변경은 다른 자격증명을 사용한다. HikariCP의 최대 4개 연결·유휴 최소 0개는 단일 로컬 개발 프로세스의 초기 상한이다. 풀 연결 대기 5초·상태 검증 2초·개발 기본 JDBC 연결 3초·소켓 10초·JPA 쿼리 힌트 5초로 범위를 제한한다. 쿼리 힌트와 소켓 제한은 DB 서버 실행 시간의 전역 상한이 아니다.

`ThreatCatalog`은 생성자 주입과 읽기 전용 트랜잭션을 사용한다. 패키지 전용 Repository와 Entity는 다른 기능에 공개하지 않는다. 외부 HTTP 업무 계약이 확정되면 해당 기능에 Controller·DTO를 둔다. 현재 HTTP 진입점은 상태만 출력하는 Actuator이며 서비스 조회는 서버 내부 계약이다. 데이터 테이블과 접근 구현 범위는 [실제 ERD](DATABASE_ERD.md)를 따른다.

Chrome 확장과 Spring Boot 사이에 통신이나 빌드 의존 관계가 없다. 두 테스트 워크플로와 배포 결과물이 독립이며 Chrome ZIP의 입력은 기존 `src/` 허용 목록이다. [의존성 지도](DEPENDENCY_MAP.md)

Phase 6.1.2는 격리 MySQL의 JDBC 제약조건 및 계정 권한 테스트만 확대했다. 실행 컴포넌트, 트랜잭션과 Spring Boot 설정이 기준과 같다. [기능·권한 분석](STABILITY_DEPENDENCY_REVIEW.md)
