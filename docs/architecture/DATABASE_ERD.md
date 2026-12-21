# Phase 6.1 Flyway 스키마

Phase 6.1.2에서는 V1·V2를 유지했다. `ThreatSource`만 JPA로 매핑하며, `users`, `devices`, `threat_data_versions`를 포함해 네 테이블의 실제 제약조건은 격리 MySQL의 JDBC 시험으로 확인한다. 외래키는 참조 행이 있는 부모 삭제를 거부한다. [테이블별 시험 결과](../PHASE_6_1_2_REPORT.md#문제별-결과)

```mermaid
erDiagram
    users ||--o{ devices : registers
    threat_sources ||--o{ threat_data_versions : publishes
```

네 테이블의 PK는 `BIGINT AUTO_INCREMENT`인 내부 식별자다. 모든 생성 시각은 UTC `DATETIME(6)`이고 FK 삭제의 기본 제한을 사용한다. 계정·기기와 위협 데이터 사이에는 관계가 없다.

| 이력 | 테이블 | 값 제약과 키 | 상태·보존 |
| --- | --- | --- | --- |
| [V1](../../backend/src/main/resources/db/migration/V1__create_account_schema.sql) | `users` | 필수 `issuer`, `subject`. 두 열 조합의 대소문자를 구분하는 고유 키. `deleted_at` 인덱스 | 삭제 표시 시각만 모델링. 계정 삭제 작업과 보존 정책은 회원 기능 도입 때 확정 |
| V1 | `devices` | 필수 `user_id` FK와 `installation_id`. 둘의 고유 키, `(user_id,revoked_at)` 인덱스 | 철회 시각은 nullable. 기기 슬롯 정책과 경쟁 처리 규칙은 미구현 |
| [V2](../../backend/src/main/resources/db/migration/V2__create_threat_schema.sql) | `threat_sources` | 필수 고유 슬러그·이름. 라이선스 참조는 nullable | 위협 원본 식별과 출처 추적 기반. 현재 JPA가 매핑하는 테이블 |
| V2 | `threat_data_versions` | 필수 소스 FK, 채널·버전·64자 소문자 SHA-256. `(source_id,channel,version)` 고유 키와 발행 시각 인덱스 | 발행 시각은 nullable. 향후 현행·복구 버전과 보존 기간을 결정 |

Flyway가 `flyway_schema_history`를 관리한다. [이전 ERD](FUTURE_DATABASE_ERD.md)의 지표, 상품, 계약, 결제, 라이선스, 웹훅 테이블은 데이터 계약이 확정되는 단계의 후보다. 결제를 도입하면 외부 거래 ID의 고유 제약, 통화와 최소 단위 정수, 결제·환불 이벤트의 멱등성과 권한 투영을 함께 설계한다. 원문 비밀번호·카드·토큰과 브라우저 방문 기록·다운로드 경로를 넣을 컬럼은 현재 스키마에 없다.
