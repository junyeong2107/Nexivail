# Nexivail Phase 6.1.3 실행 경로 검증

기준은 `10a36f323d091516debda2739750727f7b420476`이다. 작업 전 로컬과 원격 `main`의 차이는 0/0이었고 기존 `.kronk/`는 그대로 보존했다. 확장 0.5.1과 백엔드 0.1.0을 유지한다.

## 결함 재현과 수정

| 결함 | 발생 조건과 원인 | 수정 경로와 확인 |
| --- | --- | --- |
| 필터링 상태가 실제 규칙과 불일치 | 저장값이 같고 캐시가 `ready`이면 DNR 조회를 생략했다. Chrome 159 기준판에서 광고 규칙 세트와 동적 예외를 제거한 뒤 상태를 조회해 `ready`와 미적용 규칙을 동시에 확인했다. | `filtering-manager.mjs`의 `reconcile`이 정적 규칙 세트와 지정 ID의 동적 예외를 조회하고 최신 Storage와 비교한다. 필요한 추가·삭제만 적용한다. 실제 Chrome 복구와 설정을 바꾸지 않은 재조회에서 중복 쓰기가 없음을 확인했다. |
| 오래된 설정 확인 및 오류 누락 | 외부 Storage 변경을 이벤트 리비전으로만 확인해 DNR 실행 중 변경 알림이 없으면 이전 설정을 완료로 표시했다. 동일한 설정에서 DNR 읽기 실패도 캐시에 가려질 수 있었다. | 쓰기 뒤 Storage 의도를 한 번 더 확인하며, 불일치하면 `updating`으로 응답하고 병합된 재조정을 예약한다. 동적 예외 변경과 정적 활성화 중의 조용한 외부 쓰기, API 실패와 회복을 모의 시험으로 확인했다. 정상 조회는 병렬 DNR 읽기 2회와 Storage 읽기 1회이며 DNR 쓰기 0회다. |
| Worker 상태 조회의 검증 경로 불일치 | 초기화 완료 후 일부 Worker 메시지는 검증을 기다리지 않고 설정과 캐시를 비교한 결과만 받았다. 갱신 요청은 별도의 상태 조회를 붙였다. | `worker.mjs`의 대시보드·옵션·URL 검사·직접 조회 및 갱신이 공통 비동기 검증 경로를 기다린다. 수동 갱신은 한 번만 대기한다. URL의 필터 상태와 도메인 보호 확인은 독립적으로 시작한다. 허용된 발신자, DNR 실패의 단일 응답과 오류 메시지 비노출을 모의 시험으로 확인했다. 실제 Chrome에서 대시보드·옵션 메시지로 복구도 확인했다. |
| 잘못된 장시간 자료의 검토 가능 판정 | 첫 시작과 마지막 상태만 선택하고 CPU 누락을 0으로 처리했다. 규칙 조건을 일부만 확인했고 문자열 `loopbackVerified`도 참으로 인정했다. | `analyze-release-stability.cjs`가 기록 순서, 중복, 종료 오류, 체크포인트의 원본 표본 일치, ZIP·버전·프로필·PID, CPU·메모리 값과 합계, 불리언 및 규칙 조건을 확인한다. 정상 합성 기록과 변형 자료를 대조했다. 분석 결과는 기능 및 자료 검토 자격이며 자원 안정성 합격을 뜻하지 않는다. |

수정 전 표적 시험에서 15개 중 4개가 실패했다. 브라우저의 DNR과 Storage는 독립 API라 두 응답 사이에 전역 원자성을 제공하지 않는다. 외부 변경이 끝난 뒤 검증된 최신 규칙으로 다시 조정한다. API가 거부하거나 변경이 이어지는 동안 `failed` 또는 `updating`으로 표시된다.

## 실행 대상과 확인 범위

