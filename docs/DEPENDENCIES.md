# 의존성과 데이터

| 항목 | 현재 선택 |
| --- | --- |
| 브라우저 런타임 | Chrome MV3와 브라우저 기본 API, ES Modules. 외부 npm 라이브러리, 서버, DB, 원격 실행 코드는 없다. |
| 테스트 | 공식 Windows x64 배포본 Node.js 24.23.0과 26.14.0에서 `node --test`를 실행했다. 다운로드는 각 릴리스의 SHA-256 목록과 대조했다. CI는 `extension/.nvmrc`의 24.23.0과 매트릭스의 26.14.0을 사용한다. [공식 배포 인덱스](https://nodejs.org/dist/index.json) |
| CI | 공식 GitHub Actions checkout v7.0.1과 setup-node v7.1.0을 커밋 SHA로 고정했다. 읽기 전용 권한으로 `npm test`를 실행한다. npm 패키지 설치는 필요 없다. [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1) · [setup-node](https://github.com/actions/setup-node/releases/tag/v7.1.0) |
| PSL | 공식 2026-11-29 스냅샷의 ICANN·PRIVATE 규칙을 전처리하여 번들한다. MPL 2.0은 상업적 이용을 허용하며 해당 소스와 고지를 유지한다. [공식 배포](https://publicsuffix.org/list/) · [MPL 2.0](https://www.mozilla.org/MPL/2.0/) |
| 알려진 위험 도메인 | 검증·라이선스가 확인된 위협 피드가 없어 배포 목록은 비어 있다. PSL은 도메인 경계 데이터다. |
| EasyList·EasyPrivacy | 공식 Git 스냅샷의 제한된 네트워크 부분집합을 CC BY-SA 3.0으로 제공한다. 고지와 원본 파일 해시를 보존하며 변환은 배포 준비에서만 실행한다. [출처와 재현 절차](FILTER_DATA.md) |

## PSL 전처리

공개용 제3자 데이터 ZIP에 대응 소스, 두 생성 스크립트와 검증값을 준비했다. [라이선스 페이지](store/public-policy/licenses.html) · [오프라인 재현과 SHA-256](store/public-policy/reproduce.txt)

- 원본은 [public-suffix-list.mjs](../extension/src/rules/public-suffix-list.mjs), 변환 코드는 [prepare-psl.mjs](../extension/scripts/prepare-psl.mjs), 배포에 포함되는 소스는 [public-suffix-rules.mjs](../extension/src/rules/public-suffix-rules.mjs)에 있다. 변환 결과는 정규화된 ASCII 목록과 원본 버전·커밋·SHA-256 및 MPL 2.0 고지를 포함한다.
- 갱신할 때 공식 배포의 UTF-8 원본과 ICANN·PRIVATE 구간을 확인하고, 기존 모듈의 템플릿 헤더 다음에 원본을 교체한다. 템플릿을 닫거나 보간할 수 있는 문자가 없는지 먼저 확인한다. `node extension/scripts/prepare-psl.mjs`로 번들을 생성하고 상류 원본 SHA-256과 생성 모듈의 값을 대조한다. `npm --prefix extension test`는 전처리 결과가 재현되는지 확인한다. [Phase 2 보고서의 스냅샷 정보](PHASE_2_REPORT.md#psl-출처-버전과-갱신)

## Unicode 및 Punycode

Unicode UTS #39 18.0.0의 공식 `confusables.txt`는 763,128바이트, 매핑 6,712개였다. 기존 자체 매핑 19개 중 15개가 공식 매핑과 정확히 일치했다. 차이는 U+03B5, U+03BA, U+03C4, U+03C7에서 확인했다. 공식 데이터는 다문자 매핑 및 정규화 규칙을 포함하므로, 기존 한 글자 브랜드 비교와 결과가 그대로 호환되지 않는다. 기반 데이터는 비교에만 사용했고 ZIP에 포함하지 않았다. 기존 제한된 매핑을 유지했으며 UTS #39 전체 지원을 주장하지 않는다. 채택을 검토할 때는 입력과 결과 범위를 정하고, 핀 버전과 [Unicode License V3](https://www.unicode.org/license.txt) 고지 및 오탐 회귀 테스트를 함께 갱신한다. [UTS #39](https://unicode.org/reports/tr39/) · [18.0.0 공식 데이터](https://www.unicode.org/Public/18.0.0/security/confusables.txt)

Punycode는 RFC 3492의 삽입, 가변 정수와 바이어스 갱신을 유지했다. 브라우저 URL 파서가 호스트를 먼저 검증하며, 자체 디코더는 DNS A-label 길이·문자 범위, 32비트 정수 및 Unicode 스칼라 범위를 방어적으로 확인한다. 정상 IDN은 Node의 `domainToASCII`·`domainToUnicode` 결과와 대조했다. 브라우저 IDNA가 허용하는 일부 선행 구분자 표기는 분석에 유지한다. 이는 RFC 부록 예제 디코더의 엄격한 입력 거부와 차이가 있다. [RFC 3492](https://www.rfc-editor.org/rfc/rfc3492.html)
