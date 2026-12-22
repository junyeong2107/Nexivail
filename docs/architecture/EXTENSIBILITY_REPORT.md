# Nexivail Phase 5.2.1 확장성 검토

기준은 `be070eb1a4b8c919c5899542b9cafe796657df32`의 실제 0.5.1 배포 후보다. 이번 단계는 설계 검토다. 서버 도입 시 수정 후보는 설계 문서에서만 다룬다.

## 현재 실행 경계

| 경계 | 파일·함수와 데이터 흐름 |
| --- | --- |
| 팝업·설정 | [popup.mjs](../../extension/src/popup/popup.mjs)와 [options.mjs](../../extension/src/options/options.mjs)가 확장 메시지를 보낸다. [mountEditors](../../extension/src/ui/editors.mjs)는 편집 시작값을 `expected`로 전달하고 충돌 시 초안을 유지한다. [mountTheme](../../extension/src/ui/theme.mjs)는 표시 테마만 직접 로컬 저장한다. [mountDownloads](../../extension/src/ui/downloads.mjs)는 사용자 조작에서 선택 권한을 요청한다. HTML·CSS·아이콘·언어 JSON은 이 표시 계층의 패키지 리소스다. |
| 메시지·수명 | [worker.mjs](../../extension/src/background/worker.mjs)의 `handlers`와 `onMessage`가 발신자 ID·URL 및 작업별 허용 범위를 검사한다. 설정 페이지의 권한은 편집에 한정된다. `sendResponse`는 필요한 결과만 반환한다. `initialize`와 변경 리스너가 재기동·설치·변경 시 저장 의도와 브라우저 규칙을 조정한다. |
| URL·피싱·도메인 | [inspectActiveTab](../../extension/src/background/inspection.mjs)이 탭과 로컬 설정을 읽고 [normalizeWebUrl](../../extension/src/core/domain-validator.mjs), [describeUrl](../../extension/src/core/url-analyzer.mjs), [assessNormalizedRisk](../../extension/src/core/risk-engine.mjs)에 전달한다. `inspectUrlStructure`, `findPhishingContext`, `decodeLabel`, `getDomainBoundary`가 URL 구조·IDN·브랜드·PSL 신호를 산출한다. 목록 일치와 규칙 기반 위험 점수는 별개다. |
| 개인정보 | [createPrivacyInspection](../../extension/src/background/privacy-inspection.mjs)이 제한된 탭에서 [collectPrivacy](../../extension/src/content/privacy-inspector.mjs)를 실행하고 문서 변경을 확인한 뒤 [analyzePrivacy](../../extension/src/core/privacy-analyzer.mjs)의 축소 결과를 전달한다. 입력값과 사이트 저장소는 검사 범위 밖이다. |
| 다운로드·AI 모델 | [createDownloadInspection](../../extension/src/background/download-inspection.mjs)이 설정과 선택 권한을 확인하고 사용자 요청에서만 최근 24시간 최대 10건을 조회한다. [analyzeDownload](../../extension/src/core/download-analyzer.mjs)와 [다운로드 정책](../../extension/src/rules/download-policy.mjs)이 제한된 유형과 신호를 계산한다. 파일명·경로·다운로드 URL과 MIME 원문은 UI·활동 기록에 전달하지 않는다. |
| DNR·보안 데이터 | [createRuleManager](../../extension/src/background/rule-manager.mjs)가 [selectProtectionHosts와 compileProtectionRules](../../extension/src/core/rule-compiler.mjs)로 정확 호스트 규칙을 준비한다. [createFilteringManager](../../extension/src/background/filtering-manager.mjs)가 정적 광고·추적기 규칙과 사이트 예외를 관리한다. [domain-catalog](../../extension/src/rules/domain-catalog.mjs)의 내장 위험 도메인 목록은 비어 있고 브랜드 기준과 PSL은 별도의 번들 데이터다. |
| 저장·활동 | [createSettingsStore](../../extension/src/storage/settings.mjs)가 `getSettings`, `setDomainLists`, `setFilteringSettings` 등에서 정규화·손상 처리·스냅샷을 담당한다. [createActivityRecorder](../../extension/src/background/activity-manager.mjs)와 [createActivityStore](../../extension/src/storage/activity-store.mjs)가 기본 비활성인 작업 결과 기록과 삭제 세대를 분리한다. 보호 규칙이나 검사 원문은 활동 기록에 저장하지 않는다. |

