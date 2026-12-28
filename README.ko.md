<img src="./static/openpacket-wordmark-compact.svg" alt="OpenPacket" width="320">

# OpenPacket

[English](./README.md) · **한국어** · [日本語](./README.ja.md) · [Français](./README.fr.md) · [Español](./README.es.md) · [Deutsch](./README.de.md)

OpenPacket은 내 컴퓨터에서 포트폴리오와 이력서를 만드는 도구예요. 한 프로젝트에 슬라이드를 모아 두고 제출처마다 보여 줄 장과 순서를 바꿀 수 있어요.

---

## 설치하기

### 직접 설치하기

**Node.js 24 이상**이 필요해요. 저장소를 복제한 뒤 터미널에서 프로젝트 폴더를 열고 아래 명령을 실행해요. Chrome이나 Playwright Chromium이 이미 있다면 두 번째 줄은 건너뛰어도 돼요.

```sh
npm ci
npx playwright install chromium
npm run dev
```

터미널에 표시된 주소를 열면 프로젝트 목록이 나와요. 기본 주소는 [http://127.0.0.1:5412](http://127.0.0.1:5412)이에요. 앱을 종료하려면 터미널에서 Ctrl+C를 눌러요.

### AI에게 설치 맡기기

코딩 에이전트에서 이 저장소를 열고 아래 요청을 붙여 넣어요. 저장소를 아직 복제하지 않았다면 GitHub 주소도 함께 보내요.

```text
이 저장소의 README에 있는 '직접 설치하기' 순서대로 OpenPacket을 설치하고 실행해 줘.
이미 사용 중인 프로젝트 데이터와 설정은 보존해 줘.
프로젝트 목록이 열리는지 확인하고, 접속 주소와 종료·재실행 방법을 알려 줘.
```

---

## 처음 사용하기

기존 이력서나 포트폴리오를 코딩 에이전트에 첨부하고 아래 요청을 써 보세요. 지원 공고가 있다면 함께 보내요.

```text
첨부한 자료를 읽고 OpenPacket에 이력서나 포트폴리오를 만들어 줘.
이력서는 경력, 학력, 기술을 정리하고 포트폴리오는 작업별로 장을 나눠 줘.
경력과 수치는 원본에서 확인한 내용만 사용해 줘.
지원 공고가 있다면 그 직무에 관련된 작업을 앞에 둔 제출용 그룹을 만들어 줘.
OpenPacket의 MCP나 CLI로 작업하고, 끝나면 편집기에서 프로젝트를 열어 줘.
```

직접 시작하려면 프로젝트 목록에서 **새 프로젝트**를 누르고 **이력서**나 **포트폴리오**를 골라요.

---

## 주요 기능

- **AI 연동** — WebMCP, MCP, CLI, HTTP API로 프로젝트를 만들고 편집해요.
- **장기 기억 (Memory)** — AI가 워크스페이스별로 현재·과거 슬라이드와 원문 근거를 찾아 써요.
- **작성 스킬** — 작업에 맞는 `SKILL.md`를 워크스페이스에서 골라 써요. 갤러리의 **스킬**에서 개별 스킬을 만들고 워크스페이스에 공유할 수 있어요. [기본 포트폴리오 스킬 보기](./.agents/skills/portfolio-case-study/SKILL.md)
- **공고 매칭** — 공고에 맞는 슬라이드를 추천하고 근거와 빠진 요건을 보여줘요.
- **제출용 그룹** — 같은 슬라이드를 재사용해 제출처마다 구성과 순서를 바꿔요.
- **슬라이드 대지** — 여러 장을 한 화면에서 보고 자동으로 정렬해요.
- **HTML 가져오기** — 기존 HTML을 슬라이드로 가져와 편집해요.
- **내보내기** — PDF·PNG·JPG로 저장하고 제출본을 보관해요.
- **저장·복원** — 내 컴퓨터에 자동 저장하고 이전 버전을 복원해요.

### 직접 맡은 일과 공고별 근거 찾기

AI에 “디자인과 개발을 같은 사람이 맡은 사례와 근거 문장을 찾아 줘”라고 요청해 보세요. `search_memory`는 한 문장에서 두 역할을 확인하거나, 같은 사례 ID로 연결된 장을 찾아 `roleEvidence`에 원문과 버전, 위치를 담아요. 검색에서 생성한 인용 ID는 저장된 증빙 ID로 사용할 수 없어요. 일반 검색은 `experience`를 `any`로 지정해요.

```sh
node scripts/openpacket.mjs call search_memory --json '{"projectId":"<project-id>","query":"디자인과 개발","experience":"design_and_development"}'
node scripts/openpacket.mjs call match_job --json '{"projectId":"<project-id>","job":"필수 요건\n- React 또는 Vue\n- GraphQL 개발","limit":12}'
```

`match_job`은 공개 장에서 최대 12장을 기본으로 제안해요. 순서를 자동으로 저장하지 않아요. `assessment`에서 현재 구성의 `status`와 제안한 구성의 `proposedStatus`를 비교하세요. `included`는 해당 구성에 근거가 있고, `elsewhere`는 다른 공개 장에 근거가 있다는 뜻이에요. `needs_review`는 판독하지 못한 조건이나 모호한 언급이 있고, `insufficient`는 필요한 근거가 부족해요. `gaps`에는 제안본에서 충족을 확인하지 못한 문장이 모두 들어가요.

`review_recommendation`에서도 같은 방식으로 `assessment`를 확인할 수 있어요. 기존 `requirements`는 직접 연결한 증빙만 집계해요. 자동 판정은 한국어와 영어 표현에 대한 규칙을 사용하므로, 특히 여러 사람의 역할과 경력 기간은 제출 전 `conditions`의 원문을 확인하세요.

### 슬라이드 ID로 요청하기

대지나 왼쪽 목록에서 슬라이드를 우클릭하고 **슬라이드 ID 복사**를 눌러요. OpenPacket에 연결된 에이전트에게 ID만 보내면 현재 워크스페이스에서 해당 슬라이드를 찾아 제목을 알려 줘요. 수정을 원하면 ID 뒤에 요청을 덧붙여요.

```text
<복사한 ID> 이 슬라이드의 제목을 한 줄로 줄여 줘.
```

### 작성 스킬 고르기

갤러리의 **스킬**에서 새 지침을 작성하거나 `SKILL.md`를 가져올 수 있어요. 개별 스킬을 공용으로 바꾸면 같은 워크스페이스에 연결된 에이전트도 조회할 수 있어요. MCP에서는 `list_authoring_skills`로 후보를 찾고 `get_authoring_skill`에 선택한 `skillId`를 전달해요. CLI에서도 같은 명령을 쓸 수 있어요.

```sh
npm run openpacket -- call list_authoring_skills
npm run openpacket -- call get_authoring_skill --json '{"skillId":"repository:portfolio-case-study"}'
```

기존 할당 기록은 프로젝트 이력과 백업에 보존돼요. 보관한 스킬을 읽을 때는 `get_authoring_skill`에 `projectId`와 필요한 경우 `pageId`, `atRevision`을 전달해요.

---

## 버그 제보하기

GitHub 저장소의 **Issues** 탭에 문제를 알려 주세요. 문제가 생기기까지 한 일과 사용한 운영체제·브라우저 버전을 적어 주면 확인하기 쉬워요.

---

## 라이선스

[MIT 라이선스](./LICENSE)에 따라 OpenPacket을 상업적으로 사용하거나 수정·재배포할 수 있어요. 외부 코드와 의존성의 라이선스는 [제3자 고지](./THIRD_PARTY_NOTICES.md)에서 확인할 수 있어요.
