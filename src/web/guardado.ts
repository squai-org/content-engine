/** Lo que los campos abiertos tienen sin guardar. Antes de aprobar, producir o publicar se espera a que quede guardado. */
export type Guardado = {
  /** Anota un campo con la forma de guardarlo; devuelve cómo quitarlo. */
  track: (save: () => Promise<void>) => () => void;
  /** Guarda lo que falte. Falla si algo no se pudo guardar. */
  settle: () => Promise<void>;
};

export function newGuardado(): Guardado {
  const fields = new Set<() => Promise<void>>();
  return {
    track: (save) => {
      fields.add(save);
      return () => void fields.delete(save);
    },
    settle: async () => {
      for (const save of [...fields]) await save();
    },
  };
}
