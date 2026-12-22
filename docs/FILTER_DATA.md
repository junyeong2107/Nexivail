# 광고·추적기 필터 데이터

## 출처와 라이선스

광고 규칙은 EasyList의 광고 서버 구성 파일, 추적기 규칙은 EasyPrivacy의 일반 및 제3자 추적 서버 구성 파일에서 가져온다. 공식 두 템플릿에 포함된 예외 파일과 개별 차단 파일 안의 네트워크 예외도 함께 검토했다. 별도 지역 목록과 AdGuard 목록은 포함하지 않는다. [공식 저장소](https://github.com/easylist/easylist) · [사용한 커밋](https://github.com/easylist/easylist/tree/6f38cfc5a5b530ffbf8804a40df50804191e6390)

공식 라이선스는 GPLv3 이상과 CC BY-SA 3.0 이상 중 선택을 허용한다. Nexivail은 이 데이터에 CC BY-SA 3.0 Unported를 적용한다. 라이선스는 상업적으로도 이용·수정·재배포할 수 있게 하며, 출처와 라이선스 링크를 표시하고 개작을 밝혀야 한다. 배포하는 개작 데이터는 동일하거나 허용되는 호환 조건을 따라야 한다. 두 JSON의 출처, 수정 내용 및 라이선스를 배포 ZIP의 `rules/filter-data-NOTICE.txt`에 포함한다. [EasyList 공식 고지](https://easylist.to/pages/licence.html) · [CC BY-SA 3.0 법문](https://creativecommons.org/licenses/by-sa/3.0/legalcode)

- 저작자 표기 **The EasyList authors (https://easylist.to/)**
- 고정 커밋 `6f38cfc5a5b530ffbf8804a40df50804191e6390`, 2026-12-02 08:05:02 KST
- 확인한 공식 Git 아카이브 SHA-256 `c7bd8b7c50e58079283aea990433669aff9c7cc77a826690e6cefdeb7c02792f`
- 실제 입력 파일별 SHA-256 및 선택 호스트는 [snapshot.json](../extension/vendor/easylist/snapshot.json)에 기록한다. [변환 코드](../extension/scripts/prepare-filter-rules.mjs)와 바이트를 변경하지 않은 [원본 파일](../extension/vendor/easylist/)을 보관한다.
- 공개용 ZIP에는 두 생성기, 변환에 필요한 모듈, 원본 스냅샷, 배포 규칙과 라이선스 고지가 들어 있다. 빈 디렉터리에서 이 ZIP만으로 재현할 수 있다. 최종 공개 URL이 확정되면 배포용 NOTICE에 반영한다. [라이선스 페이지](store/public-policy/licenses.html) · [재현 명령과 SHA-256](store/public-policy/reproduce.txt)

## 변환 범위

개발 시 주석과 빈 줄을 제외하고 호스트 전체에 대한 차단 중 엄격하게 해석 가능한 형식만 읽는다. `||host^`와 `||host^$third-party`에 근거한 선택 DNS 브랜치만 묶고 제3자 HTTP·HTTPS와 카테고리별 리소스 유형으로 좁힌다. 후보는 로그인, 결제, 동영상, CDN 등 혼용 서비스와 원본 허용 조건을 고려해 호스트 단위로 선별했다. DNS 정규화, 중복 제거, 호스트 경계, DNR 규칙 세트 한도와 생성물 재현성을 검사한다.

광고와 추적기의 원본 네트워크 예외를 출처별로 처리한다. 변환 가능한 예외는 원래 URL 필터, 리소스 종류, 제3자 조건과 요청 개시 사이트의 포함·제외 조건을 유지한다. DNR `allow`에는 해당 카테고리의 요청 대상 호스트를 추가한다. 생성기는 두 카테고리 호스트의 포함 관계를 검사하므로 한쪽의 네트워크 예외가 다른 쪽의 차단을 해제하지 않는다. 예를 들어 `ads.pubmatic.com/adserver/js/`는 지정 사이트의 스크립트에만 허용한다.

Chrome 123에서 호스트가 붙은 일반 URL 패턴, 리소스 종류 및 사이트 조건을 검토했다. 이번 배포의 차단 규칙은 기존 호스트 기반 방식을 유지하며, 경로 조건은 원본 예외를 보존하는 데 사용한다. 지원할 수 없는 예외나 `badfilter`는 관련 호스트 차단을 제외한다. 호스트가 없고 포함 사이트만 알 수 있는 미지원 예외는 해당 요청 개시 범위를 차단 대상에서 제외한다. 범위를 제한할 수 없는 예외는 빌드를 중단한다.

프레임 단위 원본 문서 예외 4개는 자식 요청에도 영향을 주므로 `allowAllRequests`로 보존한다. 이 4개만 두 세트에 공유하며 범위를 `document`와 `subdocument` 원본 조합에 맞춘다. 기존 84개 공통 사이트 제외는 현재 생성물에 없다. 우선순위 10의 정확 호스트 차단은 이 문서 예외와 네트워크 예외보다 우선한다. [DNR 조건과 규칙 우선순위](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)

| 집계 | EasyList | EasyPrivacy |
| --- | ---: | ---: |
| 지원하는 고유 차단 원본 호스트 | 44,931 | 3,069 |
| 중복 제거 | 3 | 0 |
| 미지원 차단 문법 | 705 | 45 |
| 후보 범위 밖 원본 호스트 | 44,924 | 3,060 |
| 수동 검토한 후보 브랜치 | 10 | 15 |
| 예외 변환 불가로 제외된 후보 | 0 | 0 |
| 배포 대상 호스트 | 10 | 15 |
| 해당 범위 밖 네트워크 예외 | 736 | 845 |
| 카테고리 네트워크 허용 규칙 | 12 | 17 |
| 공유 문서 허용 규칙 | 4 | 4 |
| 실제 배포 DNR 규칙 | 17 | 22 |

각 세트에 여러 호스트를 묶은 차단 규칙 한 개가 있다. 배포 JSON에는 공유 문서 허용이 세트별로 포함되므로 전체는 차단 2개와 허용 37개다. 초기 배포 대비 광고 호스트 7개, 추적기 호스트 10개를 추가했다.

| 구분 | 배포 대상 호스트 |
| --- | --- |
| 광고 | `ad.doubleclick.net`, `ads.pubmatic.com`, `ads.rubiconproject.com`, `banners.adform.net`, `fastlane.rubiconproject.com`, `ib.adnxs.com`, `image2.pubmatic.com`, `paid.outbrain.com`, `secure.adnxs.com`, `u.openx.net` |
| 추적기 | `api-js.mixpanel.com`, `api.mixpanel.com`, `b.scorecardresearch.com`, `bam-cell.nr-data.net`, `bam.nr-data.net`, `c.clarity.ms`, `config.parsely.com`, `dpm.demdex.net`, `in.hotjar.com`, `ping.chartbeat.net`, `sb.scorecardresearch.com`, `script.hotjar.com`, `static.chartbeat.com`, `static.hotjar.com`, `www.clarity.ms` |

범용 URL·정규식 차단, 스크립트 주입, 리디렉션, CNAME 추적, 요소 숨김 및 팝업을 흉내 내지 않는다. 공개 사이트의 로그인·결제·동영상은 시험하지 않았다. 제3자 리소스 중 정상 기능과 혼용되는 요청은 차단될 수 있다. 문제가 생긴 사이트는 두 기능의 공통 사이트 예외에 추가할 수 있다.

## 재현 및 갱신

```powershell
node extension/scripts/prepare-filter-rules.mjs
node extension/scripts/prepare-filter-rules.mjs --check
node --test tests/filtering.test.mjs
```

갱신할 때 공식 두 템플릿의 소스 구성과 라이선스를 검토한 뒤 커밋·파일 해시와 표시 버전을 함께 갱신한다. 대상 호스트의 용도와 새 네트워크 예외를 확인하고 생성 결과를 비교한다. 실제 필터는 ZIP에 포함된 빌드 결과로만 갱신된다. 런타임은 외부 원본이나 코드를 가져오지 않는다.
