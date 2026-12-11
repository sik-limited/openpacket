<img src="./static/openpacket-wordmark-compact.svg" alt="OpenPacket" width="320">

# OpenPacket

[English](./README.md) · [한국어](./README.ko.md) · [日本語](./README.ja.md) · **Français** · [Español](./README.es.md) · [Deutsch](./README.de.md)

OpenPacket permet de créer des portfolios et des CV sur votre ordinateur. Rassemblez vos diapositives dans un projet, puis choisissez lesquelles présenter et dans quel ordre pour chaque candidature.

---

## Installation

### Installer manuellement

Vous avez besoin de **Node.js 24 ou d’une version ultérieure**. Clonez le dépôt, ouvrez son dossier dans un terminal et lancez les commandes ci-dessous. Si Chrome ou Playwright Chromium est déjà installé, vous pouvez ignorer la deuxième commande.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Ouvrez l’adresse affichée dans le terminal pour accéder à la liste des projets. L’adresse par défaut est [http://127.0.0.1:5412](http://127.0.0.1:5412). Pour arrêter l’application, appuyez sur Ctrl+C dans le terminal.

### Installer avec l’IA

Ouvrez ce dépôt dans votre agent de développement et collez la demande ci-dessous. Si vous n’avez pas encore cloné le dépôt, ajoutez son adresse GitHub.

```text
Suis les étapes de la section « Installer manuellement » du README de ce dépôt pour installer et lancer OpenPacket.
Conserve les données de mes projets et mes réglages existants.
Vérifie que la liste des projets s’ouvre, puis indique-moi l’adresse et comment arrêter et relancer l’application.
```

---

## Premiers pas

Joignez un CV ou un portfolio existant à votre agent de développement et essayez cette demande. Si vous postulez à un poste précis, joignez aussi l’offre d’emploi.

```text
Lis les documents joints et crée un CV ou un portfolio dans OpenPacket.
Pour un CV, structure mon expérience, ma formation et mes compétences. Pour un portfolio, crée des diapositives pour chaque projet.
Utilise uniquement les expériences et les chiffres que tu peux vérifier dans les documents d’origine.
Si j’ai joint une offre d’emploi, crée un groupe de candidature avec les travaux les plus pertinents en premier.
Utilise le MCP ou la CLI d’OpenPacket, puis ouvre le projet dans l’éditeur quand tu as terminé.
```

Pour commencer vous-même, cliquez sur **Nouveau projet** dans la liste des projets, puis choisissez **CV** ou **Portfolio**.

---

## Fonctionnalités

- **Intégration IA** — Créez et modifiez des projets via WebMCP, MCP, la CLI ou l’API HTTP.
- **Mémoire à long terme** — L’IA retrouve les diapositives actuelles ou anciennes et leurs sources dans chaque espace de travail.
- **Consignes de rédaction** — Choisissez un `SKILL.md` de l’espace de travail pour chaque tâche. Dans **Skills** de la galerie, vous pouvez créer un skill personnel et le partager avec l’espace. [Skill de portfolio intégré (en coréen)](./.agents/skills/portfolio-case-study/SKILL.md)
- **Offres d’emploi** — Obtenez des suggestions de diapositives pour une offre, avec les éléments qui les justifient et les exigences qui restent à couvrir.
- **Groupes de candidature** — Réutilisez les diapositives et adaptez leur sélection et leur ordre à chaque candidature.
- **Canevas** — Affichez plusieurs diapositives côte à côte et disposez-les automatiquement.
- **Import HTML** — Importez du HTML existant sous forme de diapositives modifiables.
- **Export** — Enregistrez en PDF, PNG ou JPG et conservez une copie de ce que vous avez envoyé.
- **Sauvegarde et restauration** — Enregistrez automatiquement sur votre ordinateur et restaurez des versions antérieures.

---

## Signaler un bug

Ouvrez un ticket dans l’onglet **Issues** du dépôt GitHub. Indiquez les étapes pour reproduire le problème, ainsi que les versions de votre système d’exploitation et de votre navigateur.

---

## Licence

La [licence MIT](./LICENSE) autorise l’utilisation, la modification et la redistribution d’OpenPacket, y compris à des fins commerciales. Consultez les [mentions relatives aux composants tiers](./THIRD_PARTY_NOTICES.md) pour connaître les licences du code tiers et des dépendances.
