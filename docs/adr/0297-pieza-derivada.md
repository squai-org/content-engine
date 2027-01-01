# Una pieza derivada guarda de qué versión sale

Estado: aceptado (2026-12-31)

Issue #297. Amplía los encargos del ADR 0006 y las citas exactas del ADR 0018.

## Decisión

- **Es un encargo de texto con `origen`**, no un especialista ni una herramienta más. El coordinador pasa la cita `pieza:<id>-v<número>`; un enlace o un id sin versión se rechazan, porque no dicen cuál es.
- **El vínculo vive en el encargo** (`assignments.source`) y se completa al guardar la pieza, en la misma transacción. La ejecución de la cola puede cambiar al reanudar; el encargo no, y por eso repetirlo no crea otra pieza.
- **El vínculo guarda identidades.** El título se lee al mostrarlo: si el original se retira, deja de verse desde la derivada.
- **Solo se parte de una versión que la persona aprobó**, con todas sus láminas. Se comprueba al encargar, al empezar y al guardar. Si falta algo, el encargo falla y dice qué; nunca usa otra versión.
- **Una cifra del carrusel no es una fuente.** El texto pasa por la misma revisión de cifras que cualquier otro, contra los documentos del perfil.

## Consecuencias

- Que una versión anterior se aprobó se deduce del historial de la pieza: una aprobación mientras esa versión era la vigente.
- Las versiones anteriores de una pieza publicada pierden sus láminas en la limpieza. Desde entonces solo se deriva de la publicada.