## 실제 결합과 이행 판단

- 분석기와 규칙 컴파일러에는 브라우저 API, 저장소, 회원 상태가 들어있지 않다. Worker와 관리자는 이미 필요한 Chrome API 객체를 받아 사용한다. 저장소 대체를 위해 실행 시점 추상화를 더 추가할 이점이 없다.
- 예외·차단 목록의 편집 충돌은 `expected`와 직전 로컬 스냅샷으로 검사한다. Chrome Storage 읽기와 쓰기는 단일 원자 연산이 아니다. 서버 동기화는 기존 편집 계약 뒤에서 서버 리비전과 조건부 갱신을 도입해야 한다. `domainLists`, `filteringSettings` 및 기존 검증 스키마는 지금 유지한다. 테마와 선택 권한은 기기별이고, 활동 기록은 삭제 및 보존 제한이 적용되는 별도 데이터다.
- `assessNormalizedRisk`는 `knownRiskDomains` 입력을 받을 수 있지만 `createRuleManager`는 내장 카탈로그를 직접 가져온다. 외부 목록을 실제로 도입할 때 버전이 검증된 하나의 입력을 Worker에서 두 경로에 연결한다. 브라우저 규칙 적용이 실패하면 UI에서 판정 데이터 버전과 적용 규칙 버전을 구분해야 한다.
- `worker.mjs`는 발신자 검증과 전달, 활동 기록 및 초기화를 한곳에서 조립한다. 향후 계정 명령이 생길 때 명령군을 별도 모듈에 배치할 수 있다. 이번 단계에는 새 기능·핸들러·저장 키가 없으므로 분리 비용을 도입하지 않았다.

## 설계 산출물과 검증

| 문서 | 범위 |
| --- | --- |
| [백엔드 설계](FUTURE_BACKEND_DESIGN.md) | 연결 지점, 동기화, 위협 데이터 수명, 운영 비용 |
| [DB ERD](FUTURE_DATABASE_ERD.md) | 후보 테이블, 제약, 상태 정합성, 보존 정책 |
| [API 명세](FUTURE_API_SPEC.md) | 요청 계약, 제한, 실패 시 로컬 동작 |
| [수익화 설계](MONETIZATION_DESIGN.md) | 기존 기능 유지, 권한 투영, 외부 서비스와 자체 구현 비교 |

이번 검토에서 Node.js 24.23.0과 26.14.0으로 전체 테스트를 실행했고 각각 146개가 통과했다. `src/`와 개발 실행 스크립트의 Git 차이가 없음을 확인했다. Manifest는 0.5.1, MV3, 최소 Chrome 123, 필수 권한 네 개 및 선택적 `downloads`와 `connect-src 'none'`을 유지한다. 실행 소스에서 외부 통신 호출을 추가한 변경은 없다.

기준 후보 `dist/Nexivail.zip`은 140,085바이트이며 SHA-256은 `79dae3dd816139fd808afe25932ecdd66500a67239f29e47cf0af20794eeb41b`이다. README와 ROADMAP, 설계 문서만 변경하므로 이번 작업 전후 비교에는 같은 ZIP을 사용한다. 별도 수정판 ZIP은 생성하지 않는다. 실행 파일·저장 키·권한·CSP가 동일하므로 런타임 비용 증가 근거는 없다. 워커 초기화·자연 종료, 팝업, URL·개인정보·다운로드 지연의 중앙값/p95, GC 전후 힙, Storage 횟수·리스너·반복 안정성은 신규 측정값이 없다. Chrome 123·158의 호환성 근거와 실제 툴바·권한 창 등 미검증 항목은 [이전 최종 검증 보고서](../store/FINAL_RELEASE_VERIFICATION_REPORT.md)에서 확인한다. 독립 장시간 시험 대상에는 접근하거나 새 브라우저 벤치마크를 병행하지 않았다. 출시 승인은 현재 보류 상태다.
