# 편집기와 네 호출 경로의 기능 점검

2026년 12월 10일 · [명령 실행 구조](mcp-gateway.md) · [메모리](memory.md) · [사용 방법](../README.md)

[공통 등록부](../src/lib/tools.ts)에 편집 51개, 메모리 7개, 파일·검수 등 연계 기능 35개, 실시간 조회와 작업 관리 4개가 있다. 프로젝트 제한이 없을 때 일반 권한은 79개, 관리 권한은 97개, 공개 권한은 5개다. 전체 중 조회는 41개, 상태나 파일을 바꿀 수 있는 명령은 56개다. 편집 41개에 미리보기와 요청 ID를 지원하며 제출본 저장도 요청 ID를 받는다.

## 경로별 지원

| 작업 | HTTP API | CLI | 로컬 MCP | WebMCP |
| --- | --- | --- | --- | --- |
| 워크스페이스 선택 | 헤더·쿼리 또는 갤러리 선택 조회 | 갤러리 자동 전환 또는 `--workspace` 고정 | 갤러리 자동 전환 또는 `OPENPACKET_WORKSPACE` 고정 | 현재 탭 |
| 포트폴리오·이력서 생성과 편집, 그룹·순서·이력 | `/api/execute` | `call` | 명령 도구 | 명령 도구 |
| 대지 규격과 전체·개별 변경, 내보내기 배율 | 공통 | 공통 | 공통 | 공통 |
| 원문·증빙 검색, 추천·검수, 일괄 변경 영향 검토 | 공통 | 공통 | 공통 | 공통 |
| 현행·과거 원본과 발표용 페이지, 썸네일 | 공통 | 공통 | 공통 | 공통 |
| 이미지·폰트·영상 저장, 목록, 파일 조회 | `upload_asset`, `list_assets`, `get_asset` | 동일 | 동일 | 동일 |
| 업로드·다운로드 | 바이트 또는 청크 | `--in`, `--out` 또는 청크 | 청크 | 청크 |
| 배치 계산·적용, 작업 시작·진행·취소 | 공통 | 공통 | 공통 | 공통 |
| 현재 선택과 저장 상태 | 프로젝트 또는 탭 지정 | 동일 | 동일 | 현재 탭 자동 지정 |
| 프로젝트·스킬 구독 | SSE | `watch` | 리소스 구독 | 편집기 SSE와 현재 탭 조회 |

## 우선순위별 구현과 검증

