# Nexivail 백엔드

Phase 6.1의 별도 Spring Boot 프로젝트다. 로컬 상태 확인은 `GET http://127.0.0.1:8080/actuator/health`를 사용한다. DB 연결에 성공하면 응답의 `status`는 `UP`이다. 응답에는 상태 그룹 이름이 포함될 수 있다. 공개 업무 API는 현재 범위 밖이다.

## Windows PowerShell과 IntelliJ

1. Java 21을 선택하고 [MySQL 준비 절차](../database/README.md)에 따라 개발 DB와 계정을 구성한다.
2. 개발 환경변수 `NEXIVAIL_DB_USER`, `NEXIVAIL_DB_PASSWORD`, `NEXIVAIL_MIGRATION_USER`, `NEXIVAIL_MIGRATION_PASSWORD`를 실행 프로세스에 전달한다. 기본 JDBC 주소는 루프백의 `nexivail_dev`이며 포트가 다르면 `NEXIVAIL_DB_URL`을 지정한다.
3. 저장소 루트에서 실행한다.

```powershell
.\backend\gradlew.bat -p backend clean build
.\backend\gradlew.bat -p backend bootRun
# 별도 터미널에서
Invoke-RestMethod http://127.0.0.1:8080/actuator/health
```

IntelliJ에서는 `backend/settings.gradle`을 독립 Gradle 프로젝트로 연결하고 Project SDK와 Gradle JVM에 Java 21, Gradle 배포 방식은 Wrapper를 선택한다. `NexivailApplication.main`에 실행 환경변수를 설정한다. 공유 실행 설정에 비밀번호를 저장하지 않는다. 키보드 종료를 사용하면 Spring Boot가 진행 중인 요청을 정리한다.

## 검증

`build`는 Java 컴파일, DB 없는 설정 테스트, 실행 JAR 생성을 수행한다. 실제 통합 테스트는 전용 `nexivail_test`에서 다음 변수로 실행한다. 테스트는 다른 DB 이름이나 비루프백 주소를 거부한다.

- `NEXIVAIL_TEST_DB_URL`, `NEXIVAIL_TEST_DB_USER`, `NEXIVAIL_TEST_DB_PASSWORD`
- `NEXIVAIL_TEST_MIGRATION_USER`, `NEXIVAIL_TEST_MIGRATION_PASSWORD`

```powershell
.\backend\gradlew.bat -p backend mysqlTest
```

CI는 공식 MySQL 컨테이너와 실행마다 생성한 임시 자격증명을 사용한다. 로컬은 MySQL 서버에 직접 연결하므로 Docker가 필요 없다. Gradle 결과물은 `backend/build/`에 두며 Chrome ZIP은 저장소 루트의 기존 확장 파일 목록을 사용한다. [검증 보고서](../docs/PHASE_6_1_REPORT.md)

업그레이드 회귀는 같은 격리 서버에 비어 있는 `nexivail_upgrade_test` 스키마를 요구한다. `nexivail_test_migrate`에 해당 스키마의 `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES`만 추가로 부여한다. 실행 계정에는 이 스키마의 권한을 부여하지 않는다. 테스트는 V1부터 합성 데이터를 넣고 V2를 적용한다.

동일한 격리 서버에서 재실행하려면 관리자가 비어 있는 별도 스키마를 준비하고 마이그레이션 계정에 같은 권한을 부여한다. 이름은 `nexivail_upgrade_test_` 뒤에 영문 소문자·숫자 1~32자를 붙인다. CI는 두 번째 실행에서 `nexivail_upgrade_test_repeat`를 사용한다. 기존 테이블과 Flyway 이력은 보존된다.

```powershell
$env:NEXIVAIL_TEST_UPGRADE_SCHEMA = 'nexivail_upgrade_test_repeat'
.\backend\gradlew.bat -p backend mysqlTest
```
