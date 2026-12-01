# 광고·추적기 필터 데이터

## 출처와 라이선스

광고 규칙은 EasyList의 광고 서버 구성 파일, 추적기 규칙은 EasyPrivacy의 일반 및 제3자 추적 서버 구성 파일에서 가져온다. 공식 두 템플릿에 포함된 예외 파일과 개별 차단 파일 안의 네트워크 예외도 함께 검토했다. 별도 지역 목록과 AdGuard 목록은 포함하지 않는다. [공식 저장소](https://github.com/easylist/easylist) · [사용한 커밋](https://github.com/easylist/easylist/tree/6f38cfc5a5b530ffbf8804a40df50804191e6390)

공식 라이선스는 GPLv3 이상과 CC BY-SA 3.0 이상 중 선택을 허용한다. Nexivail은 이 데이터에 CC BY-SA 3.0 Unported를 적용한다. 라이선스는 상업적으로도 이용·수정·재배포할 수 있게 하며, 출처와 라이선스 링크를 표시하고 개작을 밝혀야 한다. 배포하는 개작 데이터는 동일하거나 허용되는 호환 조건을 따라야 한다. 두 JSON의 출처, 수정 내용 및 라이선스를 배포 ZIP의 `rules/filter-data-NOTICE.txt`에 포함한다. [EasyList 공식 고지](https://easylist.to/pages/licence.html) · [CC BY-SA 3.0 법문](https://creativecommons.org/licenses/by-sa/3.0/legalcode)

- 저작자 표기 **The EasyList authors (https://easylist.to/)**
- 고정 커밋 `6f38cfc5a5b530ffbf8804a40df50804191e6390`, 2026-12-02 08:05:02 KST
- 확인한 공식 Git 아카이브 SHA-256 `c7bd8b7c50e58079283aea990433669aff9c7cc77a826690e6cefdeb7c02792f`
- 실제 입력 파일별 SHA-256 및 선택 호스트는 [snapshot.json](../vendor/easylist/snapshot.json)에 기록한다. [변환 코드](../scripts/prepare-filter-rules.mjs)와 바이트를 변경하지 않은 [원본 파일](../vendor/easylist/)을 보관한다.

## 변환 범위

개발 시 주석과 빈 줄을 제외하고 호스트 전체에 대한 차단 중 엄격하게 해석 가능한 형식만 읽는다. `||host^`와 `||host^$third-party`에 근거한 선택 DNS 브랜치만 묶고 제3자 HTTP·HTTPS와 카테고리별 리소스 유형으로 좁힌다. 후보는 로그인, 결제, 동영상, CDN 등 혼용 서비스와 원본 허용 조건을 고려해 호스트 단위로 선별했다. DNS 정규화, 중복 제거, 호스트 경계, DNR 규칙 세트 한도와 생성물 재현성을 검사한다.

호스트가 명시된 원본 네트워크 예외나 `badfilter`의 요청 호스트와 겹치면 후보 브랜치를 제외한다. 호스트가 없는 경로 예외에 양의 사이트 조건이 있으면 보수적으로 사이트 전체를 제외한다. 이 방식으로 소스가 허용하는 요청을 보존할 수 있는 대신, 해당 사이트에서 추가 요청도 통과할 수 있다. 정확히 옮길 수 있는 문서 예외 4개는 프레임과 원래 경로를 사용하며, `coremetrics.com`의 원본 스크립트 주소 예외 1개는 DNR URL 필터로 보존한다. 미지원 문법을 제한할 수 없는 예외로 판단하면 생성에 실패한다.

| 집계 | EasyList | EasyPrivacy |
| --- | ---: | ---: |
| 지원하는 고유 차단 원본 호스트 | 44,931 | 3,069 |
| 중복 제거 | 3 | 0 |
| 미지원 차단 문법 | 705 | 45 |
| 후보 범위 밖 원본 호스트 | 44,924 | 3,060 |
| 수동 검토한 후보 브랜치 | 10 | 15 |
| 보수적인 예외 처리로 제외된 후보 | 7 | 10 |
| 배포 대상 호스트 | 3 | 5 |
| 실제 배포 DNR 규칙 | 6 | 6 |

공통으로 확인한 원본 네트워크 예외는 1,614개다. 필터링 범위 밖 691개, 제한된 사이트로 보존한 11개, 호스트 경계에서 검토한 907개, DNR로 옮긴 5개를 포함한다. 제외 사이트 도메인 84개를 각 차단 규칙에 적용한다. 각 세트의 규칙은 도메인을 묶는 차단 규칙 1개와 원본 예외 5개다.

| 구분 | 배포 대상 호스트 |
| --- | --- |
| 광고 | `banners.adform.net`, `image2.pubmatic.com`, `u.openx.net` |
| 추적기 | `bam-cell.nr-data.net`, `dpm.demdex.net`, `in.hotjar.com`, `ping.chartbeat.net`, `script.hotjar.com` |

범용 URL·정규식 차단, 스크립트 주입, 리디렉션, CNAME 추적, 요소 숨김 및 팝업을 흉내 내지 않는다. 공개 사이트의 로그인·결제·동영상은 시험하지 않았다. 제3자 리소스 중 정상 기능과 혼용되는 요청은 차단될 수 있다. 문제가 생긴 사이트는 두 기능의 공통 사이트 예외에 추가할 수 있다.

## 재현 및 갱신

```powershell
node scripts/prepare-filter-rules.mjs
node scripts/prepare-filter-rules.mjs --check
node --test tests/filtering.test.mjs
```

갱신할 때 공식 두 템플릿의 소스 구성과 라이선스를 검토한 뒤 커밋·파일 해시와 표시 버전을 함께 갱신한다. 대상 호스트의 용도와 새 네트워크 예외를 확인하고 생성 결과를 비교한다. 실제 필터는 ZIP에 포함된 빌드 결과로만 갱신된다. 런타임은 외부 원본이나 코드를 가져오지 않는다.