| 우선순위 | 구현 | 확인 방법 |
| --- | --- | --- |
| P1 워크스페이스 | 프로젝트·메모리·에셋과 실행 중인 작업을 분리한다. | [동시 탭과 저장소 격리](../tests/workspace-isolation.test.mjs), [CLI·MCP](../tests/workspace-clients.test.mjs) |
| P1 대지 | `set_page_size`는 프로젝트 기본 크기와 개별 크기를 관리한다. `export_portfolio`는 각 장의 크기에 요청한 배율을 적용한다. | [실시간 편집](../tests/resume-integration.test.mjs), [혼합 용지와 해상도](../tests/export-page-size.test.mjs), [복원과 복사](../tests/copy-api.test.mjs) |
| P1 자산 | 편집기 드롭과 네 경로가 같은 자산 저장소를 쓴다. 소스 조회에는 참조만 보내고 미리보기와 출력에서 원본을 읽는다. | [드롭·폰트 적용·미리보기 픽셀 비교·복원](../tests/asset-integration.test.mjs), [저장 실패 정리](../tests/asset-files.test.mjs) |
| P1 파일 | `begin_file_upload` → `append_file_chunk` → `finish_file_upload`. 진행 확인은 `get_file_upload`, 내려받기는 `read_file_chunk`, 취소와 정리는 `release_file`로 처리한다. 청크는 최대 256 KiB다. | [이어받기·오프셋·SHA-256](../tests/chunked-transfer.test.mjs)과 [두 MCP의 왕복 전송](../tests/gateway-memory.test.mjs) |
| P1 배치 | `plan_board_layout`과 UI가 ELK 배치 및 선택 정렬·분배 계산을 공유한다. 계산 결과의 `revision`을 `move_pages.expectedRevision`에 넣어 적용한다. | [잠금·스택·장애물](../tests/board-selection-plan.test.mjs), [좌표 일치·오래된 요청 거절](../tests/board-plan-command.test.mjs) |
| P1 편집 상태 | `get_editor_context`에 `sinceRevision`을 주면 변경 필드와 장 ID를 얻는다. 입력 중 자동 편집은 `editor_busy`로 거절한다. | [브라우저 입력과 stdio 수정 충돌, 저장 후 원문 재조회](../tests/app.test.mjs) |
| P2 메모리·검수 | `caseId`, `pageIds`로 범위를 제한한다. 검색과 검수에 같은 [지표 검증](../src/lib/server/domains/knowledge/metric-evidence.ts)을 쓴다. | [동명 사례·근거·측정 문맥](../tests/semantic-index.test.mjs), [프로젝트 검수](../tests/claims-project-api.test.mjs) |
| P2 추천·변경안 | `review_recommendation`은 직접 입력한 요건과 현재·제안 순서의 충족도를 비교한다. `preview_change_proposal`은 선택한 변경안의 발표본별 영향과 사용하지 않는 장을 확인한다. | [요건 비교와 복합 변경안](../tests/review-coverage.test.mjs) |
| P2 시점 조회 | `get_project`, `get_page`, 메모리와 증빙 조회는 `atRevision`을 받는다. `get_presentation_page`와 `get_thumbnail`은 지정한 `revision`을 사용한다. 썸네일에 `pageId`를 더하면 발표용으로 렌더링한다. | [과거 조회와 공개 철회](../tests/review-coverage.test.mjs), [원본 썸네일](../tests/resume-integration.test.mjs) |
| P2 작업·계약 | `start_job`, `get_job`, `cancel_job`으로 렌더링과 모델 작업을 제어한다. [패치 연산](../src/lib/commands/page-operations.ts)과 [명령별 결과](../src/lib/commands/results.ts)를 검사한다. | [작업 진행·취소·권한·중복 실행](../tests/gateway-memory.test.mjs) |
| P3 변경 구독 | [구독 어댑터](../scripts/subscriptions.mjs)가 SSE를 CLI 이벤트와 MCP 리소스 변경 알림으로 전달한다. | [MCP 구독](../tests/app.test.mjs), [CLI 실시간 출력](../tests/gateway-memory.test.mjs) |

## 중복 출력과 입력 정리

- 이력서에는 별도 프로필, 연락처 폼, 사용자별 메모리 테이블이 없다. 기본 양식은 영문 한 장으로 시작하며 페이지 안에서 작성한다. 안내 문구가 원문 검색과 최종 출력에 섞이지 않게 분리한다. [이력서 브라우저 테스트](../tests/resume-integration.test.mjs)
- 편집 상태에는 전체 페이지 목록, 순서, 미저장 본문을 넣지 않는다. 프로젝트 구조는 `get_project`, 원문은 `get_page`에서 필요할 때 읽는다. 이전 시점의 응답에만 더 최신인 `currentRevision`을 덧붙인다.
- 명령 검색에는 이름·설명·변경 여부만 노출한다. 개별 설명에서 스키마와 실행 옵션을 확인한다. 청크 응답에 이미 전송한 파일 ID와 시작 위치를 반복하지 않는다.
- 검색 인용은 부모 장의 ID와 버전을 사용한다. 미충족 조건은 `coverage[].citationIds`가 빈 항목에서 찾는다. 추천은 근거별 원문 한 개와 요건별 참조 ID를 돌려준다. 수치 비교는 `leftId`와 `rightId`로 근거를 연결한다. 가용 여부와 검사 시각은 서버가 계산한다.

## 워크스페이스 전수 점검