| 영역과 파일 | 실행 확인 |
| --- | --- |
| `src/core`의 `domain-boundary`, `domain-validator`, `download-analyzer`, `idn`, `phishing-detector`, `privacy-analyzer`, `risk-engine`, `rule-compiler`, `url-analyzer`, `url-structure` | 정상·오류·상한·목록 우선순위·IDN·PSL·EXACT DNR 단위 시험과 실제 루프백 검증 |
| `src/background`의 `worker`, `inspection`, `privacy-inspection`, `download-inspection`, `rule-manager`, `filtering-manager`, `activity-manager` | 모의 Chrome의 실패·경쟁·권한·중복·발신자 시험 및 Chrome에서 실제 상태와 Worker 재기동 확인 |
| `src/content/privacy-inspector.mjs`, `src/storage/{settings,activity-store}.mjs` | 폼 경계·문서 교체·취소 및 설정 충돌·손상·활동 기록 상한 시험 |
| `src/popup/{index.html,popup.css,popup.mjs}`, `src/options/{index.html,options.css,options.mjs}`, `src/ui/{downloads,editors,theme}.mjs`와 양언어 리소스 | UI 생명주기 모의 시험, 실제 확장 팝업·옵션 문서, 권한 상태 메시지와 두 언어 키 확인 |
| `src/rules`의 도메인 목록·다운로드·필터링·보호·PSL·위험 정책 및 정적 JSON | 규칙 빌드·정적/동적 적용과 `prepare-psl.mjs --check`, `prepare-filter-rules.mjs --check` |
| `scripts/profile-phase35.cjs`, `profile-phase43.cjs`, `analyze-release-stability.cjs` | 짧은 실제 Chrome 프로필과 분석기 실행. `run-release-stability.cjs`, `start-release-stability.ps1` 및 1·4·8시간은 이번 변경에서 재실행 범위가 아니다. 역사적 Phase 4.1·4.2 진입점은 따로 전수 실행하지 않았다. |
| `backend/src/main`의 `NexivailApplication`, `ThreatCatalog`, `ThreatSource`, `ThreatSourceRepository`, `application*.yml`, Flyway V1·V2 및 JUnit 시험 | Java 21·Gradle 8.14.3 실제 MySQL 8.4.13 신규 스키마, JPA·권한·제약·롤백·시작 실패. 별도 격리 스키마에 Flyway V1을 적용하고 합성 행 삽입 후 V2 업그레이드, 기존 행 보존, 반복 적용 0개 확인 |
| `.github/workflows/test.yml`, `.github/workflows/backend-test.yml`, Chrome 배포 허용 목록 | Node 및 Java CI와 45개 항목의 별도 개발 ZIP 검증 |

## 회귀와 성능

Node 24.23.0과 26.14.0의 로컬 전체 테스트는 각각 156개 통과했다. `src/**/*.mjs`와 안정성 분석기를 대상으로 한 V8 계측은 두 버전에서 아래와 같았다. 수치는 코드 실행 범위이며 실제 브라우저 경로를 대신하지 않는다.

| 계측 대상 | 줄 | 분기 | 함수 |
| --- | ---: | ---: | ---: |
| 전체 | 97.19% | 86.70% | 77.29% |
| `filtering-manager.mjs` | 98.53% | 95.73% | 96.97% |
| `worker.mjs` | 89.01% | 86.60% | 81.82% |
| `analyze-release-stability.cjs` | 92.90% | 91.91% | 94.44% |

Worker의 일부 활동 기록 오류·저장 콜백, 분석기의 인수 오류 분기와 모든 Chrome API 예외 조합은 전수 계측되지 않았다. 분석기 CLI는 기존 시험 자료를 직접 읽혀 검증했다. MySQL은 로컬 통합 8개의 새 실행과 V1→V2 상향 경로를 확인했다. 백엔드 워크플로에 수동 실행 진입점을 추가했고, 기존 Java·MySQL 빌드 명령과 보안 구성을 유지했다.

Chrome 159 독립 프로필에서 상태 요청 300회를 예열 후 순차 측정했다. 전후 한 쌍의 관측값이다. CPU는 별도의 300회 구간에서 살아 있는 Chrome 프로세스의 CPU 시간 차이이며 전체 OS CPU 사용률과 구분한다.

