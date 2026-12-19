<img src="./static/openpacket-wordmark-compact.svg" alt="OpenPacket" width="320">

# OpenPacket

[English](./README.md) · [한국어](./README.ko.md) · [日本語](./README.ja.md) · [Français](./README.fr.md) · [Español](./README.es.md) · **Deutsch**

Mit OpenPacket erstellst du Portfolios und Lebensläufe auf deinem Rechner. Sammle deine Folien in einem Projekt und wähle für jede Bewerbung aus, welche Folien du in welcher Reihenfolge zeigen möchtest.

---

## Installation

### Manuell installieren

Du brauchst **Node.js 24 oder neuer**. Klone das Repository, öffne seinen Ordner im Terminal und führe die folgenden Befehle aus. Wenn Chrome oder Playwright Chromium bereits installiert ist, kannst du den zweiten Befehl überspringen.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Öffne die im Terminal angezeigte Adresse, um deine Projekte zu sehen. Die Standardadresse lautet [http://127.0.0.1:5412](http://127.0.0.1:5412). Mit Ctrl+C im Terminal beendest du die App.

### Mit KI installieren

Öffne dieses Repository in deinem Coding-Agenten und füge den folgenden Auftrag ein. Wenn du das Repository noch nicht geklont hast, gib auch die GitHub-Adresse an.

```text
Installiere und starte OpenPacket nach der Anleitung „Manuell installieren“ in der README dieses Repositorys.
Lass meine vorhandenen Projektdaten und Einstellungen bestehen.
Prüfe, ob sich die Projektliste öffnet. Nenne mir die Adresse und sag mir, wie ich die App beende und neu starte.
```

---

## Erste Schritte

Hänge einen vorhandenen Lebenslauf oder ein Portfolio an deine Anfrage im Coding-Agenten an und verwende den folgenden Auftrag. Wenn du dich auf eine bestimmte Stelle bewirbst, füge die Stellenanzeige hinzu.

```text
Lies die angehängten Unterlagen und erstelle einen Lebenslauf oder ein Portfolio in OpenPacket.
Gliedere den Lebenslauf nach Berufserfahrung, Ausbildung und Kenntnissen. Lege im Portfolio für jedes Projekt eigene Folien an.
Übernimm nur Angaben zur Erfahrung und Zahlen, die du in den Originalunterlagen überprüfen kannst.
Falls eine Stellenanzeige beiliegt, erstelle eine Gruppe für die Bewerbung und zeige die relevantesten Arbeiten zuerst.
Verwende MCP oder die CLI von OpenPacket und öffne das fertige Projekt im Editor.
```

Wenn du selbst beginnen möchtest, wähle in der Projektliste **Neues Projekt** und dann **Lebenslauf** oder **Portfolio**.

---

## Funktionen

- **KI-Anbindung** — Erstelle und bearbeite Projekte über WebMCP, MCP, die CLI oder die HTTP-API.
- **Langzeitgedächtnis** — Die KI kann in jedem Arbeitsbereich aktuelle und frühere Folien samt Quellen finden.
- **Schreibregeln** — Wähle für jede Schreibaufgabe eine passende `SKILL.md` aus dem Workspace. Unter **Skills** in der Galerie kannst du eigene Regeln erstellen und im Workspace teilen. [Mitgelieferter Portfolio-Skill (auf Koreanisch)](./.agents/skills/portfolio-case-study/SKILL.md)
- **Stellenabgleich** — Erhalte Folienvorschläge zu einer Stellenanzeige mit Belegen und Hinweisen auf offene Anforderungen.
- **Bewerbungsgruppen** — Verwende Folien wieder und passe ihre Auswahl und Reihenfolge für jede Bewerbung an.
- **Folienfläche** — Sieh dir mehrere Folien gleichzeitig an und ordne sie automatisch an.
- **HTML-Import** — Importiere vorhandenes HTML als bearbeitbare Folien.
- **Export** — Speichere als PDF, PNG oder JPG und bewahre eine Kopie der eingereichten Version auf.
- **Speichern und Wiederherstellen** — Speichere automatisch auf deinem Rechner und stelle frühere Versionen wieder her.

---

## Fehler melden

Erstelle ein Ticket im Tab **Issues** des GitHub-Repositorys. Gib an, wie sich der Fehler reproduzieren lässt und welche Versionen von Betriebssystem und Browser du verwendest.

---

## Lizenz

Die [MIT-Lizenz](./LICENSE) erlaubt dir, OpenPacket auch kommerziell zu nutzen, zu ändern und weiterzugeben. Die Lizenzen für fremden Code und Abhängigkeiten findest du in den [Lizenzhinweisen zu Drittkomponenten](./THIRD_PARTY_NOTICES.md).
