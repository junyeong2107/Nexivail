# 향후 DB 관계 및 제약 초안

회원·결제 스키마와 위협 공급 스키마를 분리하고 런타임 계정에 업무별 접근만 허용한다. 아래는 관계 및 제약 후보이며 MySQL DDL이나 보존 기간을 확정하지 않는다. 모든 PK는 내부 불투명 ID, 시간은 UTC, 금액은 통화별 최소 단위 정수로 모델링한다.

```mermaid
erDiagram
    users ||--o{ subscriptions : owns
    plans ||--o{ subscriptions : defines
    subscriptions o|--o{ payments : billed
    users ||--o{ payments : pays
    users ||--o{ licenses : holds
    plans ||--o{ licenses : grants
    subscriptions o|--o{ licenses : derives
    users ||--o{ devices : registers
    threat_sources ||--o{ threat_data_versions : publishes
    threat_data_versions ||--o{ threat_indicators : contains
```

## 계정 및 결제 후보

| 테이블 | 목적과 참조 | 고유 제약·인덱스 후보 | 보존·삭제 |
| --- | --- | --- | --- |
| `users` | 계정 상태와 외부 인증 주체. `user_id` PK | `UNIQUE(issuer,subject)`, 삭제 처리용 `(status,deleted_at)` | 계정 삭제 요청 시 접근 즉시 철회. 법적 보존 의무가 없는 식별정보는 삭제 |
| `plans` | 상품 정책 개정본과 기능 코드. `plan_id` PK | `UNIQUE(code,revision)`, `(status,code)` | 기존 계약 계산에 쓰이는 개정본은 불변 보존 |
| `subscriptions` | 월간·연간 계약과 결제 제공자 상태. FK `user_id,plan_id` | `UNIQUE(provider,provider_subscription_id)`, `(user_id,status,period_end)` | 종료 후 회계·분쟁 보존 기간 및 만료 검토 |
| `payments` | 결제·환불 결과와 영수증 참조. FK `user_id`, 선택적 `subscription_id`, 선택적 원 결제 `parent_payment_id` | `UNIQUE(provider,provider_transaction_id)`, `(user_id,occurred_at)`, `(parent_payment_id)` | 법정 보존 범위를 정하고 기간 후 삭제 또는 익명화 |
| `licenses` | 실제 기능 권한을 계산하는 사용권. FK `user_id,plan_id`, 선택적 `subscription_id,payment_id` | `UNIQUE(source_kind,source_ref,feature_code)`, `(user_id,feature_code,revoked_at,valid_until)` | 만료·철회 상태를 분쟁 기간까지만 보존 |
| `devices` | 기기 슬롯을 도입할 경우 설치에 발급하는 임의 식별자. FK `user_id` | `UNIQUE(user_id,installation_id)`, `(user_id,revoked_at,last_seen_at)` | 사용자가 철회할 수 있으며 오래된 비활성 등록을 정리 |
| `webhook_events` | 제공자 이벤트 중복 방지와 처리 결과. 제공자 식별자는 수신 시점에 미연결일 수 있어 강제 FK 없음 | `UNIQUE(provider,event_id)`, `(status,next_attempt_at)` | 재전송·분쟁 창에 필요한 ID·검증 요약만 보존. 원문 페이로드 저장은 기본 범위 밖 |

구독은 계약 상태이고 사용권은 기능별 집행 결과다. 구독 없는 영구 사용권은 결제 참조가 근거가 된다. 기기별 사용권이 필요할 때만 `license_devices` 연결 후보를 검토한다. 키는 `(license_id,device_id)`이며 활성 슬롯 제한은 같은 트랜잭션에서 검증한다. 기능별 권한과 환불의 복수 매핑이 필요해지기 전에는 독립 권한 이력 테이블을 추가하지 않는다.

## 위협 공급 후보

| 테이블 | 목적과 참조 | 고유 제약·인덱스 후보 | 보존·삭제 |
| --- | --- | --- | --- |
| `threat_sources` | 원본 출처, 라이선스, 신뢰 정책·활성 상태 | `UNIQUE(source_slug)`, `(enabled,last_verified_at)` | 사용한 출처와 라이선스 증거를 배포본 수명 동안 보존 |
| `threat_data_versions` | 소스별 스냅샷, 포맷, 서명·해시와 발행 상태. FK `source_id` | `UNIQUE(source_id,channel,version)`, `(source_id,channel,status,published_at)` | 활성본·정상 복구본과 감사에 필요한 매니페스트를 제한 보존 |
| `threat_indicators` | 배포 버전별 정규화한 지표 및 신호 코드. FK `version_id` | `UNIQUE(version_id,kind,canonical_key)`, `(version_id,kind)` | 버전 정리와 함께 삭제. 지표는 공급 데이터에 한하며 이용자의 검색 입력은 저장하지 않음 |

설정 동기화 확정 시에만 `user_settings` 후보를 추가한다. `user_id`를 PK/FK로 쓰고 동의 범위 내 필드·스키마·서버 리비전을 보존한다. 현재 앱의 저장 키를 그대로 서버 테이블로 복제할 필요는 없다.

이벤트의 고유 제약과 권한 상태 갱신을 가능하면 한 트랜잭션으로 처리한다. 같은 결제의 이벤트를 다시 받으면 이전 결과를 돌려준다. 역순 이벤트는 제공자 최신 상태 및 갱신 순서와 대조하고 되돌아간 상태로 권한을 복원하지 않는다. 기기 수 제한과 동시 환불은 해당 계정·계약 행을 일관된 순서로 잠그고, 교착은 제한해서 재시도한다. 고유 인덱스 경합과 격리 수준은 실제 MySQL 환경에서 검증한다. 카드번호·비밀번호 원문·인증 토큰 원문·방문 기록·다운로드 경로는 저장 범위 밖이다. [MySQL InnoDB 트랜잭션 격리](https://dev.mysql.com/doc/refman/8.0/en/innodb-transaction-isolation-levels.html)