| `getFilteringStatus` | 기준 | 수정 |
| --- | ---: | ---: |
| 중앙값 / p95 | 1.60 / 4.00ms | 3.00 / 4.10ms |
| 300회 CPU 시간 | 0.977초 | 1.390초 |
| Worker GC 전 / 후 힙 | 3,484,412 / 1,262,804 B | 3,874,836 / 1,272,812 B |
| 팝업 GC 전 / 후 힙 | 1,520,920 / 908,316 B | 1,521,360 / 908,340 B |
| 안정 상태 요청당 Storage 읽기 / DNR 읽기 / DNR 쓰기 | 1 / 0 / 0 | 1 / 2 / 0 |

현재 DNR을 확인하는 비용으로 중앙값이 늘었다. 정적·동적 규칙 읽기를 병렬화했고 브라우저 규칙이 같을 때 재등록 요청을 보내지 않는다. Chrome 123.0.6312.122와 159.0.8154.108에서 정적 규칙과 동적 예외가 빠진 경우 모두 복구했고, Chrome 159의 36초 시험에서 자연 종료한 Worker가 다시 시작한 뒤 루프백 호스트의 허용·차단을 확인했다.

Phase 4.3의 브라우저 도구를 현재 기준·수정판에 다시 실행했다. 일반 URL 100회, 양식 개인정보 검사 100회 및 대형 DOM·폼 경계, 도메인 목록 200개, 예외 50개, 활동 기록 200개와 표시 20개, 확장 화면 열기·닫기, 실제 루프백 파일 1·10개를 확인했다. URL 위험도와 개인정보 검사 결과는 전후 일치했다. 개인정보 검사와 실제 로컬 파일 취득에는 격리 시험용 Manifest의 루프백·다운로드 권한을 사용했다. 정식 Manifest의 다운로드 권한 미승인 상태는 실제 Chrome에서, 권한 승인·거부·회수 UI 흐름은 모의 API로 따로 확인했다.

| 실제 Chrome 159 통합 측정 | 기준 | 수정 |
| --- | ---: | ---: |
| URL 검사 100회, 필터 상태 포함, 중앙값 / p95 | 2.70 / 3.90ms | 4.60 / 6.20ms |
| 위 URL 검사 Storage 읽기 / DNR 읽기 / 쓰기 | 100 / 0 / 0 | 200 / 200 / 0 |
| 개인정보 검사 중앙값 / p95 | 5.90 / 9.70ms | 5.70 / 7.20ms |
| 다운로드 반복 1,000회 중앙값 / p95 | 2.50 / 3.40ms | 2.30 / 3.10ms |

필터 상태를 요청하지 않는 URL 검사에는 DNR 상태 조회를 추가하지 않는다. 개인정보·다운로드 수치의 차이는 이 단일 측정에서 관찰한 편차이며 해당 분석기의 변경 효과로 해석하지 않는다. 두 비교 로그, 36초 Worker 확인 로그와 로컬 커버리지는 `%TEMP%/nexivail613-chrome-054958878afa493986846c0a39389e31`에 있다. 백엔드 프로세스의 전후 성능은 별도로 재측정하지 않았다. 이번 단계의 백엔드 구성과 SQL은 기준과 동일하다.

## 패키지

기존 등록 및 장시간 시험용 ZIP은 140,085바이트이고 SHA-256은 `79dae3dd816139fd808afe25932ecdd66500a67239f29e47cf0af20794eeb41b`이다. 별도 개발 ZIP `Nexivail-0.5.1-phase6.1.3-dev.zip`은 140,764바이트이고 SHA-256은 `6668a930338eb98f36015fa54a5c102f1967594570989be80142a4895fe7ae2d`이다. README의 허용 목록 45개와 ZIP 각 파일의 원본 해시를 대조했다. 제품 Manifest, 선택 권한, 설정의 저장 키와 형식은 그대로다.

## 장시간 및 출시 조건

기존 유휴 시험의 원본 915개 표본과 해당 ZIP을 읽기 전용으로 확인했다. 1·4·8시간 체크포인트는 남아 있지만 사후 검사가 `chrome is not defined`로 실패했고 메모리 표본 한 건이 불완전하다. 새 분석기도 `failed`로 분류한다. 최종 1·4·8시간 실측 재실행, 반복 사용 8시간, 실제 툴바 팝업 종료와 브라우저 권한 확인창, 운영 DB는 미검증이다. 6.2 후속 개발은 별도 결정 사항이며 출시 승인 판단에는 위 검증이 남는다.