[통합 테스트](../tests/workspace-matrix.test.mjs)는 실제 로컬 서버에 관리 권한으로 연결해 **97개 명령 × 4개 경로 × 2가지 호출 방식 = 776개 조합**을 실행한다. 직접 호출은 명령 이름을 사용하고 축약 호출은 `read_portfolio` 또는 `change_portfolio`로 같은 작업을 실행한다. CLI에서는 두 방식 모두 `call`을 쓴다. 각 조합에서 [공통 시나리오](../tests/workspace-scenario.mjs)가 받은 결과를 명령의 응답 스키마로 검사한다. 등록부에 새 명령이 생겼는데 시나리오에서 빠지면 실패한다.

| 점검 대상 | 확인한 동작 |
| --- | --- |
| [HTTP 권한과 구독](../tests/workspace-http.test.mjs) | 세 권한에서 전체 명령의 공개 여부와 설명을 확인한다. 권한이 없는 명령은 직접 호출과 축약 호출 모두 거부한다. 인코딩된 경로도 같은 권한 검사를 거치며 잘못된 대상에는 스트림을 열지 않는다. |
| [갤러리 전환](../tests/workspace-follow.test.mjs) | 실행 중인 CLI 감시와 MCP 리소스가 선택을 따라간다. 명시적으로 고정한 연결은 유지된다. 이전 공간으로 돌아와도 과거 선택 값을 가진 요청은 차단한다. |
| [로컬 MCP와 CLI](../tests/workspace-clients.test.mjs) | URL에 지정된 공간을 유지한다. 충돌하는 설정과 중복 인수를 거부한다. 다른 공간의 리소스를 구독하거나 성공 응답의 공간을 확인할 수 없으면 중단한다. |
| [WebMCP](../tests/workspace-webmcp.test.mjs) | 기본 공간으로 복귀할 때 이전 쿼리를 제거하고 공간 변경 시 문서를 새로 연다. 새 창에 복제된 탭 인증을 사용하지 않는다. 축약 호출에서도 편집 상태를 현재 탭으로 한정한다. |
| [파일과 메모리](../tests/workspace-domain-boundaries.test.mjs) | 경로 표기 차이와 하드링크로 외부 공간의 증빙·가져오기 파일·스킬을 읽는 것을 차단한다. 복사와 내보내기의 서명을 공간에 묶고, 같은 식별자를 가진 두 DB에서 벡터가 분리되는지 확인한다. |

다시 실행하려면 프로젝트 루트에서 다음 두 명령을 순서대로 실행한다.

```sh
npm run build
node --test --test-concurrency=2 tests/workspace-*.test.mjs tests/gateway-memory.test.mjs
```

## 검증 경계

검증에는 실제 HTTP API, CLI 프로세스, stdio MCP 클라이언트와 Chrome을 사용했다. Chrome 158에서 WebMCP 테스트 기능을 켜고 브라우저의 `getTools`와 `executeTool`로 직접·축약 호출 194개 조합을 확인했다. 테스트 API가 없는 Chromium에서는 도구 등록 인터페이스만 대체하며, 실행 로그에 어떤 방식을 사용했는지 표시한다. 모든 경로에서 같은 요청 ID와 스킬 이름을 재사용하되 서로 다른 워크스페이스에서 작업한다. 로컬 LLM을 끄고 요약이 불가능할 때의 응답까지 확인한다. 모델의 요약 품질과 외부 호스트별 동작은 따로 평가해야 한다. 외부 에이전트의 개인 메모리 접근과 리소스 알림을 대화에 포함하는 방식은 호스트가 결정한다. 구독을 지원하지 않는 호스트는 편집 전에 최신 상태를 조회해야 한다.

청크 명령은 브라우저·호스트의 로컬 파일 접근 권한을 부여하지 않는다. HTML 묶음 가져오기는 서버가 접근 가능한 루트와 상대 경로를 받는다. 화면 확대율, 패널과 필터는 탭에만 유지한다. 실행 중 작업과 임시 파일은 서버가 종료되면 사라진다.
