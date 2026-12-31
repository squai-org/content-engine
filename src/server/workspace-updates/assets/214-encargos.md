# Quién atiende cada encargo

Dice qué agente de `.claude/agents` hace cada encargo que se pide en el chat. Cada línea es `- encargo: agente` y rige desde el siguiente encargo de todos los perfiles. El agente tiene que existir y ningún encargo puede quedar sin línea. Lo que recibe cada agente está en el manifiesto de contexto: si eliges uno que no tiene ahí su sección, agrégala.

El montaje de video no está en la lista: lo hace siempre el productor. Los especialistas propios de un perfil tampoco: se les encarga por su nombre.

- idea: planner
- investigacion: planner
- plan: planner
- texto: productor
- copy: productor
- correccion: revisor
