# Lo que rindió una pieza se ve debajo de ella

Estado: aceptado (2026-12-31)

Amplía el ADR [0334](0334-analitica-en-una-ventana.md). Reemplaza del [0036](0036-la-pieza-entera-en-el-centro.md), solo para las cifras, que lo que se consulta vaya en «Detalles avanzados»: es a lo que se vuelve en una pieza publicada.

## Contexto

Una pieza publicada solo decía que había salido. Sus cifras estaban en Analítica, que mira los últimos 30 días de cada cuenta: lo de antes, una story o lo que salió en la cuenta de otro perfil no se veía desde la pieza.

## Decisión

- **Una franja debajo de la pieza**, una cuenta a la vez. El selector lleva el ícono de la red y el nombre del perfil, y cambia también el texto y el enlace. Con una sola cuenta no hay selector.
- **Los nombres y las reglas de Analítica.** Cada red con sus palabras, «Sin dato» donde no dio la cifra y nunca un cero inventado. De una story solo van las que Instagram cuenta.
- **Sin cifras no hay franja**, solo «Aún sin cifras». La cuenta y el enlace quedan con el texto.
- **Se lee solo esa publicación**, al abrir la pieza y aparte de ella. Sirve para cualquier fecha y gasta mucha menos cuota que leer la cuenta. Vale 15 minutos, también la lectura que hizo Analítica.
- **Queda guardada la última lectura** (`publication_results`). Si la red no contesta, la cuenta se desconectó o la publicación ya no está, se ve esa, con su fecha y el motivo.
- **Lo que ya salió en todas partes no lista sus canales**: no hay nada que elegir ahí.

## Alternativas

- **Leer toda la cuenta y buscar la publicación**, como `consultar_resultados`. Un perfil personal de LinkedIn admite unas 90 consultas al día y cada publicación pide cinco.
- **Las cifras en la fila de cada canal, al lado.** Con varias cuentas llenaban la columna de los datos.

## Consecuencias

- Instagram entrega las cifras de una story solo durante su primer día: si nadie abre la pieza en ese tiempo, no quedan.
- No hay historia: solo lo acumulado en la última lectura.
