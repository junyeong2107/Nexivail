# Nexivail

Nexivail은 브라우저에서 현재 탭 주소를 검사하는 Chrome Manifest V3 확장 프로그램이다. 0.1.0에서는 팝업을 열 때 검사하며, 검사 결과와 설정 인터페이스는 Chrome의 한국어 또는 영어 UI 언어에 맞춰 표시한다. 다른 언어에서는 영어가 기본이다.

## IntelliJ IDEA에서 열고 Chrome에 설치하기

1. IntelliJ IDEA에서 저장소 루트를 연다. 별도 빌드나 패키지 설치가 필요 없다.
2. Chrome에서 `chrome://extensions`를 열고 **개발자 모드**를 켠다.
3. **압축해제된 확장 프로그램을 로드합니다**를 선택하고 `manifest.json`이 들어 있는 `Nexivail/src/`를 지정한다. 이전에 프로젝트 루트를 선택했다면 `src/` 경로로 다시 추가한다.
4. 웹 페이지를 연 다음 확장 프로그램 메뉴에서 **Nexivail**을 클릭한다. **다시 검사**는 해당 시점의 활성 탭을 확인한다.
5. 코드를 변경한 뒤 확장 프로그램 관리 화면에서 Nexivail을 다시 로드한다.

## 표시되는 결과

| 표시 | 의미 |
| --- | --- |
| HTTPS 주소 | URL의 스킴이 HTTPS다. 인증서나 사이트 운영자의 신뢰도를 검사하는 기능은 추후 범위다. |
| HTTP 주소 | URL의 스킴이 HTTP다. 암호화되지 않는 연결임을 표시한다. |
| 추가 URL 의심 신호 | 호스트가 IP 주소 또는 퓨니코드 형식이거나 주소의 호스트 앞에 사용자 정보 필드가 있다. 정상 사이트에도 나타날 수 있다. |
| 주소 없음·미지원·오류 | 탭 권한, 브라우저 내부 페이지, 미지원 스킴 또는 API 오류 등으로 분석 결과를 얻지 못했다. |

**호스트 의심 신호 표시**를 끄면 IP 주소 및 퓨니코드 항목을 숨긴다. 설정은 동일 Chrome 프로필에서 유지된다. 피싱·사칭 판정, 악성 목록·추적기 차단, 개인정보 및 다운로드 경고, 기록, 예외 사이트 관리는 로드맵에 있다.

## 권한 및 데이터 처리

- `activeTab`은 사용자가 확장을 실행한 탭의 주소를 일시적으로 읽는 데 사용한다.
- `storage`는 호스트 의심 신호 설정을 해당 프로필의 `chrome.storage.local`에 저장하는 데 사용한다.
- 주소는 브라우저 안에서 일시적으로 분석한다. 호스트와 결과만 팝업으로 전달하며 전체 주소, 탭 기록, 주소에 포함된 인증 값은 저장하거나 외부로 보내지 않는다. 서버, 유료 API, 외부 라이브러리 및 원격 실행 코드가 없다.

## 테스트

Node.js 22 이상에서 `node --test tests/inspection.test.mjs`를 실행한다. 테스트는 합성 문자열과 Chrome API 대역을 사용하므로 네트워크 접속이 필요 없다.

브라우저에서 직접 확인하려면 Node 터미널에서 다음 명령으로 루프백 HTTP 페이지를 실행한다.

```powershell
node -e "require('node:http').createServer((req,res)=>res.end('Nexivail local test')).listen(8765,'127.0.0.1')"
```

1. `http://127.0.0.1:8765/`에서 팝업을 열어 HTTP 주소와 IP 신호가 표시되는지 확인한다.
2. 호스트 신호를 끄고 팝업을 닫았다 열어도 HTTP 표시는 유지되고 IP 신호는 사라지는지 확인한다.
3. `chrome://extensions`에서 팝업을 열어 주소를 읽을 수 없거나 지원되지 않는 상태가 표시되는지 확인한다.
4. 완료 후 테스트용 터미널에서 `Ctrl+C`로 종료한다.

[아키텍처](docs/ARCHITECTURE.md) · [진행 현황과 테스트 결과](ROADMAP.md)

## 출시

웹 스토어 제출용 ZIP에는 아래 실행 파일만 포함한다. 저장소 루트에서 PowerShell로 실행한다.

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
tar.exe -a -cf dist/Nexivail.zip -C src manifest.json `
  background/worker.mjs background/inspection.mjs core/url-analyzer.mjs `
  storage/settings.mjs popup/index.html popup/popup.css popup/popup.mjs `
  _locales/en/messages.json _locales/ko/messages.json
tar.exe -tf dist/Nexivail.zip
```

목록에 파일 10개가 표시되고 `manifest.json`이 ZIP 최상위에 있어야 한다. `.git/`, `.idea/`, 테스트, 프로젝트 문서, 구현 예정 폴더의 README는 로컬 개발용이다. Manifest에 실행 파일이나 리소스를 추가할 때는 위 목록도 갱신한다. [Chrome 웹 스토어 패키지 안내](https://developer.chrome.com/docs/webstore/prepare)

로컬 개발과 현재 기능의 운영에 별도 비용이 없다. Chrome 웹 스토어에서 처음 발행할 개발자 계정에는 일회성 등록비가 있다. [개발자 등록 안내](https://developer.chrome.com/docs/webstore/register)

공개 배포 전 실제 데이터 처리와 일치하는 개인정보처리방침을 공개하고, 개발자 대시보드에 해당 링크와 데이터 처리 내역을 등록한다. 로컬 처리도 공시 대상이다. [Chrome 확장 문서](https://developer.chrome.com/docs/extensions/) · [웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
