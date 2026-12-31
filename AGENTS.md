# Content Engine

La app es un puente entre la IA y el sistema que publica y orquesta las piezas.

## Código o documento

- Ningún comportamiento de la IA va en código. Todo lo que usa para producir (cómo hacerlo, criterios, márgenes, tono) está en documentos que la persona edita desde la app: skills, marca y contexto.
- En código: datos, permisos, estados, formato de respuesta, límites técnicos y cómo la IA gestiona los datos de la app.
- Si la IA produce mal, se corrige el documento desde la app, sin PR. El código, solo si faltó un dato o una herramienta.
- El PR lista cada texto nuevo que recibe la IA, también en herramientas, errores y reintentos, y por qué no va en un documento.
- Preguntar antes de llevar un cambio de documentos a otros espacios (`workspace-updates`).

## Antes de cada push

1. `npm run typecheck && npm test`: la suite entera, en verde.
2. Sin Chromium, las pruebas de navegador se omiten y no cuentan: `npx playwright-core install --only-shell chromium`. Lo que no se pudo correr va en el PR.
3. Pantallas: componentes e íconos de `src/web/components/`, no de `ui.tsx` ni `legacy.css`. Mirarlas a 1440, 900 y 390 px, con el menú abierto y recogido.
4. Prueba intermitente: hallar la causa antes de reintentar o agregar esperas.

## Entrega

- Rama desde `origin/v2` y PR a `v2`, nunca push directo: `v2` se despliega sola (`deploy/v2/README.md`).
- `main`, el workflow Deploy y el workspace de producción: solo con aprobación explícita.
- Las pruebas no hacen envíos reales: las cuentas de V2 son las de verdad.
- ADR nuevo: el número de su issue o PR (`0334-…`), no el siguiente de la carpeta.

## Agent skills

Issues: `docs/agents/issue-tracker.md`. Etiquetas: `docs/agents/triage-labels.md`. Dominio y ADR: `docs/agents/domain.md`.
