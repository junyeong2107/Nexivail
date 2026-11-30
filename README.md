# Nexivail

Nexivail은 브라우저에서 현재 탭 주소를 검사하는 Chrome Manifest V3 확장 프로그램이다. 팝업을 열 때 검사하며, 검사 결과와 설정 인터페이스는 Chrome의 한국어 또는 영어 UI 언어에 맞춰 표시한다. 다른 언어에서는 영어가 기본이다. 현재 구현은 팝업의 URL 검사와 로컬 설정까지다. 실시간 요청 차단, 제3자 요청 분석, 개인정보 유출 경고, 보안 활동 기록은 예정 기능이다.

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
| 주소 없음·미지원·오류 | 주소 권한이 없거나 다른 주소로 이동 중인 경우, 브라우저 내부 페이지, 미지원 스킴, API 오류 등으로 분석 결과를 표시할 수 없다. 탐색이 끝난 후 다시 검사할 수 있다. |

**호스트 의심 신호 표시**를 끄면 기존 IP 주소 및 퓨니코드 안내 항목을 숨긴다. 위험 점수는 같은 규칙으로 계속 계산한다. 설정은 동일 Chrome 프로필에서 유지된다.

## 위험 점수와 목록 일치

HTTP와 HTTPS는 연결 방식으로 따로 표시한다. 인증 관련 단어, 평범한 국제화 도메인, HTTPS 여부만으로 점수를 부여하지 않는다. 점수는 아래 근거의 합이며 악성 사이트일 확률을 의미하지 않는다. 0점에서도 URL만으로 사이트의 안전을 확인할 수 없다.

| 점수 | 근거 |
| --- | --- |
| +20 | URL 호스트 앞에 사용자 정보 필드가 있음 |
| +15 | 일반적인 로컬 범위 밖의 IPv4 또는 IPv6 주소를 직접 사용 |
| +45 | 보호 도메인 밖에서 Google, Microsoft, PayPal, GitHub를 사칭할 수 있는 형태가 발견됨 |
| +12 | 같은 라벨에서 라틴·키릴·그리스 문자 중 여러 체계 사용. 브랜드 사칭 점수가 적용되면 중복 계산하지 않음 |
| +10 | 호스트에 인증 관련 단어가 있고, 라벨이 6개 이상이거나 해당 라벨에 하이픈으로 구분된 부분이 3개 이상임 |
| +15 | 호스트 또는 URL 경로의 인증 관련 단어가 사용자 정보, IP 주소, 브랜드 또는 문자 혼합 신호와 동반됨 |

