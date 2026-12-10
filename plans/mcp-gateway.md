# 포트폴리오 명령 실행 구조

편집기, WebMCP, 로컬 MCP, CLI, HTTP API에서 포트폴리오 작업은 `POST /api/execute`로 실행한다. [사용 예제](../README.md) · [설계에 참고한 사례](mcp-api-cli-research-2026-12.md) · [메모리 설계](memory.md) · [기능 누락 점검](command-coverage.md)

## 책임과 경계

| 구성 | 책임 |
| --- | --- |
| [명령 등록부](../src/lib/tools.ts) | [편집](../src/lib/commands/editor.ts), [메모리](../src/lib/commands/memory.ts), [연계 기능](../src/lib/commands/features.ts), [편집 상태와 작업](../src/lib/commands/runtime.ts)의 입력 정의를 모은다. 검색, 설명, 권한별 노출, 실행 옵션을 결정한다. |
| [서버 실행기](../src/lib/server/commands/gateway.ts) | 직접 호출과 간결 모드의 실제 명령을 확인한다. 권한, 프로젝트 범위와 입력을 검사하고 도메인 결과를 검증한 뒤 응답 필드를 고른다. |
| [편집 실행](../src/lib/server/commands/editor.ts) | [조회](../src/lib/server/commands/editor-queries.ts)와 [상태 변경](../src/lib/server/commands/editor-edits.ts)을 분기한다. 변경 시 하나의 DB 트랜잭션으로 체크포인트와 재시도 결과를 저장한다. 커밋 후 열린 화면에 알린다. |
| [메모리 실행](../src/lib/server/domains/memory/commands.ts) | 현재 허용한 자료로 관계를 만들고 질의별 인용과 검증 결과를 수집한다. |
| [연계 기능 실행](../src/lib/server/commands/features.ts) | 내보내기, 검수, 자산, 백업, 제출본, 스킬 등 도메인 함수에 위임한다. |
| [브라우저](../src/lib/client.ts) · [stdio](../scripts/mcp.mjs) · [CLI](../scripts/openpacket.mjs) | 입력을 각 환경에서 받고 같은 서버 명령을 호출한다. CLI와 stdio는 [로컬 연결](../scripts/local-client.mjs)을 공유한다. WebMCP는 [공통 레이아웃](../src/routes/+layout.svelte)에 등록한다. |

API, DB, 편집기, 백업은 `Project`의 `slideGroups`, `activeGroupId`, `stacks`를 사용한다. 첫 배포 전 새 DB와 새 백업 형식을 기준으로 한다. 이전 개발용 DB가 있다면 `OPENPACKET_DATA`에 새 디렉터리를 지정한다. `revision`은 동시 편집 충돌과 시점 복원을, 슬라이드의 `version`은 정확한 원본과 인용 검증을 위해 쓴다.

## 워크스페이스 경계

[서버 훅](../src/hooks.server.ts)이 라우팅된 경로와 요청 대상부터 확인한다. `X-OpenPacket-Workspace` 헤더와 `workspace` 쿼리를 동시에 보내면 두 값이 일치해야 한다. 생략한 경우에만 `default`를 쓴다. [요청 컨텍스트](../src/lib/server/workspace.ts)는 비동기 작업과 저장소를 요청한 공간에 고정한다. 성공 응답은 워크스페이스 ID를 헤더로 반환하고, 브라우저와 로컬 클라이언트가 이 값을 검증한다. 명령 인수로 다른 공간을 지정할 수 없다.

[갤러리 선택 API](../src/routes/api/workspace/+server.ts)는 관리 권한으로 `POST /api/workspace`에 `{id}`를 보내면 선택을 저장한다. 선택을 바꿀 때마다 새 식별자 `selection`을 만들어 A에서 B로 갔다가 A로 돌아와도 이전 요청을 구분한다. `GET /api/workspace`는 선택 정보를, `GET /api/workspace?watch=1`은 초기 상태와 변경 이벤트를 보낸다. 공개 요청에는 현재 선택을 노출하지 않는다. 브라우저는 명시적으로 선택한 탭만 이동하며 각 탭의 WebMCP는 문서에 고정된다.

