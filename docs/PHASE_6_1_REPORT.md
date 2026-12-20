# Nexivail Phase 6.1 백엔드 기반

기준 커밋 `689216da3f80b800302f63a6cbeb42d5ce04d6e5`. Windows에서 Corretto 21.0.9로 검증했다. 저장소의 `backend/`에 Gradle Wrapper와 Spring Boot 4.2.0, `database/setup/`에 스키마·계정 초기화 SQL, `.github/workflows/backend-test.yml`에 별도 Java CI를 추가했다.

## 구현과 검증 결과

| 항목 | 결과 |
| --- | --- |
| 기능 경계 | 루프백 Actuator 상태, 내부 위협 출처 조회의 Service → JPA Repository → Entity. 현재 확장에는 서버 연결이 없다. |
| 데이터 정의 | Flyway V1의 `users`, `devices`, V2의 `threat_sources`, `threat_data_versions`. 각 관계와 제약은 아래 ERD에 기록했다. |
| Java 빌드 | Gradle Wrapper 8.14.3의 `clean build dependencies --write-locks` 성공. 설정 테스트 1건 통과. JUnit Jupiter 5.14.5. |
| 연결 실패 | 실제 실행 JAR을 닫힌 루프백 포트에 연결했다. Flyway 연결 오류, Spring Boot 기동 실패, Tomcat 종료 및 프로세스 종료 코드 1을 확인했다. |
| 정상 MySQL 연결·실제 마이그레이션 | 현재 PC에 MySQL 실행 파일과 서비스가 확인되지 않아 설치·접속 작업을 보류했다. 실제 테이블·제약·JPA 저장/조회·롤백·정상 기동과 종료·DB 분리는 검증 대기다. |
| CI | MySQL 8.4.13.1 격리 컨테이너로 통합 테스트를 실행하도록 작성하고 Bash 문법을 검사했다. GitHub 워크플로는 실행 결과가 없다. |
| 확장 회귀 | Node.js 24.23.0·26.14.0 각각 146개 통과. 새로운 Gradle HTML 보고서가 Node 테스트로 자동 발견되는 문제는 보고서 경로 조정으로 해결했다. |
| 확장 구조 | 상대 ESM import 51개와 모듈 32개에서 미해결 경로·순환 0개. 기준 커밋과 `src/` 50개 파일을 대조했다. 텍스트의 줄바꿈 차이는 정규화하고 바이너리는 바이트로 비교했다. |

실제 DB는 [설치 및 계정 절차](../database/README.md) 후 [mysqlTest](../backend/README.md)를 실행해 검증한다. 테스트 클래스는 DB 이름과 루프백 주소를 검사하고 스키마 이력, 반복 마이그레이션, 상태 응답, JPA 롤백, 고유 키, 외래 키, 인증 실패를 점검한다. 개발 인스턴스 접속 권한이 테스트 계정에 보이지 않는지도 검증한다.

## 기준값과 배포

| 지표 | 결과 |
| --- | --- |
| 빌드 시간 | 최종 의존성 잠금 갱신을 포함한 Windows 실행 한 번에서 20.7초 |
| 실행 JAR | 55,946,983바이트. SHA-256 `edf3ea89b5ddbf799930047ef2184e679f0db0ea2ab395f18f12a444cdbf953b` |
| 성공 기동 시간, 유휴 CPU, JVM 힙, Java·MySQL 메모리 | 연결할 실제 MySQL 환경이 없어 미측정 |
| DB 연결 수와 HikariCP 사용량 | 최대 풀 크기 4와 최소 유휴 0을 설정했다. 실제 사용량은 미측정 |
| Chrome 후보 | 제품 0.5.1, 45개 파일, 140,085바이트. SHA-256 `79dae3dd816139fd808afe25932ecdd66500a67239f29e47cf0af20794eeb41b` 일치. Java·SQL·Gradle 파일은 기존 ZIP 목록에 없다. |

Chrome의 MV3, 최소 버전 123, 필수 권한 4개, 선택적 `downloads`, CSP `connect-src 'none'`은 기준 커밋과 같다. Chrome 실기 시험과 장시간 시험의 결과는 이번 작업에서 재판정하지 않았다. 시험 ZIP·프로필·로그를 수정하지 않았다.

[시스템 구조](architecture/BACKEND_ARCHITECTURE.md) · [모듈 의존 관계](architecture/DEPENDENCY_MAP.md) · [실제 ERD](architecture/DATABASE_ERD.md) · [외부 의존성과 보안 검토](BACKEND_DEPENDENCIES.md)
