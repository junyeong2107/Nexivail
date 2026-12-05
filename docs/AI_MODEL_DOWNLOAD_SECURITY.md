# AI 모델 다운로드 위험 안내

제품 버전은 0.5.0이다. 구현 전 기준은 `09be2abe6bd8f02dbbb95bd226d523d8868db133`이다.

## 확장자 분류

| 마지막 확장자 | 팝업 유형 | 기본 판정 |
| --- | --- | --- |
| `.gguf`, `.ggml`, `.safetensors`, `.onnx` | AI 모델 파일 후보 | 확장자 자체에 의한 위험 상향 없음 |
| `.pkl`, `.pickle` | 직렬화 데이터 파일 후보 | 신뢰할 수 없는 데이터의 역직렬화에 따른 코드 실행 가능성 안내 |
| `.pt`, `.pth`, `.ckpt` | 모델 체크포인트 후보 | 저장 형식과 로더에 따른 역직렬화 주의 |
| `.bin` | 기존 기타 파일 유형 | 기존 신호를 적용 |

확장자는 실제 형식과 무결성을 보증하지 않는다. 모델 파일 내부의 악성코드, 변경된 대화 템플릿 또는 가중치 변조를 검사하지 않는다. 다운로드 출처의 평판만으로 결과를 낮추지 않는다. 안내는 배포자와 출처를 확인하고 필요한 경우 격리 환경을 사용하도록 한다. [Python Pickle 경고](https://docs.python.org/3/library/pickle.html) · [PyTorch 로더 경고](https://docs.pytorch.org/docs/stable/generated/torch.load) · [PyTorch 직렬화 형식](https://docs.pytorch.org/docs/stable/notes/serialization) · [Safetensors 문서](https://huggingface.co/docs/safetensors/index)

## 기존 위험 신호와의 결합

- 대소문자, 경로 및 말미 점·공백 처리 뒤 마지막 확장자를 사용한다. 실행·스크립트·바로 가기 등 활성 유형 직전의 모델·직렬화 확장자는 이중 확장자로 표시한다. 예를 들어 `model.gguf.exe`는 실행 파일 위장이다. 모델의 양자화·버전·분할 표기가 마지막 모델 확장자 앞에 붙는 경우 이중 확장자로 표시하지 않는다.
- 직렬화·체크포인트 파일의 역직렬화 주의는 한 항목에 한 번 추가한다. 기존 HTTP·다운그레이드·공개 IP·방향 제어 문자·MIME 비교와 결합한다. 실행성 MIME이 모델 확장자와 충돌하면 기존 불일치 근거로 표시한다. 체크포인트의 ZIP MIME은 가능한 컨테이너이므로 불일치 처리하지 않는다.
- Chrome 위험 코드는 Nexivail 분류와 별도로 표시한다. 원본 경로, 파일명, URL, MIME 원문이 UI·Storage·활동 기록으로 전달되는 경로를 추가하지 않았다. 기존 검사의 최근 24시간, 최대 10개, 선택 권한 및 사용자 요청 조건을 유지한다. [권한과 데이터 처리](PERMISSIONS.md)

## 검증

- 기준 Node.js 24의 139개를 유지했고, Node.js 24.23.0·26.14.0에서 각각 143개가 통과했다. 모델 후보, 직렬화·체크포인트, 위장 실행 파일, 화면 표시에 회귀 테스트 4개를 추가했다. 기존 한국어·영어 키 검증에 새 안내를 포함했다.
- Chrome 123.0.6312.122와 Chrome 158.0.8127.108에서 압축을 푼 0.5.0의 권한 미부여 상태와 검색 불가를 확인했다. 격리 시험에서 기존 `profile-phase43.cjs mock`의 합성 다운로드 항목을 `.gguf`와 `.ckpt`로 바꿔 실제 확장 팝업의 분류와 안내, Chrome 위험 표시, 원본 미노출을 검증했다. 승인·거부·회수는 모의 응답이었다. 모델 파일은 다운로드하거나 열지 않았다. 실제 툴바 권한 확인창은 [출시 체크리스트](store/pre-release-checklist.md)의 미검증 항목이다.

## 처리 시간과 메모리

Node.js 24.23.0에서 각 버전을 일곱 개 독립 프로세스에서 교대로 실행했다. 로컬 분석기 모듈만 불러온 뒤 `--expose-gc`로 초기화 후 상태를 측정했다. 합성 메타데이터 8개를 순환하며 10,000회 예열하고 100,000회를 측정했다. 시간과 힙은 표본 중앙값이다.

| 측정 | 기준 | 수정 |
| --- | ---: | ---: |
| 분석기 모듈 import | 9.13ms | 7.75ms |
| 초기화 직후 GC 후 힙 증가 | 771,928B | 762,592B |
| 분석 100,000회 | 208.9ms | 203.6ms |
| 반복 직후 GC 전 프로세스 JS 힙 | 5,528,536B | 5,573,144B |
| 반복 직후 GC 후 프로세스 JS 힙 | 4,842,616B | 4,834,824B |

분석 시간 범위는 기준 203.7–213.2ms와 수정 197.9–230.8ms로 겹쳤다. 초기화 측정에는 로컬 파일 읽기와 모듈 로딩이 포함된다. 힙은 Node 프로세스 값이며 Chrome Worker 단독 메모리로 해석하지 않는다. 별도 초기화 경로나 캐시를 추가하지 않았다.

배포 ZIP 항목 45개를 README 허용 목록과 소스 해시로 대조했다. 기존 135,988B에서 136,763B로 775B 증가했다. SHA-256은 `0ab94be316fb58e5544ee00b314eeb3c06cc125c22363a016615cadc78f12c9a`다. 제품 Manifest, 브라우저 권한 및 CSP를 유지했다.

## 출시 전 최종 보완

- 기존 아홉 가지 확장자를 유지한다. GGUF, Safetensors, ONNX 문서와 IANA 등록 목록, PyTorch의 ZIP 컨테이너 문서를 대조했다. 공개 GGUF와 Safetensors 예시 양쪽에서 HTTP HEAD 최종 응답은 `200 application/octet-stream`이었다. 파일 본문은 받지 않았다. `binary/octet-stream`은 호환성을 위한 일반 바이너리 표기로 유지한다. 둘 다 후보 분류나 안전성 판정의 근거로 사용하지 않는다. 비표준·누락·잘못된 MIME은 미확인 상태를 보존하며, 알려진 MIME의 불일치와 Chrome 자체 위험은 화면에서 별개로 표시한다. [GGUF 형식](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) · [Safetensors 형식](https://huggingface.co/docs/safetensors/index) · [ONNX 형식](https://onnx.ai/onnx/intro/concepts.html) · [IANA 등록 목록](https://www.iana.org/assignments/media-types) · [PyTorch 직렬화](https://docs.pytorch.org/docs/stable/notes/serialization) · [Safetensors 응답 예시](https://huggingface.co/optimum-intel-internal-testing/tiny-random-bert/blob/main/model.safetensors) · [GGUF 응답 예시](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/blob/main/SmolLM2-135M-Instruct-Q4_K_M.gguf)
- 모델 파일 후보의 범위 안내와 직렬화·체크포인트의 범위 안내를 결과 영역에 각각 최대 한 번 표시한다. 역직렬화 주의, MIME 불일치와 Chrome 판정 등 파일별 근거는 각 결과에 남는다. 압축 파일 안의 항목은 검사 범위에 포함되지 않는다.
- 파일명의 끝 점과 공백을 뒤에서 한 번만 검사한다. 길이 제한, Windows·POSIX 경로, 대소문자, 양자화·분할 이름과 방향 제어 문자 처리는 기존과 같다. 기준판과 같은 형식·파일명·MIME·URL을 조합한 13,770건에서 전체 출력이 일치했다. [최종 종합 최적화](PRE_RELEASE_OPTIMIZATION_REPORT.md#최종-종합-최적화)
