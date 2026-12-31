# Edición de videos largos en V2

Esta extensión usa el hilo, el productor, las aprobaciones, la cola y la Biblioteca de V2. [#194](https://github.com/squai-org/content-engine/issues/194) dejó YouTube fuera de su alcance. El resultado aquí es un MP4 descargable. No hay planificación, conexión de canal ni publicación.

## Recorrido

1. Abre un hilo por edición. Adjunta hasta diez archivos de material entre clips, cámaras, pantalla y micrófonos. Marca **Para publicar** solo en los que pueden salir en el montaje. El nombre del selector indica permiso de uso. La edición nunca envía el resultado a una red. La carga de video conserva las partes reanudables de V2 y el límite configurado por archivo.
2. Explica qué se grabó a la vez e identifica las pistas. Puedes pegar el guion en el mensaje o adjuntar un archivo de texto UTF-8 en Markdown o TXT. El archivo también cuenta para el límite de diez. Si no aportas guion, el productor reconstruye lo dicho y conserva los tiempos. Si el guion contradice el material, resuelve la pregunta en el hilo.
3. Revisa el guion, las decisiones y los intervalos de origen. Pide cambios por chat o pulsa **Aprobar guion y montar**. Ningún video se une antes de este paso.
4. Reproduce el corte completo a resolución reducida. Verás el plano principal y oirás la mezcla. Los planos simultáneos superpuestos se añaden en composición. Para corregirlo indica un tiempo de la previa y el cambio. Una nueva revisión requiere revisar su guion. Las tarjetas anteriores conservan su resultado. Cuando la narración y los cortes estén listos, pulsa **Aprobar corte y componer**.
5. Revisa la composición y descarga el MP4. Verifica voces, pantallas, color y legibilidad en móvil y escritorio. La aceptación de un corte no autoriza publicarlo.

Ejemplo de encargo

> Edita este tutorial largo para YouTube. Intro y cierre son tomas separadas. Cámara y pantalla se grabaron juntas. El primer clic en pantalla ocurre en 00:06 y en cámara en 00:09. Usa el micrófono de cámara. Compara las dos explicaciones del precio con el guion adjunto. Usa la guía de este perfil y los recursos autorizados de Biblioteca.

## Cómo elegir una toma repetida

[Descript](https://help.descript.com/descript-tour/sound-good-tools) marca versiones anteriores de una frase o arranques fallidos y permite restaurarlos. [Gling](https://www.gling.ai/save-time) ofrece detección de errores, pausas y muletillas con revisión manual. [AutoCut Repeat](https://knowledge.autocut.com/en/article/how-to-use-autocut-repeat-dv1bcq/) documenta detección sin guion y márgenes configurables. Son descripciones de producto. No revelan un algoritmo universal ni prueban que la última versión sea la correcta.

Para Squai, primero se separan las repeticiones de una misma intervención capturada por varios micrófonos. La transcripción aporta anclas de voz. Una coincidencia aislada también podría ser una retoma. Conviene contrastar el principio, medio y final de las pistas. Una pantalla sin sonido exige un punto común aportado por la persona. [Premiere](https://helpx.adobe.com/premiere/desktop/edit-projects/set-up-multi-camera-sequences-for-editing/create-a-multi-camera-source-sequence.html) también contempla alternativas de sincronización como audio y código de tiempo.

Después, el productor compara el significado, la integridad de la frase, la correspondencia con el guion y la continuidad. Si una toma dice «quince» y otra «cincuenta», pregunta. Si una termina a mitad de palabra y otra completa la misma idea, propone la completa e identifica la alternativa. Una pausa puede señalar énfasis o dar tiempo para completar una acción. El productor decide qué huecos acortar con los tiempos de las palabras. La señal de voz por sí sola no mide la calidad de una interpretación.

## Orden editorial recomendado

[Premiere](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/overview-of-text-based-editing.html) y [Frame.io](https://blog.frame.io/2023/10/16/premiere-pro-text-based-editing/) describen el montaje desde la transcripción. Primero se construye la historia y se comprueban los empalmes. El corte de revisión funciona como un primer montaje. Su aprobación fija el orden y la duración que recibe composición.

Los apoyos, el movimiento, los textos y los diagramas se diseñan juntos porque compiten por el mismo espacio. Un ajuste de sonido inicial ayuda a juzgar el diálogo. La mezcla definitiva y el control de imagen se verifican con la composición completa.

| Formato | Decisión de montaje | Qué revisar |
| --- | --- | --- |
| Tutorial | Mantener visibles acción y resultado. Reencuadrar solo donde la interfaz sea difícil de leer. | [Screen Studio](https://screen.studio/guide/auto-zoom) usa clics capturados para sus acercamientos. Un MP4 puede carecer de esos datos. Validar el foco con fotogramas y tiempos. |
| Podcast | Elegir cámara según intervención, reacción y contexto. Conservar el reloj del audio al cambiar de plano. | [AutoPod](https://www.autopod.fm/pricing) considera hablante y disposición de cámaras. Comprobar interrupciones, fugas de otros micrófonos y sincronía labial. |
| Explicación conceptual | Mostrar primero la pregunta o el resultado. Desarrollar la evidencia mientras se explica. | Verificar que cada texto, icono o movimiento aclare un concepto y no tape lo que se demuestra. |

## Sonido y color

[Premiere permite igualar la sonoridad entre clips](https://helpx.adobe.com/premiere/desktop/add-audio-effects/adjust-volume-and-levels/auto-match-audio-loudness.html). Revisa en la previa si una voz desaparece al cambiar de micrófono. Corrige primero la ganancia de ese tramo y evita sumar dos copias de la misma voz. La normalización global del MP4 no corrige por sí sola el desequilibrio entre presentadores. En V2 el productor dispone de niveles RMS por intervalos de la mezcla aprobada. Son una guía de intensidad, no una medición integrada de sonoridad ni una evaluación de inteligibilidad.

Para la imagen, [Premiere compara cada plano con un fotograma de referencia](https://helpx.adobe.com/ie/premiere/desktop/correct-color/add-color-effects/match-color-between-shots.html). Escoge una referencia representativa de cada ambiente, compara las cámaras con esa referencia y vuelve a revisar al cambiar la iluminación. En V2 el productor decide los ajustes desde las capturas y la composición. Las correcciones dependen de la revisión visual. No hay calibración automática de cámaras.

## Skills, recursos y plantillas

Las [skills de HyperFrames](https://github.com/heygen-com/hyperframes) encajan con la carpeta nativa, los recursos locales y la revisión ya instalados. Las [skills de Remotion](https://github.com/remotion-dev/remotion/blob/main/packages/skills/README.md) y su [guía de transcripción](https://github.com/remotion-dev/skills/blob/main/skills/remotion-captions/transcribe-captions.md) ofrecen otra vía. Añadir un segundo motor duplicaría composición, render y comprobaciones. La selección se basa en compatibilidad, control editorial y coste operativo. No se realizó una clasificación comercial ni se instalaron paquetes externos.

Una plantilla fija sirve cuando el programa exige una estructura repetida. Aquí se combinan tutoriales, entrevistas y explicaciones de duración variable. La recomendación es mantener el [ADR 0005](adr/0005-video-con-composicion-nativa.md) y reutilizar recursos individuales versionados, componentes de marca y principios de movimiento. La skill de edición y el perfil definen decisiones visuales, tamaños y ritmo. Cambiar una preferencia global requiere modificar esos documentos, no una constante de render.

## Entrega y aprendizaje

Antes de compartir, comprobar el MP4 desde el inicio hasta el último segundo, la sincronía, los subtítulos que se hayan pedido, las licencias y la lectura de textos y capturas. Comparar el archivo con las [recomendaciones de codificación de YouTube](https://support.google.com/youtube/answer/1722171?hl=es). La recomendación de conservar la frecuencia original requiere decidir un reloj común cuando las fuentes difieren.

Después de publicar por separado, comparar con videos de formato y duración similares. [YouTube Analytics](https://support.google.com/youtube/answer/9314415?hl=es) destaca los primeros 30 segundos, los momentos destacados, las caídas y las repeticiones. Una repetición puede indicar interés o confusión. Revisar el fragmento y probar un cambio concreto en la edición siguiente. Ninguna cadencia garantiza retención.

## Gancho contraintuitivo

La actualización 310 añade una sección a `edicion-youtube`: el montaje propone abrir con algo del video que contradiga lo que la audiencia da por hecho, y que el video demuestre. Es una sección de la skill, así que se cambia o se quita desde la app. El rótulo se ve en la composición final, no en la vista previa.

| Decisión | Fuente y límite |
| --- | --- |
| Contradecir algo que se da por hecho y descartar lo obvio o increíble | [Davis, 1971](https://pages.ucsd.edu/~mckenzie/Davis1971PhilosophySS.pdf). Trata de teorías, no de videos. |
| Nombrar la creencia antes de corregirla | [Muller y Sharma](https://openjournals.library.sydney.edu.au/IISME/article/view/6345). Mide aprendizaje en física, no retención. |
| De 3 a 8 segundos al inicio | [youtube-skills](https://github.com/sergebulaev/youtube-skills/blob/ace74da11c417d112fe787c68d7982f525cf048e/references/hook-formulas.md), MIT. |
| Adelantar pronto la prueba | [youtube-agent-skill](https://github.com/Jakeschincariol/youtube-agent-skill/blob/a2feb2104981a375ffd4f87ee04f4f5344ac43c6/skills/yt-script/hooks.json), MIT. Pide evidencia en 15 segundos. |

No se encontró un estudio que mida si un gancho contraintuitivo retiene más en YouTube. Se comprueba con la cifra de los primeros 30 segundos de [YouTube Analytics](https://support.google.com/youtube/answer/9314415?hl=es).
