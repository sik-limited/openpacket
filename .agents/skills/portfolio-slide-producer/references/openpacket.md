# OpenPacket으로 반영할 때

OpenPacket 로컬 앱이 켜져 있을 때 저장소 루트에서 CLI를 씁니다. 명령 목록은 `node scripts/openpacket.mjs list`, 입력 형식은 `node scripts/openpacket.mjs describe <명령>`으로 확인합니다.

```sh
node scripts/openpacket.mjs call <명령> --json '<JSON>'
node scripts/openpacket.mjs call <명령> --json - < args.json      # 긴 HTML은 표준 입력으로
node scripts/openpacket.mjs call <명령> --dry-run --json ...       # 바꾸지 않고 결과만
node scripts/openpacket.mjs call get_project --json '{"projectId":"…","_options":{"fields":["revision"]}}'
```

## 읽기

| 목적 | 명령 |
|---|---|
| 편집기 상태(열린 탭, 저장 안 된 장, 저장 중) | `get_editor_context` |
| 복사한 슬라이드 ID로 프로젝트 찾기 | `get_editor_context` + `{"pageId":…}`만 |
| 프로젝트 구조(장, 그룹, 제출 구성, 좌표) | `get_project` |
| 장 원본(HTML, CSS, 노트, 버전) | `get_page` |
| 변경 기록(다른 사람·사용자의 편집 확인) | `history` |
| 프로젝트 에셋 목록 | `list_assets` |

에셋 파일은 워크스페이스 폴더 `.data/workspaces/<워크스페이스>/assets/<해시 앞 두 글자>/<해시>`에 있습니다. 로컬 렌더 때 `slide_qa.mjs --assets`로 이 폴더를 넘기면 됩니다.

## 쓰기

| 목적 | 명령 | 주의 |
|---|---|---|
| 그룹 만들기 | `save_sequence` (`name`, `job`, `order`, `apply`) | `order`는 최소 한 장. `apply: true`면 그 그룹이 활성화된다 |
| 활성 그룹 바꾸기 | `load_sequence` | 사용자 화면이 바뀐다. 마지막에 한 번만 |
| 장 추가 | `add_page` (`title`, `html`, `css`, `notes`, `index`) | **활성 그룹**에 들어간다. 다른 그룹이 활성이면 그 그룹에 섞인다 |
| 그룹 순서 정하기 | `set_order` | 활성 그룹 대상. 빠진 장은 라이브러리에 남는다 |
| 그룹에서 장 빼기 | `detach_page` (`groupId`) | 장은 지워지지 않는다 |
| 그룹 잇기(보드 흐름선) | `set_sequence_links` | 제출 순서는 바꾸지 않는다 |
| 그룹 지우기 | `remove_sequence` | 장은 남는다. 이 그룹을 쓰던 제출 구성은 자동으로 바뀌므로 **먼저** 제출 구성을 새 그룹으로 바꾼다 |
| 제출 구성 | `set_compositions` | 목록 전체를 덮어쓴다. 기존 항목은 `id`를 그대로 넣어 보존 |
| 보드 위치 | `move_pages` | 기존 그룹들의 x/y 간격을 읽어 같은 간격으로 |
| 장 고치기 | `patch_page` (`expectedVersion`, `operations`, `title`, `notes`) | 아래 참고 |
| 에셋 올리기 | `begin_file_upload`(size, sha256) → `append_file_chunk`(offset, base64) → `finish_file_upload` → `upload_asset`(fileId, name) | 결과의 `hash`로 `asset://<hash>` |

모든 쓰기에는 `expectedRevision`(현재 프로젝트 리비전)을 넣습니다. 충돌이 나면 다시 읽고, 사용자의 변경 위에 내 변경을 다시 적용합니다. 리비전 숫자만 바꿔 같은 요청을 다시 보내지 않습니다.

## 새 그룹에 장을 넣는 순서

`add_page`가 활성 그룹에 장을 넣기 때문에 이 순서를 씁니다.

1. `save_sequence`로 새 그룹을 만들고 `apply: true`로 활성화한다. `order`에는 자리 표시로 기존 장 하나를 넣는다(다른 그룹에 있는 장이어도 된다).
2. `add_page`로 장을 순서대로 넣는다. 응답의 `pages`에서 새로 생긴 id를 모은다.
3. `set_order`로 새 장들만 남긴다(자리 표시 장은 원래 그룹에 그대로 있다). 실패하면 `detach_page`로 자리 표시 장만 뺀다.
4. 다른 모든 그룹의 `order`가 전과 같은지 비교한다.

## 그룹 합치기

1. 합칠 그룹들의 순서를 이어 붙인 전체 순서로 `save_sequence`(`apply: true`).
2. `set_compositions`에서 옛 그룹을 가리키던 제출 구성을 새 그룹 하나로 바꾼다.
3. 옛 그룹을 하나씩 `remove_sequence`. 장 수가 그대로인지 확인한다.
4. `move_pages`로 새 그룹을 한 줄로 배치한다.

## patch_page

- HTML 요소는 `replace`, `set_html`, `set_text`, `insert`, `remove`, `move`, `set_attrs`, `set_style` 등으로 수정한다.
- `edit`, `append`, `set`은 `part`로 `html`, `css`, `js`를 지정한다. CSS를 추가하려면 `operations`에 `{"op":"append","part":"css","text":".slide{padding:24px}"}`를 넣는다. `set`은 해당 부분 전체를 교체한다.
- 장 전체를 바꿀 때는 루트 요소를 `replace`한다. 선택자는 정확히 한 요소여야 한다. 슬라이드 안에 `<section>`이 또 있으면 `section.slide`처럼 클래스로 좁힌다. 루트 클래스가 장마다 다를 수 있으니(`section.case` 등) 장마다 읽어서 정한다.
- 바꾼 뒤 `get_page`로 다시 읽어 HTML이 보낸 것과 같은지 확인한다.
- `title`만 바꾸는 것도 `patch_page`로 된다.

## 함정

- **썸네일 임시 저장소가 가득 참**: `get_thumbnail`/`get_asset`은 임시 파일을 만든다. 받은 뒤 `release_file`로 지운다. 이미 가득 찼으면 시간이 지나야 비워지므로, 그동안은 `slide_qa.mjs`로 로컬 렌더한다.
- **사용자의 동시 편집**: 작업 중 `history`에 내가 하지 않은 편집이 보이면, 반영 직전 장마다 원본을 다시 읽고 스냅샷과 비교한다. 다르면 사용자의 변경 위에 내 변경만 다시 적용한다.
- **복사한 장의 쪽 번호**: 레일의 `current/total` 숫자, 헤더의 `NN / NN`, 접근성 라벨(`전체 N쪽 중 M쪽`)이 모두 있다. 셋 다 고친다. 그림(SVG) 안의 숫자는 건드리지 않는다.
- **워크스페이스 검사 스크립트**가 있으면(`.data/workspaces/<ws>/skills/*/scripts/check.mjs`) 반영 후 그 스크립트도 돌린다. 루트 요소가 `.slide`가 아닌 장에서 멈출 수 있으니, 멈추면 그 뒤 장은 `slide_qa.mjs --root`로 대신 검사하고 보고한다.
- **활성 그룹**은 사용자 화면에 보이는 그룹이다. 여러 번 바꾸면 사용자 작업을 방해한다.
