<img src="./static/openpacket-wordmark-compact.svg" alt="OpenPacket" width="320">

# OpenPacket

[English](./README.md) · [한국어](./README.ko.md) · [日本語](./README.ja.md) · [Français](./README.fr.md) · **Español** · [Deutsch](./README.de.md)

OpenPacket te permite crear portafolios y currículums en tu equipo. Reúne tus diapositivas en un proyecto y elige cuáles mostrar y en qué orden para cada candidatura.

---

## Instalación

### Instalar manualmente

Necesitas **Node.js 24 o una versión posterior**. Clona el repositorio, abre su carpeta en una terminal y ejecuta los comandos siguientes. Si ya tienes Chrome o Playwright Chromium, puedes omitir el segundo comando.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Abre la dirección que aparece en la terminal para ver tus proyectos. La dirección predeterminada es [http://127.0.0.1:5412](http://127.0.0.1:5412). Para detener la aplicación, pulsa Ctrl+C en la terminal.

### Instalar con IA

Abre este repositorio en tu agente de programación y pega el siguiente mensaje. Si todavía no has clonado el repositorio, incluye su dirección de GitHub.

```text
Sigue los pasos de «Instalar manualmente» en el README de este repositorio para instalar e iniciar OpenPacket.
Conserva los datos y la configuración de mis proyectos actuales.
Comprueba que se abre la lista de proyectos y dime la dirección y cómo detener y volver a iniciar la aplicación.
```

---

## Primeros pasos

Adjunta un currículum o portafolio a tu agente de programación y prueba esta solicitud. Si vas a postularte a un puesto concreto, incluye la oferta de empleo.

```text
Lee los documentos adjuntos y crea un currículum o un portafolio en OpenPacket.
Para el currículum, organiza mi experiencia, formación y habilidades. Para el portafolio, dedica diapositivas a cada proyecto.
Usa solo la experiencia y las cifras que puedas verificar en los documentos originales.
Si he incluido una oferta de empleo, crea un grupo de candidatura con los trabajos más relevantes al principio.
Usa MCP o la CLI de OpenPacket y, cuando termines, abre el proyecto en el editor.
```

Para empezar por tu cuenta, pulsa **Nuevo proyecto** en la lista de proyectos y elige **Currículum** o **Portafolio**.

---

## Funciones principales

- **Integración con IA** — Crea y edita proyectos con WebMCP, MCP, la CLI o la API HTTP.
- **Memoria a largo plazo** — La IA puede recuperar diapositivas actuales y anteriores y sus fuentes en cada espacio de trabajo.
- **Guías de redacción** — Elige una guía `SKILL.md` del espacio de trabajo para cada tarea. En **Habilidades** de la galería puedes crear guías personales y compartirlas con el espacio. [Guía de portafolios incluida (en coreano)](./.agents/skills/portfolio-case-study/SKILL.md)
- **Ofertas de empleo** — Recibe sugerencias de diapositivas para una oferta, con las razones y los requisitos que quedan por cubrir.
- **Grupos de candidatura** — Reutiliza diapositivas y adapta la selección y el orden a cada candidatura.
- **Lienzo de diapositivas** — Ve varias diapositivas a la vez y ordénalas automáticamente.
- **Importación de HTML** — Importa HTML existente como diapositivas editables.
- **Exportación** — Guarda en PDF, PNG o JPG y conserva una copia de lo que enviaste.
- **Guardado y restauración** — Guarda automáticamente en tu equipo y recupera versiones anteriores.

---

## Informar de un error

Abre una incidencia en la pestaña **Issues** del repositorio de GitHub. Incluye los pasos para reproducir el problema y las versiones de tu sistema operativo y navegador.

---

## Licencia

La [licencia MIT](./LICENSE) permite usar, modificar y redistribuir OpenPacket, también con fines comerciales. Consulta los [avisos de terceros](./THIRD_PARTY_NOTICES.md) para ver las licencias del código de terceros y las dependencias.
