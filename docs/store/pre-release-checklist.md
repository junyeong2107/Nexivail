# Nexivail 0.5.1 출시 전 체크리스트

**출시 승인 보류.** 완료는 수행한 시험 또는 검토에만 적용한다. 환경 제한은 이유를 확인한 미검증 항목이다.

0.5.0 추가 안정화의 배포 SHA-256과 반복 시험 결과는 [최적화 보고서](../PRE_RELEASE_OPTIMIZATION_REPORT.md)에서 확인할 수 있다. 최초 출시 후보와 최적화 후보는 제품 버전이 같다.

최신 0.5.1 제출 후보 ZIP은 [최종 검증의 SHA-256](FINAL_RELEASE_VERIFICATION_REPORT.md#최종-패키지)을 대조한다. 제출 문안과 이미지의 언어는 [한국어](listing-ko.md)와 [영어](listing-en.md)로 구분한다.

| 상태 | 항목 및 승인에 필요한 증거 |
| --- | --- |
| 완료 | 0.5.1 ZIP과 README 허용 목록 대조, Manifest·권한·CSP 검사, 한국어·영어 자동 검증, 라이선스 고지 포함 |
| 완료 | 한·영 등록 문안 및 스크린샷, 아이콘과 홍보 이미지, 정적 정책 및 제3자 데이터 공개용 묶음 준비 |
| 완료 | 공개용 ZIP만 압축 해제해 PSL·광고·추적기 생성물을 재현하고 배포본과 SHA-256 대조 |
| 완료 | 공식 정책과 런타임 데이터 흐름 대조, 양언어 정책 초안과 대시보드 입력 제안 작성 |
| 사용자 확인 필요 | 공개 운영자명, 문의 이메일 또는 문의 URL과 사용자 지원 경로, 정책 시행일, 로그인 없이 열리는 정책 URL 및 [제3자 자료 공개 위치](public-policy/licenses.html) 확정. 게시 후 링크와 다운로드를 로그인 없이 확인 |
| 환경 제한 | Chrome 123과 현재 Chrome의 실제 툴바 `activeTab` 및 다운로드 승인·거부·회수. 실제 GUI 접근이 불가했던 결과와 아래 수동 절차를 연결한다. |
| 완료 | 공개 사이트의 일부 호환성. Chrome 123·158에서 광고·추적기 보호 켬·끔으로 검색, 뉴스, 로그인 양식, 카탈로그, 영상, 이미지, 정상 다운로드, 공개 API를 확인했다. 위키백과 예외를 적용해 페이지 로드를 재확인했다. |
| 미검증 | 커뮤니티 상호작용, 결제 전 화면 및 공개 사이트에서 실제 차단 요청이 예외로 풀리는 경로 |
| 미검증 | 화면 읽기 프로그램 및 장시간 CPU·메모리 합격. 최초 실행은 중단됐다. 별도 유휴 실행은 1·4·8시간을 수집했으며 DNR 사후 확인에 실패했다. 반복 검사 8시간 결과는 없다. [후속 시험 증거](../PHASE_6_1_2_REPORT.md#8시간-원본과-포장) |
| 출시 차단 문제 | 실제 권한 경로와 장시간 시험, 공개 정책·대시보드 내용·설치 전 공개 및 동의, 접근성을 확인한 뒤 스토어 제출용 승인을 판단한다. |

## 두 Chrome에서 실제 툴바와 선택 권한 확인

실제 Windows 화면에서 일반 프로필과 분리한 브라우저를 각 Chrome 실행 파일로 연다. 기존 로그인이나 개인 데이터를 가져오지 않는다. Chrome 123 시험 시 첫 줄을 해당 실행 파일 경로로 바꾼다.

```powershell
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$profile = Join-Path $env:TEMP ('nexivail-manual-' + [guid]::NewGuid())
& $chrome "--user-data-dir=$profile" chrome://extensions
```

각각 별도 시험 프로필을 열고 `dist/Nexivail.zip`을 푼 폴더를 `chrome://extensions`의 **압축해제된 확장 프로그램을 로드합니다**로 등록한다. 제품 Manifest를 그대로 사용한다. 무해한 시험 페이지는 아래 명령으로 로컬에 연다. 브라우저는 `http://localhost:8135/`와 출처가 다른 `http://127.0.0.1:8135/`를 연다. 양식에 실제 개인정보를 입력하지 않는다.

```powershell
node -e "require('node:http').createServer((req,res)=>{if(req.url==='/file'){res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename=nexivail-test.txt'});return res.end('Nexivail test fixture')}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<title>Nexivail test</title><form method=post><label>Test password <input type=password name=test></label></form><a href=/file>Download test text</a>')}).listen(8135,'127.0.0.1')"
```

1. 툴바에 Nexivail을 고정하고 실제 아이콘을 클릭한다. 홈에서 주소·연결 상태와 분석 결과가 보이는지 확인하고 보호 화면에서 개인정보 검사를 누른다. HTTP 양식의 위험 신호를 확인한다.
2. 검사 중 탭 전환이나 같은 URL 새로고침을 시도한다. 이전 문서 결과가 노출되지 않아야 한다. 새 문서에서 툴바로 다시 열고 검사를 반복한다. 다른 출처로 넘어간 뒤 권한이 없는 상태와, 해당 출처에서 새로 툴바를 연 뒤 권한이 부여된 상태를 구분해 기록한다. 내부 페이지에서는 검사 불가 상태를 확인한다.
3. 다운로드 보호는 기본 비활성이어야 한다. **활성화** 클릭에서 실제 Chrome 권한 확인창이 나타나는지 확인한다. 거부 후 권한 없이 유지되는지 확인하고, 다시 요청해 승인한다. 검사 버튼을 누르기 전에는 검색 결과가 없어야 한다. 엄밀한 호출 횟수는 별도 격리 계측으로 확인한다.
4. 시험 텍스트 파일을 다운로드하고 **최근 다운로드 검사**를 누른다. 제한된 파일 유형과 로컬 HTTP 관련 상태가 표시되며 파일 경로나 원본 다운로드 URL이 노출되지 않아야 한다.
   격리된 [모델 합성 메타데이터 시험](../AI_MODEL_DOWNLOAD_SECURITY.md)에서 모델 후보, 체크포인트 역직렬화 안내, Chrome 위험 표시가 구분되는지 확인한다.
5. 비활성화 직후 팝업을 닫고 다시 연다. 비활성 설정, 지워진 검사 결과, 실제 권한 회수를 확인한다. 다른 시험 창에서도 권한 변경 뒤 상태가 갱신되는지 확인한다. 실제 Chrome에서 회수 실패가 재현되지 않으면 격리 오류 주입 결과만 기록한다.
6. 키보드 Tab·Enter·Space, 라이트·다크, 긴 호스트·좁은 화면·오류와 삭제 확인 대화상자를 한국어·영어로 반복한다. 운영체제 화면 읽기 프로그램을 켜 이름·역할·상태 변경 안내를 확인한다.

각 행에 시간대가 포함된 시각, Chrome 버전, ZIP SHA-256, 프로필 유형, 조건, 기대 결과, 관찰 결과 및 상태를 남긴다. 실패 증거에는 시험용 데이터만 사용한다.

화면 읽기 시험은 위 시험 프로필에서 Windows 내레이터 또는 NVDA로 수행한다. 툴바 팝업을 열고 Tab·Shift+Tab으로 이동한 뒤 Enter·Space로 버튼과 체크박스를 조작한다. 검사 시작·완료, 권한 거부 오류 및 활동 기록 삭제 확인을 음성으로 구분할 수 있는지 기록한다. 라이트·다크, 좁은 창, 긴 시험 도메인, 확대 상태에서도 같은 순서와 이름을 확인한다.

## 정책과 라이선스 게시 준비

1. 별도 공개 정적 호스팅 대상으로 [public-policy](public-policy/)의 두 정책 HTML, 라이선스 HTML, 재현 절차와 제3자 데이터 ZIP만 준비한다.
2. 승인받은 운영자명, 문의처, 시행일과 공개 정책 URL을 두 언어에 반영하고 초안 표시를 정리한다. 실제 배포는 운영자의 별도 승인을 받은 뒤 진행한다.
3. 게시 후 로그인하지 않은 브라우저에서 두 정책과 라이선스 페이지가 열리고 ZIP을 내려받을 수 있는지 확인한다. 공개 ZIP의 해시를 보고서와 대조한다.
4. 확인한 최종 라이선스 및 소스 공개 주소를 배포용 `extension/src/rules/filter-data-NOTICE.txt`에 반영한다. 45개 허용 목록으로 배포 ZIP을 다시 만들고 파일별 해시와 최종 SHA-256을 대조한다.

## 정상 공개 사이트 확인

로그인이나 구매 없이 열 수 있는 정상 사이트를 각 유형별로 선택한다. 검색 결과, 로그인 양식 표시, 공개 영상 재생, 이미지·정적 리소스, 다운로드 링크, 결제 입력 전 화면, 공개 API 응답을 보호 끔과 켬에서 각각 비교한다. 동일 프로필에서 사이트 예외를 켠 결과를 별도로 기록한다. 승인 절차, 실제 계정 로그인 또는 결제는 시험 범위 밖이다. 접속 전 차단된 경우 네트워크 오류와 페이지 도달 여부만 기록한다.

## 장시간 시험

Phase 6.1.4 후보 시험은 PowerShell에서 `extension/scripts/start-release-stability.ps1 -Zip <후보ZIP> -Sha256 <검증한SHA256> -Seconds 28800 -Mode idle`로 시작한다. 반복 사용군은 `-Mode repeated`로 따로 실행한다. 3,600초 또는 14,400초의 유휴 시험도 같은 실행기를 사용한다. 28,800초 연속 유휴 시험의 1·4시간 체크포인트는 독립 실행과 구분한다. 잠금 복구 옵션은 기록된 실행기와 프로파일러 PID가 모두 종료된 경우에만 사용하며 이전 잠금 파일은 보존한다. 자원 판정은 동일 버전·환경의 비교군과 표본 연속성, CPU·메모리 추세 및 사후 차단을 함께 검토한다.

원본 로그를 유지한 채 `node extension/scripts/analyze-release-stability.cjs <실행-디렉터리>`로 검사한다. ZIP·세션 일치, 체크포인트 지연, 60초를 넘는 표본 공백, 5초를 넘는 경과 시각 오차, 누락된 메모리 표본과 DNR 사후 결과를 확인한다. `readyForResourceReview`를 받으면 처음·끝·최대 전용 메모리 및 작업 집합, 샘플에서 확인한 Worker 활성화, 시간당 구간 CPU와 같은 조건의 기준군을 비교한다. 비교 근거가 부족하면 자원 안정성은 미검증으로 남긴다. 구간 CPU는 두 연속 표본에 모두 있는 프로세스에 한정되며 브라우저 전체 메모리는 확장 단독 사용량과 구분한다. 유휴군 결과와 반복 작업군 결과는 따로 기록한다.

최종 후보의 압축을 푼 디렉터리를 지정한다. 각 시험의 JSONL은 새 경로를 사용한다. 아래 명령이 끝나면 마지막 행의 `event`가 `complete`이고 `elapsed`가 예정 밀리초 이상인지 확인한다. 시험 전원·절전 상태와 저장 공간을 확인하고 성능 측정은 한 번에 하나씩 실행한다.

```powershell
$env:NEX_PHASE31_SRC = 'C:\path\to\unpacked-release'
$env:NEX_PHASE35_STATE = 'active'
$seconds = 3600
$env:NEX_PHASE35_OUTPUT = Join-Path $env:TEMP 'nexivail-release-active-1h.jsonl'
node extension/scripts/profile-phase35.cjs idle $seconds
$last = Get-Content $env:NEX_PHASE35_OUTPUT -Tail 1 | ConvertFrom-Json
$last | Select-Object event, elapsed, startedAt, sampledAt, browser, profile
```

1시간 결과를 검토한 뒤 `active` 4시간에는 14,400초, `repeated` 8시간에는 28,800초와 별도 로그를 사용한다. `repeated`는 실제 확장 문서를 새로 열고 닫는다. `download-ready`와 `scans`는 격리 시험용 다운로드 권한이 필요하다. `scans`에는 루프백 호스트 권한만 추가한 별도 소스를 지정하고 활동 기록 비교에 `NEX_PHASE35_ACTIVITY=on`을 사용한다. 일반 배포본에는 시험 권한을 넣지 않는다. Worker 강제 GC나 힙 스냅샷은 유휴 시험이 끝난 뒤 별도 프로필에서 수행한다.

최신 개인정보 검사 빌드의 실제 짧은 세션과 `scans` 재현 절차는 [개인정보 검사 성능 및 안정성 검증](../PRIVACY_PERFORMANCE_AND_STABILITY_REPORT.md)의 장시간 절을 참고한다.

다른 벤치마크와 동시에 실행하지 않는다. 기준 0.4.2를 별도 경로에 확보한 뒤 아래 명령에서 `NEX_PHASE31_SRC`를 바꾼다. Chrome 123 시험에는 공식 시험 바이너리 경로를 `NEX_PHASE31_OLD`에 지정하고, 현재 Chrome 시험에서는 해당 환경 변수를 비운다. 실행당 새 프로필을 쓰며 전원, 탭 수, 버전과 순서를 고정한다. 1·4·8시간은 각각 3600·14400·28800초다.

```powershell
$env:NEX_PHASE31_SRC = 'C:\path\to\unpacked-release'
$env:NEX_PHASE35_STATE = 'off'
node extension/scripts/profile-phase35.cjs idle 3600 | Tee-Object phase51-off-1h.jsonl
```

| 군 | 실행 설정 |
| --- | --- |
| A 미설치 | `NEX_PHASE35_STATE=uninstalled` |
| B 0.4.2 비활성 | 0.4.2 ZIP, `off` |
| C 0.4.2 전체 보호 | 0.4.2 ZIP, `active` |
| D 다운로드 승인·미검사 | 격리 프로파일러의 `download-ready`는 별도 다운로드 권한 시험본 전용이다. 정식 제품은 위의 권한 승인 단계 후 유휴 세션으로 별도 기록한다. |
| E 반복 사용 | `repeated` |
| F 0.5.1 출시 후보 | 0.5.1 ZIP에서 `off`, `active`, `repeated`를 비교한다. |

| 군·버전·프로필 | 실제 시작·종료·경과 | Worker 종료·재시작 | 전용 메모리·렌더러 작업 집합 | Worker·팝업 GC 전후 힙 | CPU 누적 | 객체 보유·DNR·활동 한도·충돌 | 결과 및 로그 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 기록 양식 |  |  |  |  |  |  |  |

프로파일러가 출력한 프로세스 메모리는 브라우저 프로세스 범위 값이다. 렌더러만의 값이 필요하면 동일한 대상의 프로세스 측정을 별도로 기록한다. 정식 Worker 유휴 시험은 CDP 연결 없는 세션으로도 확인하고, 객체 보유와 강제 GC 시험은 별도 세션으로 구분한다.
