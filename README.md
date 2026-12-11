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
- **Writing skills** — Attach portfolio and resume writing rules to a project with `SKILL.md`. [Built-in portfolio skill (Korean)](./.agents/skills/portfolio-case-study/SKILL.md)
- **Job matching** — Get slide recommendations for a job posting, with supporting evidence and gaps.
- **Submission groups** — Reuse slides and change the selection and order for each application.
- **Slide canvas** — View multiple slides together and arrange them automatically.
- **HTML import** — Bring existing HTML into the editor as slides.
- **Export** — Save as PDF, PNG, or JPG and keep a copy of what you submitted.
- **Save and restore** — Save automatically on your computer and restore earlier versions.

---

## Report a bug

Open an issue in the repository’s **Issues** tab on GitHub. Include the steps to reproduce the problem and your operating system and browser versions.

---

## License

You can use, modify, and redistribute OpenPacket, including commercially, under the [MIT License](./LICENSE). See the [third-party notices](./THIRD_PARTY_NOTICES.md) for bundled third-party code and dependencies.
