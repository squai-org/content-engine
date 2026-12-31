# Analítica es una ventana con las cifras de cada red

Estado: aceptado (2026-12-31)

Reemplaza de los ADR [0031](0031-composicion-en-tres-paneles.md) que Analítica se abra desde Ajustes, y del [0038](0038-retiro-de-las-listas-editoriales.md) que agrupe por notas editoriales. Las menciones a sus comparaciones y cálculos en el [0012](0012-notas-editoriales-opcionales.md) y el [0021](0021-criterios-creativos-en-documentos.md) valen ahora para los resultados del chat. Lo demás sigue igual.

## Contexto

Analítica miraba una cuenta a la vez, mezclaba informes, rankings y comparaciones, y sumaba cosas distintas: las «interacciones», el alcance de publicaciones que vieron las mismas personas y ceros donde la red no dio el dato. De Instagram leía solo las 12 últimas publicaciones, así que dos cuentas no se comparaban en el mismo período.

## Decisión

- **Una ventana sobre la app**, desde un ícono al pie del menú, junto a la tuerca. Un enlace guardado a `?vista=analitica` la abre. Una pieza que se abre desde ella vuelve a ella al cerrarse.
- **Todas las cuentas juntas, cada red aparte**, con el nombre que la red da a cada cifra. Con todos los perfiles van solo los totales, en una tabla por red. Al entrar a uno se ven sus cifras y sus publicaciones.
- **Solo se suma lo que se puede sumar.** El alcance va en cada publicación y las ordena. Los seguidores van en su cuenta. Lo que la red no entregó dice «Sin dato», y un total que no cubre todas las publicaciones lo dice.
- **Los últimos 30 días**, con lo acumulado hasta hoy. De Instagram se leen las publicaciones del período, hasta 100, y, si son menos de 12, las 12 últimas.
- **Una red que falla no detiene a las demás.** Se ve la lectura anterior con su fecha y se puede reintentar. Una cuenta vencida o que la red dejó de aceptar sigue ahí hasta reconectarla; la que la persona desconectó, no.

## Alternativas

- **Una tendencia por día.** Las redes entregan lo acumulado de cada publicación, no su historia. Pediría guardar lecturas.
- **Un botón para ver más publicaciones.** Ocupa sitio: van en una fila que se desplaza.

## Consecuencias

- Los informes semanales se leen en la Biblioteca del perfil. Las mejores y peores piezas, las comparaciones por nota editorial y las conversiones se piden en el chat (`consultar_resultados`).
- El mejor momento para publicar y las interacciones ya no se muestran.
- Leer una cuenta de Instagram hace una consulta por publicación del período: hasta 6 a la vez, y se reusa por 15 minutos.
- El planner y el informe semanal reciben también las publicaciones del período que antes quedaban fuera de las 12.
- LinkedIn solo informa de lo que salió desde la app, y no entrega guardados. La app no lee sus seguidores.
