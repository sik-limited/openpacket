<img src="./static/openpacket-wordmark-compact.svg" alt="OpenPacket" width="320">

# OpenPacket

**English** · [한국어](./README.ko.md) · [日本語](./README.ja.md) · [Français](./README.fr.md) · [Español](./README.es.md) · [Deutsch](./README.de.md)

OpenPacket lets you build portfolios and resumes on your computer. Keep your slides in one project and choose which slides to include and in what order for each application.

---

## Install

### Install manually

You’ll need **Node.js 24 or later**. Clone the repository, open its folder in a terminal, and run the commands below. If you already have Chrome or Playwright Chromium installed, you can skip the second command.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open the address shown in the terminal to see your projects. The default is [http://127.0.0.1:5412](http://127.0.0.1:5412). To stop the app, press Ctrl+C in the terminal.

### Install with AI

Open this repository in your coding agent and paste the prompt below. If you haven’t cloned it yet, include the GitHub URL.

```text
Follow the “Install manually” steps in this repository’s README to install and run OpenPacket.
Keep my existing project data and settings.
Verify that the project list opens, then tell me the address and how to stop and restart the app.
```

---

## Get started

Attach an existing resume or portfolio to your coding agent and try this prompt. If you’re applying for a specific role, include the job posting.

```text
Read the attached materials and create a resume or portfolio in OpenPacket.
For a resume, organize my experience, education, and skills. For a portfolio, give each project its own slides.
Use only experience and figures you can verify in the source material.
If I’ve included a job posting, create a submission group with the most relevant work first.
Use OpenPacket’s MCP or CLI, then open the project in the editor when you’re done.
```

To start on your own, choose **New project** in the project list, then select **Resume** or **Portfolio**.

---

## Features

- **AI integration** — Create and edit projects through WebMCP, MCP, the CLI, or the HTTP API.
- **Long-term memory** — AI can retrieve current and past slides and source evidence within each workspace.
- **Writing skills** — Pick a `SKILL.md` guide from the workspace when starting a writing task. Use **Skills** in the gallery to create a personal guide or share it with the workspace. [Built-in portfolio skill (Korean)](./.agents/skills/portfolio-case-study/SKILL.md)
- **Job matching** — Get slide recommendations for a job posting, with supporting evidence and gaps.
- **Submission groups** — Reuse slides and change the selection and order for each application.
- **Slide canvas** — View multiple slides together and arrange them automatically.
- **HTML import** — Bring existing HTML into the editor as slides.
- **Export** — Save as PDF, PNG, or JPG and keep a copy of what you submitted.
- **Save and restore** — Save automatically on your computer and restore earlier versions.

### Find personal contributions and review job requirements

Use `search_memory` with `experience: "design_and_development"` for passages describing both roles. Each hit includes `roleEvidence` with the page version and exact text range. These temporary IDs are scoped to the result. Use `experience: "any"` for ordinary search.

`match_job` proposes up to 12 public slides by default without saving changes. Both it and `review_recommendation` return `assessment`. Compare `status` and `proposedStatus` for each requirement. A requirement can be `included`, `elsewhere`, `needs_review` or `insufficient`. Check the quotes in `conditions` before submitting. These Korean and English rules can miss nuanced attribution and duration. The existing `requirements` field in the review command counts explicit links only.

### Pick a writing skill

Open **Skills** in the gallery to write a guide or import a `SKILL.md`. Sharing a personal guide makes it available to agents connected to that workspace. Use `list_authoring_skills` to find guides and pass the chosen `skillId` to `get_authoring_skill` over MCP or the CLI.

```sh
npm run openpacket -- call list_authoring_skills
npm run openpacket -- call get_authoring_skill --json '{"skillId":"repository:portfolio-case-study"}'
```

Earlier assignments remain in project history and backups. To read an archived guide, pass `projectId` and, as needed, `pageId` or `atRevision` to `get_authoring_skill`.

---

## Report a bug

Open an issue in the repository’s **Issues** tab on GitHub. Include the steps to reproduce the problem and your operating system and browser versions.

---

## License

You can use, modify, and redistribute OpenPacket, including commercially, under the [MIT License](./LICENSE). See the [third-party notices](./THIRD_PARTY_NOTICES.md) for bundled third-party code and dependencies.
