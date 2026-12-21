# Nexivail Phase 6.1 백엔드 기반

기준 커밋 `689216da3f80b800302f63a6cbeb42d5ce04d6e5`. Windows에서 Corretto 21.0.9로 검증했다. 저장소의 `backend/`에 Gradle Wrapper와 Spring Boot 4.2.0, `database/setup/`에 스키마·계정 초기화 SQL, `.github/workflows/backend-test.yml`에 별도 Java CI를 추가했다.

## 구현과 검증 결과

| 항목 | 결과 |
| --- | --- |
| 기능 경계 | 루프백 Actuator 상태, 내부 위협 출처 조회의 Service → JPA Repository → Entity. 현재 확장에는 서버 연결이 없다. |
| 데이터 정의 | Flyway V1의 `users`, `devices`, V2의 `threat_sources`, `threat_data_versions`. 각 관계와 제약은 아래 ERD에 기록했다. |
| Java 빌드 | Gradle Wrapper 8.14.3의 `clean build dependencies --write-locks` 성공. 설정 테스트 1건 통과. JUnit Jupiter 5.14.5. |
| 연결 실패 | 실제 실행 JAR을 닫힌 루프백 포트에 연결했다. Flyway 연결 오류, Spring Boot 기동 실패, Tomcat 종료 및 프로세스 종료 코드 1을 확인했다. |
| 정상 MySQL 연결·실제 마이그레이션 | 2026-12-20 Oracle Windows ZIP 8.4.13.1을 격리 설치해 실제 MySQL로 검증했다. 실행 파일과 `SELECT VERSION()`은 `8.4.13`을 표시했다. `nexivail_dev`와 `nexivail_test` 양쪽에 V1·V2 및 대상 테이블 네 개를 생성했다. |
| CI | MySQL 8.4.13.1 격리 이미지에서 초기화와 계정 설정을 마친 뒤 Java 21과 Gradle Wrapper로 `build mysqlTest`에 성공했다. [GitHub Actions 재실행](https://github.com/junyeong2107/Nexivail/actions/runs/50713410865/attempts/2) |
| 확장 회귀 | Node.js 24.23.0·26.14.0 각각 146개 통과. 새로운 Gradle HTML 보고서가 Node 테스트로 자동 발견되는 문제는 보고서 경로 조정으로 해결했다. |
| 확장 구조 | 상대 ESM import 51개와 모듈 32개에서 미해결 경로·순환 0개. 기준 커밋과 `src/` 50개 파일을 대조했다. 텍스트의 줄바꿈 차이는 정규화하고 바이너리는 바이트로 비교했다. |

실제 MySQL에서 `build mysqlTest`가 성공했고 설정 테스트 1건과 MySQL 통합 테스트 5건이 통과했다. 개발·테스트 스키마에서 마이그레이션·실행 계정을 각각 분리하고 `SHOW GRANTS`로 스키마 범위를 확인했다. 테스트는 개발 스키마 비가시성, UTC 세션, Flyway 재실행 시 적용 0건, Hibernate 매핑 검증과 JPA 저장·조회, 롤백, 중복 슬러그 UNIQUE 및 고아 버전 FK 거부, 마이그레이션 계정 인증 실패를 확인했다.

첫 실행에서 Actuator의 기본 상태 그룹이 포함돼 응답 문자열 비교가 실패했다. 테스트를 JSON 필드 검사로 바꾸고 `status=UP`, `details`·`components` 미노출 및 `/actuator/env`의 404를 확인했다. 백엔드 실행 코드와 마이그레이션은 동일하다. HTTP 경계는 Actuator, 내부 조회는 `ThreatCatalog → ThreatSourceRepository → ThreatSource`로 유지됐다. 컨트롤러가 Repository를 직접 호출하는 업무 경로는 없다.

일반 Windows 서비스 등록 없이 새 임시 데이터 디렉터리의 루프백 `mysqld` 프로세스로 시험했다. Oracle이 제공한 ZIP 체크섬을 대조했다. 개발 JAR과 시험용 MySQL은 정상 종료를 확인했다. [설치 및 계정 절차](../database/README.md) · [MySQL 테스트 명령](../backend/README.md) · [Oracle 배포 릴리스](https://dev.mysql.com/doc/relnotes/mysql/8.4/en/news-8-4-13-1.html)

## GitHub Actions 재검증

최초 실행은 MySQL 이미지를 내려받아 컨테이너를 만들었지만, `MYSQL_ROOT_HOST=localhost`로 제한한 관리자 계정을 컨테이너 내부 `127.0.0.1`의 TCP 연결로 검사했다. 기존 루프는 접속 오류를 숨기고 컨테이너를 즉시 삭제해 원인을 남기지 못했다. 수정 실행에서 서버 기동 직후 같은 TCP 쿼리를 실행해 `ERROR 1130 (HY000): Host '127.0.0.1' is not allowed to connect to this MySQL server`를 재현했다. [최초 실패](https://github.com/junyeong2107/Nexivail/actions/runs/50617599270) · [수정 실행의 첫 시도](https://github.com/junyeong2107/Nexivail/actions/runs/50713410865/attempts/1)

관리자 준비 확인과 계정 생성은 컨테이너 내부 소켓으로 수행한다. 컨테이너에 전달된 관리자 환경을 확인하고, `skip_networking`이 꺼진 최종 서버까지 기다린다. 준비 실패 시 마지막 접속 오류, 컨테이너 종료 코드와 초기화 로그를 비밀번호를 가린 상태로 수집한 뒤 정리한다. JDBC 검증은 기존 루프백 TCP 포트와 분리된 테스트 실행·마이그레이션 계정을 사용한다. 기존 대기 한도, 계정 권한, 이미지 다이제스트 및 Flyway 마이그레이션을 유지했다. [MySQL 연결 방식](https://dev.mysql.com/doc/refman/8.4/en/connecting.html)

수정 실행의 첫 시도에서는 DB와 계정 초기화까지 통과했다. Gradle은 Maven Central의 HTTP 429 응답으로 플러그인 의존성을 받지 못해 같은 커밋을 재실행했다. [Maven Central 429 안내](https://central.sonatype.org/faq/429-contact-support/)

2026-12-21 재실행에서 CI 수정 커밋 `13fa057884b60d4e3906838bab42e9c7208946c9`의 MySQL 서버가 `8.4.13`을 반환했다. DB 및 계정 초기화 후 Temurin 21.0.13+2와 Gradle 8.14.3으로 `:bootJar`, 설정 테스트 1개의 `:test`, 실제 MySQL 통합 테스트 5개의 `:mysqlTest`를 실행했다. Gradle 출력은 `BUILD SUCCESSFUL in 51s`였다. [백엔드 성공 로그](https://github.com/junyeong2107/Nexivail/actions/runs/50713410865/job/156489321822)

로컬 Node.js 24.23.0과 26.14.0에서 각각 146개가 통과했고 원격 Node.js 24·26 작업도 성공했다. Linux용 Gradle Wrapper는 Git 인덱스에서 실행 권한 `100755`와 LF를 확인했다. `src/` 트리 해시는 기준판과 동일하며, 기존 배포 ZIP을 읽기 전용으로 확인해 크기, 파일 수 및 SHA-256이 아래 기준과 일치했다. [Node.js 실행](https://github.com/junyeong2107/Nexivail/actions/runs/50713410850)

## 기준값과 배포

| 지표 | 결과 |
| --- | --- |
| 빌드 시간 | 최종 의존성 잠금 갱신을 포함한 Windows 실행 한 번에서 20.7초 |
| 실행 JAR | 55,946,983바이트. SHA-256 `edf3ea89b5ddbf799930047ef2184e679f0db0ea2ab395f18f12a444cdbf953b` |
| 성공 기동 시간 | 개발 JAR 실행부터 최초 Health `UP` 관찰까지 9.815초. 빈 개발 DB에 V1·V2를 적용한 1회 측정이다. |
| 유휴 CPU | 5.088초 동안 Java와 MySQL의 CPU 시간 증가가 각각 0.000초로 기록됐다. 짧은 표본의 기록 해상도 범위다. |
| Java 메모리와 JVM 힙 | 전용 메모리 552,280,064 B, 작업 집합 317,972,480 B, 사용 중인 JVM 힙 109,511,760 B |
| MySQL 메모리 | 전용 메모리 33,214,464 B, 작업 집합 30,068,736 B |
| DB 연결과 HikariCP | 풀 전체 1, 활성 0, 유휴 1, 상한 4. MySQL의 전체 연결은 개발 앱 1개와 확인용 관리자 연결 1개였다. |
| Chrome 후보 | 제품 0.5.1, 45개 파일, 140,085바이트. SHA-256 `79dae3dd816139fd808afe25932ecdd66500a67239f29e47cf0af20794eeb41b` 일치. Java·SQL·Gradle 파일은 기존 ZIP 목록에 없다. |

측정은 Windows·Corretto 21.0.9, 루프백 MySQL, 요청 없는 개발 JAR의 단일 관찰이다. 메트릭 조회와 정상 종료를 위한 Actuator 설정은 측정 프로세스에만 적용했고, 프로세스 전용 메모리와 JVM 힙은 별개 값이다.

Chrome의 MV3, 최소 버전 123, 필수 권한 4개, 선택적 `downloads`, CSP `connect-src 'none'`은 기준 커밋과 같다. Node.js 양 버전에서 146개를 다시 통과했고 기준 ZIP의 크기·파일 수·SHA-256을 대조했다. Chrome 실기 시험과 장시간 시험의 결과는 이번 작업에서 재판정하지 않았다. 시험 ZIP·프로필·로그를 수정하지 않았다.

**Phase 6.1 로컬 및 GitHub Actions MySQL 통합 검증 완료.** 출시 승인 상태는 기존 출시 체크리스트를 따른다.

[시스템 구조](architecture/BACKEND_ARCHITECTURE.md) · [모듈 의존 관계](architecture/DEPENDENCY_MAP.md) · [실제 ERD](architecture/DATABASE_ERD.md) · [외부 의존성과 보안 검토](BACKEND_DEPENDENCIES.md)
