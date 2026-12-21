# Phase 6.1 백엔드 의존성 검토

Java 21에서 Spring Boot **4.2.0**과 Gradle Wrapper **8.14.3**을 사용한다. Boot 4.2의 공식 지원 범위에 해당하며, 처음 검토한 Boot 3.5.16 BOM에서 발견한 Spring MVC·Tomcat·Jackson 공개 권고의 수정 버전을 4.2.0 BOM이 포함한다. MySQL 서버 목표는 8.4 LTS로, CI의 8.4.13.1 이미지는 레지스트리에서 확인한 다이제스트로 고정했다. [Spring Boot 시스템 요구사항](https://docs.spring.io/spring-boot/system-requirements.html) · [MySQL 8.4.13.1 릴리스](https://dev.mysql.com/doc/relnotes/mysql/8.4/en/news-8-4-13-1.html)

| 범위 | 직접 의존성 | 선택과 전이 의존성 |
| --- | --- | --- |
| 구현 | Boot Web MVC, Actuator | Spring Framework 7.1.0, Tomcat 11.0.27, Jackson 3.1.8. 로컬 HTTP와 상태 확인에 사용 |
| 구현 | Boot Data JPA | Spring Data JPA 4.2.0, Hibernate 7.4.15.Final, HikariCP 7.1.0 |
| 구현·실행 | Boot Flyway 스타터, `flyway-mysql` | Flyway Core·MySQL 12.11.0. 스타터에 Core가 포함되므로 중복 선언을 피했다 |
| 실행 | MySQL Connector/J | 26.10.0. 컴파일 전용 Java API에 드라이버 구현을 노출하지 않는다 |
| 테스트 | JUnit BOM·Jupiter, AssertJ, JUnit Platform Launcher | Jupiter 5.14.5는 사용자 요구에 맞춘 테스트 범위 예외다. Spring 7의 SpringExtension은 Jupiter 6 이상이 필요하므로 통합 시험은 Spring Boot 컨텍스트의 실제 시작과 종료를 직접 제어한다. Mockito나 Boot 테스트 스타터에서 가져오는 의존성은 이 방식에 필요하지 않다. [SpringExtension 요구사항](https://docs.spring.io/spring-framework/reference/7.0/testing/testcontext-framework/support-classes.html) |

Bean Validation은 입력 DTO가 생길 때, Spring Security는 승인된 외부 접근 또는 업무 API가 생길 때 검토한다. 현재는 루프백의 상태 응답만 제공한다. 결제 SDK, Redis, 메시지 큐, 외부 분석 SDK에 따른 전이 의존성은 없다.

`dependencies`와 `dependencyInsight`로 실행과 시험 그래프, JDBC 드라이버·Flyway·Hibernate의 버전을 대조했다. 잠금 파일은 사용 구성을 고정하며 Wrapper 배포본은 SHA-256을 검증한다. 공통 BOM으로 각 라이브러리군을 같은 계열에서 선택한다. 향후 아티팩트 검증 메타데이터를 도입할 때는 최초 체크섬을 독립 출처로 검토해야 한다.

2026-12-20 OSV에서 최종 실행·테스트 Maven 좌표 100개를 조회했고 일치하는 권고는 0건이었다. 이는 조회 시점의 데이터베이스 범위이며 Gradle 플러그인·컨테이너 OS·JDK에 대한 전체 감사 결과는 아니다. [OSV 데이터베이스](https://osv.dev/)

대표 라이선스는 Spring·현행 Hibernate·HikariCP·Flyway의 Apache 2.0, JUnit의 EPL 2.0, Connector/J의 GPL v2와 Universal FOSS Exception v1.0이다. 독립 백엔드 JAR의 외부 배포를 결정할 때 드라이버의 재배포 조건과 전체 전이 고지를 검토한다. Chrome 배포 ZIP은 기존 제3자 라이선스 고지를 사용한다.

## Phase 6.1.2 확인

직접·전이 의존성, Boot BOM, JUnit 범위와 Gradle 잠금 파일은 기준과 동일하다. Gradle 8.14.3 배포본 고정 해시와 저장소의 Wrapper JAR 해시 `7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172`를 공개 체크섬과 대조했다. 초기 신뢰 목록을 검증할 별도 작업 없이 캐시의 해시를 자동으로 신뢰하도록 바꾸지 않았다. `build`는 컴파일·패키징과 설정 시험을, `mysqlTest`는 실제 DB 시험을 담당한다. [Gradle 공식 체크섬](https://gradle.org/release-checksums/) · [아티팩트 검증](https://docs.gradle.org/current/userguide/dependency_verification.html)

공식 Spring 권고에서 Boot 4.2.0에 해당하는 WebFlux Actuator 익명 접근 이슈를 확인했다. 현재 구성은 Web MVC이며 `health`의 상세 정보를 공개하지 않아 권고의 전제와 다르다. Spring PDF View 권고의 해당 뷰와 요청 경로도 현재 서비스에 없다. 이번 확인은 공개 권고의 적용 조건 검토이며 신규 전수 SCA 결과는 별도로 확보하지 않았다. [Spring Boot 권고](https://spring.io/security/cve-2026-59463/) · [Spring Framework 권고 목록](https://spring.io/security/)
