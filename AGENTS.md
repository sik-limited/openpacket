# OpenPacket slide references

When a user pastes a slide ID from **슬라이드 ID 복사** (Copy slide ID), treat the exact value as OpenPacket’s `pageId`. A bare slide UUID is enough to look it up. It takes precedence over the active slide, selection, and slide number.

1. Call `get_editor_context` with only `pageId` in the connected workspace. It returns `projectId`, `pageId`, `pageTitle`, and `revision` even if the project is closed. If the user also specified a project, include its `projectId`.
2. Read `get_page` with both IDs for the current source. If the prompt contains only an ID, identify the slide by title and leave it unchanged. For several IDs, resolve each separately.
3. For an edit, check the editor’s save state, use the latest revision as `expectedRevision`, and preserve other changes. On conflict, read the current context and source again before reapplying the requested edit.

If the ID is missing or ambiguous, ask for the correct ID or project. Stay in the connected workspace and never substitute the currently selected slide.

With compact MCP, use `read_portfolio` for both reads. With the local app running, the equivalent CLI calls are

```sh
node scripts/openpacket.mjs call get_editor_context --json '{"pageId":"<slide-id>"}'
node scripts/openpacket.mjs call get_page --json '{"projectId":"<project-id>","pageId":"<slide-id>"}'
```
