# Phase 5.1 출시 전 검증 및 스토어 정책 검토

0.5.0 개인정보 검사의 최종 문서 확인과 성능·유휴 시험은 [후속 검증 보고서](PRIVACY_PERFORMANCE_AND_STABILITY_REPORT.md)에 기록했다.

후속 0.5.0 안정화에서 다운로드 상태 요청과 항목 내 동일 URL 처리를 최적화했다. 권한·CSP와 공개 자료의 데이터 처리 범위를 유지했다. 최신 ZIP 해시와 전후 시험은 별도 보고서에 있다. [출시 전 최적화 결과](PRE_RELEASE_OPTIMIZATION_REPORT.md)

모델 안내 추가 이후 두 번째 최적화에서는 과도한 상태 재확인, 길이가 긴 파일명의 처리 및 안내 영역의 반복을 줄였다. [최종 종합 최적화](PRE_RELEASE_OPTIMIZATION_REPORT.md#최종-종합-최적화)

기준은 `7accac8f2c481efb6f683ef54c4c6660302849c8`(0.4.2)이다. 0.5.0은 출시 후보다. 제품 실행 파일의 변경은 Manifest 버전 필드 한 곳이다. 2026-12-06 KST에 공식 정책과 런타임 데이터 흐름을 검토했다.

## 정책과 코드의 대조

| 항목 | 검토 결과 |
| --- | --- |
| 단일 목적 | 웹 탐색 중 보안·개인정보 위험 신호 확인 및 사용자가 선택한 로컬 요청 보호다. URL 분석과 피싱 의심 신호는 현재 페이지 판단을, 도메인 차단과 광고·추적기 차단은 사전에 선택한 요청 보호를 지원한다. 개인정보 검사는 페이지 양식의 노출 가능성을, 다운로드 검사는 탐색 중 받은 파일의 메타데이터상 신호를 알려 준다. 활동 기록은 이 보호 동작의 결과만 선택적으로 기록한다. 광고 차단을 범용 콘텐츠 관리로, 다운로드 검사를 백신이나 파일 관리 서비스로 확장하지 않는다. 서로 연관된 기능이라는 검토 의견이며 실제 심사 결과는 별개다. |
| Limited Use와 사용자 데이터 | 로컬 처리하는 웹 주소와 양식 정보도 공개한다. 선언한 기능을 위해 필요한 정보만 사용한다. 제3자 전송·판매, 원격 개발자 접근, 사용자 추적 및 광고 제공 경로는 발견하지 않았다. 설치 전 공개와 명시적 동의 확인을 출시 조건으로 남겼다. |
| 권한과 MV3 | 기존 필수 네 권한과 선택적 `downloads`를 유지한다. 사용자 동작에 대한 일시적 탭 접근과 스크립트 삽입, 로컬 저장 및 Chrome 규칙으로 구현되어 있다. 권한별 호출, 최소 범위, 보존을 [권한 문서](PERMISSIONS.md)에 정리했다. |
| 등록 준비와 심사 | 정책 공개 페이지와 등록 내용이 실제 동작과 맞아야 한다. [대시보드 입력 초안](store/privacy-disclosure.md)과 [출시 체크리스트](store/pre-release-checklist.md)를 작성했다. 스토어 제출과 홍보 자료 제작은 진행하지 않았다. |

[프로그램 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [단일 목적](https://developer.chrome.com/docs/webstore/program-policies/quality-guidelines) · [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq/) · [공개 요건](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) · [최소 권한](https://developer.chrome.com/docs/webstore/program-policies/permissions) · [Manifest V3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3) · [등록 요건](https://developer.chrome.com/docs/webstore/program-policies/listing-requirements) · [심사 절차](https://developer.chrome.com/docs/webstore/review-process/)

## 데이터 흐름과 배포 코드 검토

| 처리 경로 | 접근·처리 | 보존 및 삭제 |
| --- | --- | --- |
| [현재 탭 검사](../extension/src/background/inspection.mjs) | 일시적으로 URL을 정규화한 뒤 호스트, 등록 가능 도메인 및 결과를 산출한다. URL 사용자 정보는 존재 여부만 신호로 사용한다. | 전체 URL은 저장하지 않는다. 화면에는 호스트와 검사 정보만 남는다. |
| [DOM 검사](../extension/src/background/privacy-inspection.mjs)와 [수집 함수](../extension/src/content/privacy-inspector.mjs) | 최상위 문서의 폼 메타데이터를 제한적으로 처리한다. 문서를 다시 확인한 뒤 제한된 위험 근거를 반환한다. | 폼 값, 쿠키, 사이트 저장소 및 요청 내용에 접근하는 코드가 없다. 원본과 상세 결과는 저장하지 않는다. |
| [다운로드 검사](../extension/src/background/download-inspection.mjs)와 [분석 함수](../extension/src/core/download-analyzer.mjs) | 사용자 요청 시 최근 24시간 최대 10개를 Chrome에서 받는다. 시크릿 항목을 제외하고 이름·로컬 경로·최초 및 최종 URL·MIME·상태·위험 코드와 시각을 일시 처리한다. | 원본은 팝업이나 Storage로 보내지 않는다. 팝업 결과를 지워도 Chrome의 원래 다운로드 이력은 유지된다. |
| [설정](../extension/src/storage/settings.mjs), [테마](../extension/src/ui/theme.mjs), [규칙](../extension/src/background/filtering-manager.mjs) | 표시 및 보호 설정과 사용자 제공 차단·예외 호스트를 보관하고 Chrome의 동적 규칙에 반영한다. | Chrome 프로필에 저장한다. 수정 또는 확장 제거로 관리한다. |
| [활동 기록](../extension/src/storage/activity-store.mjs) | 옵트인인 경우 작업 코드, 결과 코드, 분 단위 시각과 관리 상태를 보관한다. | 최대 200개·7일·32 KiB. 읽기·신규 저장 때 만료 항목을 정리하고, 전체 삭제 또는 기록을 끄면 로컬 기록을 삭제한다. |

전체 배포 JavaScript·HTML·CSS와 Manifest를 대상으로 실행 문자열, 원격 import·스크립트, CDN, 네트워크 송신, 위험 DOM 삽입, 민감 로그와 사이트 데이터 접근을 점검했다. URL 파싱과 PSL 출처 주석의 주소를 네트워크 호출과 구분했다. 확장 페이지의 CSP는 `connect-src 'none'`을 유지한다. Worker는 정확한 내부 페이지 주소와 확장 ID를 대조하며, 등록된 작업만 수신하고 설정 페이지의 작업 범위를 제한한다. 다운로드 입력은 별도로 검증한다. DOM 출력은 로컬 템플릿과 텍스트 렌더링을 사용한다.

한국어·영어의 상태 문자열을 확인했다. 알려진 위험 목록과 URL 신호, 다운로드의 Chrome 위험 판정과 Nexivail 규칙 근거를 구분한다. 광고 10개·추적기 15개 호스트에 적용되는 제한된 규칙 목록을 유지한다. 파일 내용은 검사하지 않는다.

## 제3자 데이터와 이미지

- Public Suffix List는 고정한 upstream 커밋의 ICANN·PRIVATE 부분을 전처리했다. 데이터 원본과 변환기를 보존하고 ZIP의 텍스트 모듈에 MPL 2.0·버전·커밋·출처 고지를 유지했다. 실제 공개 배포 전에 배포받는 사용자가 MPL 적용 자료의 변경용 소스에 접근할 경로를 확인한다. [데이터 출처](DEPENDENCIES.md#psl-전처리) · [MPL 2.0](https://www.mozilla.org/MPL/2.0/)
- EasyList와 EasyPrivacy는 고정 커밋에서 선별·변환했다. 두 JSON에 CC BY-SA 3.0을 적용하며 ZIP의 NOTICE에 저작자, 변환 범위, 라이선스 및 공개 원본 링크를 유지했다. 비공개 저장소 링크는 공개 재현 자료를 제공하는 경로로 간주하지 않는다. [원본 및 변환](FILTER_DATA.md) · [EasyList 공식 라이선스](https://easylist.to/pages/licence.html) · [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/legalcode)
- 기존 Nexivail 아이콘 16·32·48·128px를 유지했다. 저장소는 이를 Nexivail 디자인 리소스로 기록한다. 별도 제3자 이미지의 추가는 없으며 인터넷 외부 이미지 호출도 없다. 프로젝트 자체의 소프트웨어 라이선스를 변경하지 않았다. [아이콘 설명](../extension/src/assets/README.md)

## 패키지 검증

README 허용 목록으로 생성한 ZIP은 **135,656B, 45개**다. 기준 0.4.2는 135,656B, 45개였다. SHA-256은 `aa3d222526388954fba20a2b61a2b19753e8266dfc8c5fe17364d67490de4e05`다. ZIP의 각 항목을 로컬 소스 해시와 비교했다. 최상위 Manifest, 아이콘, 두 언어, 정적 규칙, CSP와 권한, 라이선스 고지를 확인했다. 저장소·IDE 설정, 테스트, 프로파일링, 보고서와 스크린샷은 허용 목록에 없다. [Chrome 제출 패키지 안내](https://developer.chrome.com/docs/webstore/prepare)

```text
manifest.json
background/{worker,inspection,rule-manager,filtering-manager,privacy-inspection,activity-manager,download-inspection}.mjs
core/{url-analyzer,domain-validator,idn,phishing-detector,risk-engine,domain-boundary,url-structure,rule-compiler,privacy-analyzer,download-analyzer}.mjs
rules/{domain-catalog,public-suffix-rules,risk-policy,protection-policy,filtering-policy,download-policy}.mjs
rules/{ads-rules,tracker-rules}.json
rules/filter-data-NOTICE.txt
storage/{settings,activity-store}.mjs
popup/{index.html,popup.css,popup.mjs}
content/privacy-inspector.mjs
_locales/{en,ko}/messages.json
assets/icon-{16,32,48,128}.png
options/{index.html,options.css,options.mjs}
ui/{editors,theme,downloads}.mjs
```

## 출시 승인

[한국어 개인정보처리방침](privacy-policy/ko.md)과 [영문 정책](privacy-policy/en.md)은 공개 전 초안이다. 확인된 운영자명·문의처·시행일과 공개 URL을 반영한 뒤 대시보드 공개 내용과 일치시킨다. 실제 툴바 및 권한 창 검증, 공개 사이트 호환성, 화면 읽기 프로그램과 1·4·8시간 시험은 [체크리스트](store/pre-release-checklist.md)에서 추적한다.

## Phase 4.3 성능 재확인

Chrome 158.0.8127.108에서 0.4.2와 0.5.0을 차례로 번갈아 실행했다. 기존 `profile-phase43.cjs`의 비교 커밋 선택을 시험용 복사본에서 0.4.2로 바꾸고, 총 여섯 개의 독립 프로필에서 동일한 루프백 페이지와 예열을 사용했다. 각 프로필에서 URL 검사와 개인정보 검사 각각 100회를 측정했다. 두 버전의 URL·개인정보 검사 응답은 시험마다 일치했다. 비교용 복사본과 시험 권한은 배포 파일에 포함하지 않았다.

| 회차 | 0.4.2 URL 중앙값 / p95 | 0.5.0 URL 중앙값 / p95 | 0.4.2 개인정보 중앙값 / p95 | 0.5.0 개인정보 중앙값 / p95 |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1.2 / 1.8 ms | 1.3 / 1.7 ms | 2.5 / 3.0 ms | 2.7 / 3.6 ms |
| 2 | 1.1 / 1.8 ms | 1.3 / 1.8 ms | 2.5 / 3.3 ms | 2.8 / 3.5 ms |
| 3 | 1.2 / 1.7 ms | 1.2 / 2.1 ms | 2.4 / 3.3 ms | 2.6 / 3.1 ms |

개인정보 검사 100회당 Storage 읽기 100회, 탭 조회 300회, 스크립트 실행 200회, 응답 중앙값 102B가 동일했다. 관측한 브라우저 프로세스들의 누적 CPU는 기준판 0.407–0.416초, 출시 후보 0.427–0.449초였다. 이는 프로세스 합계다. API별 호출량과 응답 왕복은 확인했지만 각 호출 시간, GC·스케줄링 및 실제 툴바 팝업의 그리기 비용은 독립적으로 분리하지 못했다. 기준 0.4.2의 p95는 3.0–3.3ms로 Phase 4.3 보고 당시의 3.8–4.1ms를 재현하지 않았다. 버전 문자열 외 실행 로직이 동일하므로 측정 차이의 원인을 특정하지 않았으며 성능 개선으로 해석하지 않는다.

| 공통 작업 후 JS 힙 | 0.4.2 | 0.5.0 |
| --- | ---: | ---: |
| Worker 강제 GC 전 / 후 | 2,121,448 / 1,441,820 B | 2,121,448–2,172,052 / 1,441,820–1,441,832 B |
| 팝업 강제 GC 전 / 후 | 1,092,872–1,093,736 / 662,432–662,984 B | 1,093,108–1,093,232 / 662,404–662,432 B |

## 실제 실행 결과와 환경 제한

| 시험 | 결과 |
| --- | --- |
| 자동 테스트 | 기준 0.4.2에서 137개 통과. 출시 후보는 Node.js 24.23.0·26.14.0에서 각각 137개 통과했다. 필터·PSL 생성 재현성, 한국어·영어 키, 발신자 제한과 비정상 입력, 설정 충돌·활동 기록 보존 경계 및 민감 데이터 제거 시험을 포함한다. |
| ZIP과 실제 DNR | Chrome 123.0.6312.122·158.0.8127.108에서 압축을 푼 정식 구성으로 광고 10개와 추적기 15개 호스트, 독립 전환, 사이트 예외 및 정확 호스트 우선순위 10을 루프백으로 재검증했다. Worker 자연 종료와 브라우저 재시작 뒤에도 차단과 예외가 유지됐다. |
| 실제 툴바·다운로드 권한 창 | 데스크톱 연결의 네이티브 파이프와 브라우저 호스트에 접근하지 못했다. 실제 툴바 부여와 권한 창은 미검증이다. 정식 후보에서 최초 다운로드 권한이 없고 검사가 시작되지 않는 상태를 두 Chrome에서 확인했다. 격리 모의 시험에서 승인·거부, 제한된 검색 요청, 팝업이 닫힌 뒤 회수 응답 처리를 확인했다. |
| 정상 공개 사이트 | Chrome 158에서 보호 켜짐과 꺼짐 모두 요청이 `net::ERR_NETWORK_ACCESS_DENIED`로 실패했다. 이 결과로 정상 사이트의 호환성을 판정할 수 없다. |
| 접근성 | 두 Chrome의 확장 문서에서 Tab·Enter·Space, 키보드 포커스, 193px 시험 폭과 긴 호스트를 확인했다. Chrome 158에서는 한국어 및 영어로 라이트·다크 선택, 활동 삭제 확인 표시와 다운로드 상태 영역 역할을 확인했다. 화면 읽기 프로그램 동작은 미검증이다. |
| 유휴 및 장시간 | 0.5.0 전체 보호를 켠 Chrome 158에서 기존 유휴 프로파일러를 **37.5초** 실행했다. 팝업 종료 후 32.4초와 37.5초 표본에서 Worker가 목록에 없었다. 브라우저 프로세스 합산 전용 메모리는 약 145 MiB였다. 1·4·8시간, 렌더러별 장기 작업 집합, 장기 객체 보유 경로와 동일 시간의 CPU 대조군 비교는 미검증이다. |

## 작업·검증 순서

2026-12-06 KST에 기준 커밋 및 자동 테스트를 확인하고 정책·데이터 흐름을 대조했다. Manifest 버전과 문서를 수정한 뒤 허용 목록으로 ZIP을 만들었다. 여섯 개 독립 프로필의 순차 비교가 끝난 후 DNR, 모의 권한, 키보드·언어와 유휴 시험을 진행했다.
