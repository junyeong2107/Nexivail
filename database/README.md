# MySQL 데이터베이스 준비

MySQL Community Server 8.4 LTS를 사용한다. CI는 8.4.13.1 이미지의 다이제스트를 고정한다. Windows에서 MySQL이 없으면 공식 설치 파일이나 ZIP을 [Windows 설치 문서](https://dev.mysql.com/doc/refman/8.4/en/windows-installation.html)에 따라 승인된 별도 인스턴스로 구성한다. 서비스·데이터 디렉터리·포트가 기존 인스턴스와 겹치지 않는지 확인하고 로컬 개발 인스턴스를 루프백에 바인딩한다.

관리자 MySQL 클라이언트에서 초기 구성한다. 이미 같은 스키마나 계정이 있으면 소유권과 권한을 먼저 확인한다. 두 번째 스크립트는 새 계정에만 한 번 적용한다.

```sql
SOURCE database/setup/01_databases.sql
SOURCE database/setup/02_local_users.sql
```

| 계정 접두어 | 대상 | 범위 |
| --- | --- | --- |
| `nexivail_dev_migrate` | `nexivail_dev` | 테이블 생성·변경과 스키마 이력용 읽기·쓰기 |
| `nexivail_dev_app` | `nexivail_dev` | 현재 내부 카탈로그 조회용 SELECT |
| `nexivail_test_migrate` | `nexivail_test` | 테스트 마이그레이션 |
| `nexivail_test_app` | `nexivail_test` | 제약과 롤백 시험을 위한 DML |

MySQL이 생성한 비밀번호를 비밀 저장소에 보관하고 [백엔드 환경변수](../backend/README.md)로 전달한다. 관리자 계정은 초기 SQL 실행에만 사용한다. 각 데이터베이스는 UTF-8 전체 문자 범위인 `utf8mb4`를 사용한다. 세션과 Hibernate 시간 기준은 UTC이며 SQL의 생성 시각 기본값도 UTC다.

테이블 SQL의 관리 위치는 [Flyway 마이그레이션](../backend/src/main/resources/db/migration/)이다. 이미 적용한 파일을 편집하는 대신 새 버전 SQL을 추가한다. 통합 시험 전용 DB에서만 합성 데이터를 쓴다. 운영 도입이 승인되면 배포 전에 TLS, 자격증명 보관, 독립 마이그레이션 실행과 복구 범위를 검증한다.

## 테이블 단위 실행 권한 검토

현재 개발 실행 계정은 스키마 SELECT를, 격리 테스트 실행 계정은 스키마 DML을 가지므로 같은 스키마의 Flyway 이력에도 해당 권한이 적용된다. 개발 계정이 쓰기를 거부하고 테스트 계정이 이력에 대해 `UPDATE ... WHERE 1=0`을 실행할 수 있음을 격리 환경에서 검증했다.

업무 테이블 단위로 바꿀 경우 격리 DB에서 마이그레이션 계정으로 Flyway를 먼저 실행하고, 관리자가 새 실행 계정에 필요한 업무 테이블 권한만 부여한다. 기존 스키마 전체 GRANT를 가진 계정에 테이블 GRANT를 추가하는 방식으로는 권한이 줄지 않는다. 새 계정으로 Actuator·업무 조회, 다른 스키마와 Flyway 이력 접근 거부를 확인하고 전환한다. 테스트 픽스처의 DML에도 같은 절차를 쓸 수 있다. 현재 로컬 및 CI 초기화 순서는 그대로 유지한다.