[로컬 클라이언트](../scripts/local-client.mjs)는 대상이 명시되지 않으면 매 작업 시작 시 갤러리 선택을 읽는다. 파일 업로드와 실행, 내려받기 모두 같은 공간과 선택 식별자를 쓴다. 서버에서 작업이 시작된 뒤 공간을 전환해도 작업은 원래 공간에 남는다. 다음 요청의 `X-OpenPacket-Selection`이 현재 선택과 다르면 409 응답으로 거부한다. 명시한 CLI 인수와 환경 변수, 서버 URL의 공간은 고정된다.

[구독 처리](../scripts/subscriptions.mjs)는 갤러리 전환 시 이전 프로젝트·스킬 구독을 닫고 MCP 호스트에 리소스 목록 변경을 알린다. `openpacket://workspace`의 업데이트 알림으로 전환을 감지할 수 있다. 기존 대화로 다른 공간에 접근하면 `conversation_workspace_mismatch`를 받는다. 새 공간은 별도 대화에서 열고, 호스트가 대화별 ID를 제공하지 않으면 MCP 연결도 새로 연다. [자동 전환 회귀 테스트](../tests/workspace-follow.test.mjs) · [전체 명령 검증](command-coverage.md#워크스페이스-전수-점검)

## 탐색과 실행

- `GET /api/commands?q=근거&offset=0&limit=20`은 권한별 목록과 다음 위치를 반환한다. `GET /api/commands/patch_page`는 입력, 결과 스키마와 `capabilities`를 반환한다. [결과 계약](../src/lib/commands/results.ts)은 등록한 모든 명령의 주요 결과를 검사한다. 일부 중첩 객체는 세부 키를 제한하지 않는다.
- `GET /api/commands?mode=direct`는 개별 도구를 내려준다. `mode=compact`는 `find_commands`, `describe_command`, `read_portfolio`, `change_portfolio`를 제공한다. 공개 권한은 앞의 세 개를 사용한다. 읽기 도구로 편집을 요청하면 거절한다.
- HTTP는 `{name,args,requestId?,dryRun?,fields?}`를 보내고 `{ok:true,data}` 또는 `{ok:false,error:{code,message,details?}}`를 받는다. 직접 호출하는 MCP는 명령 인수의 `_options`에 실행 옵션을 담는다. CLI는 `--request-id`, `--dry-run`, `--fields`를 쓴다.
- 편집 명령 41개는 실제 변경을 계산하고 롤백하는 미리보기를 지원한다. 변경할 필드와 장, 삭제할 장을 반환한다. 미리보기에는 체크포인트, 재시도 결과, 변경 알림이 남지 않는다.
- 편집 명령과 `save_submission`은 [재시도 기록](../src/lib/server/commands/receipts.ts)을 쓴다. 권한 프로필, 프로젝트, 요청 ID마다 명령과 인수의 해시를 비교한다. 같은 요청은 원래 결과를 반환하고 다른 내용은 409로 거절한다. 프로젝트 생성은 빈 프로젝트 키를 쓴다. 제출본 저장에는 내보낸 프로젝트의 `projectId`와 `fileId`를 함께 보낸다.

## 접근 범위와 파일

[접근 설정](../src/lib/server/commands/access.ts)은 한 사람이 로컬에서 사용하는 앱을 전제로 한다. [요청 검사](../src/hooks.server.ts)에서 루프백 호스트와 요청 출처를 확인한다. 명령 수는 프로젝트 제한이 없을 때 기준이다.

| 권한 | 명령 수 | 범위 |
| --- | ---: | --- |
| 공개 | 5 | 공개 근거, 메모리 검색, 장별 맥락, 역량 색인, 공개 요약 조회 |
| 일반 | 79 | 프로젝트 편집과 검색, 검수, 공개 자료 내보내기 등 |
| 관리 | 97 | 워크스페이스 관리, 비공개 증빙, 로컬 파일 가져오기, 스킬 연결과 파일 관리, 백업과 제출본 관리 등 |

토큰이 없을 때 로컬 편집기는 서버가 발급한 쿠키로 관리 기능을 사용한다. WebMCP는 이 쿠키를 요청에 싣지 않는다. 인증 정보가 없는 자동화 클라이언트는 일반 권한으로 시작한다. 서버에 `OPENPACKET_EDITOR_TOKEN`이나 `OPENPACKET_ADMIN_TOKEN`을 설정하면 인증 전에는 공개 조회만 가능하다. `OPENPACKET_EDITOR_PROJECTS`를 지정하면 공개·일반 권한의 프로젝트를 제한하며 일반 권한의 프로젝트 생성도 닫힌다.

브라우저 연결은 CLI의 `pair`로 발급한 일회용 링크를 60초 이내에 연다. 명령용 세션은 탭 저장소에, 화면과 썸네일·이벤트용 세션은 같은 브라우저에서 공유하는 HttpOnly 쿠키에 보관한다. 두 세션은 30분간 유효하다.

[임시 파일](../src/lib/server/commands/files.ts)은 바이트와 권한을 서버 메모리에 최대 10분간 보관한다. `POST /api/files`의 본문은 `application/octet-stream`이다. 결과의 `fileId`를 명령에 전달하고 다운로드는 `GET /api/files/{id}`로 받는다. 내보내기 파일은 받을 때도 최신 공개 범위를 확인한다. 썸네일과 자산 표시, 프로젝트와 스킬의 변경 알림은 별도 GET 경로를 쓴다.

## 실시간 편집과 백그라운드 작업

- [편집 상태](../src/lib/server/commands/live.ts)는 탭 ID, 프로젝트, 장, 선택 ID, 리비전과 저장 상태를 서버 메모리에 보관한다. 15초마다 갱신하고 45초가 지나면 만료한다. 알림에 입력 중인 본문은 싣지 않는다. 최근 변경 주체는 서버 재시작 시 사라지며, `sinceRevision`의 차이는 SQLite 기록에서 계산한다.
- [서버 이벤트](../src/routes/api/events/+server.ts)를 브라우저와 [구독 어댑터](../scripts/subscriptions.mjs)가 공유한다. CLI는 `watch PROJECT_ID` 또는 `watch skills`, stdio는 `resources/subscribe`와 `resources/read`를 사용한다. WebMCP의 `get_editor_context`는 해당 탭의 상태를 조회한다.
- 자동화 요청은 사용자가 입력하거나 저장하는 중이면 409와 `editor_busy`를 받는다. 저장 완료 후 원문을 다시 읽는다. `expectedRevision`이 오래된 요청은 충돌 정보에서 바뀐 장을 확인한다. 재시도 기록이 있으면 원래 결과를 재사용한다.
- [작업 관리](../src/lib/server/commands/jobs.ts)는 `start_job`의 `task`에 명령 이름과 인수를 받는다. 내보내기, 로컬 요약, 메모리 검색, 공고 매칭을 지원한다. `get_job`과 `cancel_job`은 같은 권한에서 `projectId`와 `jobId`로 호출한다. 동시 실행은 8개, 완료 결과는 10분간 서버 메모리에 유지한다. 그 사이 프로젝트가 바뀌면 결과 대신 `stale`을 돌려준다.

## 검증

[통합 테스트](../tests/gateway-memory.test.mjs)에서 실제 빌드 서버, CLI, stdio 클라이언트, 브라우저의 WebMCP 등록 대역으로 카탈로그를 대조한다. 동일한 요청 ID를 여러 경로로 실행해 한 번만 저장되는지 확인한다. 파일 전송, 복원, 범위 제한, 충돌, 미리보기와 검색 중 변경도 검사한다.
