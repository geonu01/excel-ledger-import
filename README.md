# 거래내역 엑셀 가져오기

거래내역 엑셀을 넣으면 이미 적은 거래와 잘못 적힌 줄을 걸러 내고, 확인한 줄만 가계부에 등록합니다.

<p>
<a href="https://geonu01.github.io/excel-ledger-import/"><picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/demo-narrow-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/images/demo-narrow-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-wide-dark.webp">
  <img src="docs/images/demo-wide-light.webp" width="100%" alt="데모 화면. 엑셀 8줄 가운데 이미 등록된 점심 14,800원과 금액 칸에 글자가 적힌 프린터 용지 줄을 걸러 내고, 나머지 6건을 등록하면 12월 예산이 246,860원 남는다고 보여 준다.">
</picture></a>
</p>

**[데모 열기](https://geonu01.github.io/excel-ledger-import/)** 설치나 가입 없이 '예시 파일로 해 보기'를 누르면 됩니다. 내 엑셀이나 CSV 파일도 넣어 볼 수 있고, 파일은 브라우저 안에서만 읽습니다.

여러 사람이 함께 쓸 수 있는 가계부 앱에서 이 기능만 떼어 공개한 개인 프로젝트입니다. 개발에는 AI 코딩 도구를 활용했습니다.

## 옮겨 적던 일이 이렇게 달라집니다

| 손으로 할 때 | 이 화면에서 |
|---|---|
| 엑셀과 가계부를 번갈아 보며 이미 적은 줄을 찾습니다. | 날짜, 금액, 내용, 계좌가 같은 거래를 찾아 체크를 빼 둡니다. |
| 금액 칸에 글자가 섞인 줄을 나중에야 발견합니다. | 몇 행의 어느 칸이 왜 잘못됐는지 먼저 알려 줍니다. |
| 어디까지 옮겼는지 잊으면 처음부터 다시 봅니다. | 파일을 통째로 다시 넣으면 이미 등록한 줄은 빠져 있습니다. |
| 합계를 다시 더해 남은 예산을 계산합니다. | 등록하면 남은 예산이 바로 바뀝니다. |

같은 날 같은 가게에서 두 번 결제하는 일도 있습니다. 그래서 중복으로 보이는 줄을 지우지 않고, 이유를 보여 준 뒤 사람이 고르게 했습니다. 직접 체크한 줄은 빠짐없이 등록됩니다.

## 읽는 방식과 한계

금액이 쓴 돈인지 받은 돈인지 알 수 없으면 짐작하지 않고 먼저 묻습니다. 지출과 수입이 섞인 것으로 보이는 열이 있으면 그 열로 나눌지도 묻습니다. 미리보기에서 바꾼 체크는 열을 다시 맞추고 와도 그대로입니다.

아래는 묻지 않고 지나치니 미리보기에서 확인해 주세요.

- **외화**: 금액은 원화로만 읽습니다. 제목에 US$나 외화라고 적힌 열은 스스로 고르지 않습니다. 통화를 '화폐'나 '통화' 열에 따로 적었거나 엑셀 서식으로만 $를 붙인 줄은 숫자를 그대로 원으로 읽으니 체크를 풀어 주세요.
- **천원 단위**: '금액(천원)'도 적힌 숫자를 그대로 원으로 읽습니다. 원 단위로 고쳐서 넣어 주세요.
- **취소**: '취소여부', '취소일자', '취소금액'처럼 따로 둔 열이나 '환불받음'처럼 메모에 풀어 쓴 말로만 표시한 취소는 지출로 들어갑니다. 체크를 풀어 주세요.
- **구분**: 1과 2, 보냄과 받음, +와 -로 적은 열은 구분으로 알아보지 못합니다. '구분 + 금액'을 고르고 그 열을 선택하면 뜻을 정할 수 있습니다.
- **이체**: 모두 보낸 것으로 등록합니다. 받은 이체는 체크를 풀어 주세요.
- **결제금액**: 이용금액과 함께 있으면 결제금액을 읽습니다. 할부는 이번에 낼 돈만 들어가니, 전체 금액을 적으려면 출금 열을 이용금액으로 바꿔 주세요.
- **소계와 나란한 표**: 날짜가 적힌 소계 줄은 거래로 읽으니 체크를 풀어 주세요. 표 두 개를 옆으로 붙인 파일은 나눠서 넣어 주세요.

잘못 읽는 파일이 있으면 [이슈](https://github.com/geonu01/excel-ledger-import/issues)로 알려 주세요. 이슈는 누구나 볼 수 있으니, 실제 거래내역 대신 같은 모양으로 지어낸 파일을 올려 주세요.

## 가계부 앱 화면

여러 사람이 함께 쓸 수 있는 가계부 앱입니다. PC와 휴대폰에서 같은 거래와 예산을 봅니다. 실제로 작동하는 화면에 가짜 자료를 넣어 찍었습니다.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/app-narrow-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/images/app-narrow-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/app-wide-dark.webp">
  <img src="docs/images/app-wide-light.webp" width="100%" alt="가계부 앱의 PC 거래 목록과 휴대폰 예산 화면. 12월에 1,678,440원을 썼고 예산이 321,560원 남았다.">
</picture>

---

## 만든 방법

### 구조

앱은 React, TypeScript, Hono, PostgreSQL, Cloudflare Workers로 만들었고, 이 저장소에는 엑셀 가져오기 모듈과 데모만 있습니다.

파일 하나가 들어오면 다음 순서로 처리합니다.

1. 웹 워커에서 파일을 검사하고 표로 읽습니다.
2. 제목을 보고 열을 맞춥니다. 확실하지 않은 것은 사용자에게 묻습니다.
3. 줄마다 날짜와 금액을 검사해 거래로 바꾸고, 안 되는 줄에는 이유를 붙입니다.
4. 기존 거래와 비교해 중복으로 보이는 줄의 체크를 빼 둡니다.
5. 체크된 줄을 모두 등록하고 예산을 다시 계산합니다.

`src/import/`에는 React가 없습니다. 아래 함수는 모두 `src/import/index.ts`에서 가져옵니다.

| 파일 | 하는 일 |
|---|---|
| `zipSecurity.ts` | 엑셀 파일을 풀면서 크기, 항목 수, 매크로, 외부 링크, 암호 검사 |
| `fileParser.ts`, `importWorker.ts` | 엑셀과 CSV를 표로 읽기. 항상 웹 워커에서 실행 |
| `columns.ts` | 제목을 보고 열을 추측하고, 물어봐야 할 것 찾기 |
| `dateAmount.ts`, `rowMapper.ts` | 줄마다 날짜와 금액을 검사하고 오류 이유 만들기 |
| `duplicates.ts`, `fingerprint.ts` | 기존 거래와 비교해 중복 판단 |
| `register.ts`, `budget.ts` | 체크된 줄 등록, 남은 예산 계산 |

```ts
const parsed = await runImportWorkerJob(bytes, { fileName: '내역.xlsx' })
if (!parsed.ok) throw new Error(parsed.error.message)

const { sheet } = parsed.data
const guessed = guessColumns(sheet, 1)
const words = distinctValues(sheet, 1, guessed.columns.direction) // 구분 열에 적힌 말
const mapping = { headerRow: 1, ...guessed, directionValues: guessDirectionValues(words), accountNames: {} }
const rows = mapSheetRows(sheet, mapping, { defaultAccountId: 'cash' })
const reviewed = await reviewRows(rows, ledger) // ready | excluded | invalid
const { ledger: next, saved } = registerRows(ledger, reviewed)
```

데모는 `mapping`을 만든 뒤 `src/demo/mapping.ts`의 `openQuestions`로 사람에게 물을 것을 찾고, 답을 모두 받은 다음 줄을 읽습니다.

### 핵심 결정과 고르지 않은 대안

| 결정 | 이유 | 고르지 않은 대안 |
|---|---|---|
| 파일을 웹 워커에서 읽는다 | 거래내역 파일이 브라우저 밖으로 나가지 않는다. 10초를 넘기면 워커를 통째로 끊을 수 있다. | 서버에 올려서 읽기 |
| 중복은 막지 않고 체크만 빼 둔다 | 날짜, 금액, 내용이 같아도 실제로 두 번 결제한 경우가 있다. | 세 값이 같으면 거절 |
| 체크된 줄은 예외 없이 등록한다 | 단추에 적힌 건수와 등록된 건수가 어긋나지 않는다. 다시 넣은 파일은 앞 단계에서 이미 빠져 있다. | 등록할 때 한 번 더 거르기 |
| 확실하지 않으면 묻는다 | 금액의 부호를 잘못 짚으면 지출이 모두 수입으로 들어간다. '대출금'처럼 뜻이 갈리는 구분, 연도가 없는 날짜, 이체 계좌도 같다. 답이 모든 줄에 적용되는 물음에는 그렇다고 적는다. | 가장 흔한 형식으로 추측 |
| 줄의 내용으로 같은 거래를 찾는다 | 파일 이름이나 줄 순서가 바뀌어도 찾는다. | 파일 이름과 행 번호로 찾기 |
| 금액은 정수 원, 날짜는 문자열로만 다룬다 | 소수 오차와 시간대 때문에 하루가 밀리는 일을 없앤다. | `parseFloat`, `Date` |
| 압축을 풀면서 크기를 센다 | 작은 파일이 풀리면서 메모리를 채우는 공격을 도중에 멈춘다. | 엑셀 라이브러리에 바로 넘기기 |
| 데모의 워커를 blob 주소로 띄운다 | 따로 내려받은 워커 파일에는 화면의 보안 정책(CSP)이 적용되지 않는다. blob 워커는 정책을 물려받아 외부 연결이 함께 막힌다. | 별도 워커 파일 |

### 앱의 가져오기와 다른 점

- 중복 판단과 등록, 예산 계산을 서버 없이 브라우저에서 합니다.
- 읽을 수 있는 날짜와 금액의 범위, 확실하지 않을 때 묻는 질문, 체크한 줄을 등록하는 규칙은 이 저장소에서 따로 다듬었습니다.
- 가맹점 이름으로 분류를 자동 지정하는 기능은 뺐습니다. 데모에서는 모두 '미분류'로 나옵니다.

### 테스트

| 명령 | 확인하는 것 |
|---|---|
| `npm test` | 날짜와 금액 규칙, 제목과 구분 값을 섞은 파일에서 수입과 지출이 바뀌지 않는지, 어떤 순서로 답하고 미리보기를 오가도 묻지 않은 것과 직접 바꾼 체크가 그대로인지, 위장·암호·압축 폭탄 파일 거절, 중복 판단, 등록 건수, 예산 |
| `npm run test:e2e` | PC와 휴대폰 크기에서 데모 전체 흐름, 키보드 조작, 접근성(axe), 외부 전송 차단 |

`src/import/server-parity.json`은 앱의 서버에 가짜 거래를 넣고 받은 실제 응답입니다. 어떤 줄을 중복으로 보고 빼 두는지, 체크를 바꾸지 않았을 때 어떤 줄이 등록되는지가 이 응답과 같은지 `npm test`가 확인합니다. 사람이 직접 체크한 중복 줄을 모두 등록하는 규칙은 비교 대상이 아니며 `register.test.ts`가 따로 확인합니다.

외부 전송 차단은 바깥 역할을 하는 서버를 따로 띄워 도착한 요청을 셉니다. fetch, sendBeacon, 이미지, 폼, 워커 다섯 가지 모두 데모에서는 도착하지 않고, 정책이 없는 화면에서는 도착하는 것까지 비교합니다.

### 실행 방법

Node.js 24 이상이 필요합니다.

```sh
git clone https://github.com/geonu01/excel-ledger-import.git
cd excel-ledger-import
npm ci
npm test
npm run build
npm run preview
```

마지막 명령이 알려 주는 주소(기본 `http://127.0.0.1:4173/`)를 엽니다. 브라우저 테스트는 `npx playwright install chromium`을 한 번 실행한 뒤 `npm run test:e2e`로 돌립니다.

### 공개하지 않은 범위

로그인, 서버, 데이터베이스, 통계·자산·구독 화면, 배포 설정은 공개하지 않았습니다. 이 저장소의 거래, 이름, 금액은 모두 가짜입니다.

### 라이선스

코드는 [MIT](LICENSE)입니다. 라이브러리, 글꼴, 아이콘의 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있습니다.

## In English

Import a transaction spreadsheet and catch duplicates and malformed rows before anything is saved. This is the import feature of a personal project, a ledger web app that several people can share, published as a standalone TypeScript module with a [browser demo](https://geonu01.github.io/excel-ledger-import/). Files are parsed in a Web Worker and never leave the browser. When a file is ambiguous, the demo asks instead of guessing. Built with the help of AI coding tools.
