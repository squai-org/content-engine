# Open Peeps: origen y licencia

Las ilustraciones de esta carpeta son **Open Peeps**, de Pablo Stanley (https://www.openpeeps.com/), publicadas bajo **CC0 1.0 Universal** (dominio público): https://creativecommons.org/publicdomain/zero/1.0/

Se copiaron sin modificar, como átomos SVG, del repositorio `JensHor/open_peeps`:

- Repositorio: https://github.com/JensHor/open_peeps
- Commit fijo: `816c04b7d09ac23a76c9260c7a8c818057696b9a` (2022-06-27, "Merge pull request #7 from JensHor/chore/v1.0.0")
- Carpeta de origen: `packages/open_peeps/assets/atoms/` (`head`, `face`, `facial-hair`, `accessories`, `body`, `pose/standing`, `pose/sitting`)
- Se omitieron los dos archivos `* None.svg` (vacíos, con un nombre que no es válido en Windows).

El código del repositorio de origen (paquete Flutter, licencia MIT) no se copió: solo las ilustraciones.

El servidor las ensambla en `src/server/peeps.ts` con la tabla de offsets de Open Peeps; el catálogo que leen los agentes está en `src/server/characters.ts`.