브랜드 규칙은 공식 도메인을 정확히 일치하거나 점 경계로 끝나는 하위 도메인에서 예외로 처리한다. 보호 외부에서는 공식 도메인을 호스트 안에 삽입한 경우, 제한된 유사 문자 치환 결과가 일치한 경우, 또는 브랜드 이름과 인증 문맥이 함께 나타난 경우를 표시한다. 유니코드 유사 문자 범위는 일부 라틴·키릴·그리스 형태로 제한된다. [RFC 3492 Punycode](https://www.rfc-editor.org/rfc/rfc3492.html)

팝업의 **도메인 목록**에서 한 줄에 호스트 하나씩 입력한다. 대소문자, 끝점과 IDN 표기를 정규화하고 정확한 호스트만 일치시킨다. **예외 → 사용자 차단 → 알려진 위험 목록** 순서로 적용한다. 목록 결과는 점수와 함께 표시하며, 현재 단계의 차단 목록 기능은 팝업 경고까지 제공한다. 요청 차단은 로드맵의 후속 범위다.

알려진 위험 목록을 대조하는 엔진은 구현되어 있다. 배포본의 목록은 비어 있고 테스트의 합성 도메인은 테스트 파일에만 있다. 추후 외부 목록을 추가할 때는 출처, 라이선스, 상업적 재배포 가능 여부를 먼저 확인한다.

## 권한 및 데이터 처리

- `activeTab`은 사용자가 확장을 실행한 탭의 주소를 일시적으로 읽는 데 사용한다.
- `storage`는 호스트 의심 신호 표시 설정과 사용자가 입력한 차단·예외 호스트를 해당 프로필의 `chrome.storage.local`에 저장하는 데 사용한다.
- 주소는 브라우저 안에서 일시적으로 분석한다. 호스트와 결과만 팝업으로 전달하며 전체 주소, 탭 기록, 주소에 포함된 인증 값은 저장하거나 외부로 보내지 않는다. 서버, 유료 API, 외부 라이브러리 및 원격 실행 코드가 없다.
- 확장 페이지의 콘텐츠 보안 정책(CSP)은 로컬 스크립트만 허용하고 스크립트에서 시작하는 네트워크 연결과 기본 폼 제출을 제한한다. 도메인 목록은 확장 메시지를 통해 로컬 저장소에 기록한다.

## 테스트

Node.js 22 이상에서 `node --test`를 실행한다. 테스트는 합성 문자열과 Chrome API 대역을 사용하므로 네트워크 접속이 필요 없다.

브라우저에서 직접 확인하려면 Node 터미널에서 다음 명령으로 루프백 HTTP 페이지를 실행한다.

```powershell
node -e "require('node:http').createServer((req,res)=>res.end('Nexivail local test')).listen(8765,'127.0.0.1')"
```

1. `http://127.0.0.1:8765/`에서 팝업을 열어 HTTP 주소와 IP 신호가 표시되는지 확인한다.
2. 호스트 신호를 끄고 팝업을 닫았다 열어도 HTTP 표시는 유지되고 IP 신호는 사라지는지 확인한다.
3. `chrome://extensions`에서 팝업을 열어 주소를 읽을 수 없거나 지원되지 않는 상태가 표시되는지 확인한다.
4. 완료 후 테스트용 터미널에서 `Ctrl+C`로 종료한다.

[아키텍처](docs/ARCHITECTURE.md) · [진행 현황과 테스트 결과](ROADMAP.md) · [1~3단계 검증 보고서](docs/VERIFICATION_REPORT.md)

## 출시

웹 스토어 제출용 ZIP에는 아래 실행 파일만 포함한다. 저장소 루트에서 PowerShell로 실행한다.

```powershell
New-Item -ItemType Directory -Path dist -Force | Out-Null
tar.exe -a -cf dist/Nexivail.zip -C src manifest.json `
  background/worker.mjs background/inspection.mjs core/url-analyzer.mjs `
  core/domain-validator.mjs core/idn.mjs core/phishing-detector.mjs core/risk-engine.mjs rules/domain-catalog.mjs `
  storage/settings.mjs popup/index.html popup/popup.css popup/popup.mjs `
  _locales/en/messages.json _locales/ko/messages.json
tar.exe -tf dist/Nexivail.zip
```

목록에 파일 15개가 표시되고 `manifest.json`이 ZIP 최상위에 있어야 한다. `.git/`, `.idea/`, 테스트, 프로젝트 문서, 폴더의 README는 로컬 개발용이다. 실행 파일이나 리소스를 추가할 때는 위 목록도 갱신한다. [Chrome 웹 스토어 패키지 안내](https://developer.chrome.com/docs/webstore/prepare)

로컬 개발과 현재 기능의 운영에 별도 비용이 없다. Chrome 웹 스토어에서 처음 발행할 개발자 계정에는 일회성 등록비가 있다. [개발자 등록 안내](https://developer.chrome.com/docs/webstore/register)

공개 배포 전 실제 데이터 처리와 일치하는 개인정보처리방침을 공개하고, 개발자 대시보드에 해당 링크와 데이터 처리 내역을 등록한다. 로컬 처리도 공시 대상이다. [Chrome 확장 문서](https://developer.chrome.com/docs/extensions/) · [웹 스토어 정책](https://developer.chrome.com/docs/webstore/program-policies/) · [사용자 데이터 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
