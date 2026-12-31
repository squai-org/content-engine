/**
 * Las skills de video con el nombre con que las instalaron las actualizaciones. Cuál usa hoy cada paso lo dice el manifiesto
 * (`stepSkills` en workspace.ts): estos nombres son de las actualizaciones y de lo que se aprobó antes de que lo dijera.
 */
export const PROPOSAL_SKILL = 'propuesta-de-composicion';
/** La composición en carpeta (actualización 144). */
export const NATIVE_SKILL = 'composicion-hyperframes';
/** La composición sobre una grabación: cortes, encuadre, subtítulos y voz (146). */
export const RECORDED_SKILL = 'edicion-hyperframes';
/** El audio de la pieza y la comprobación del que lleva el MP4 (145). */
export const AUDIO_SKILL = 'audio-de-la-pieza';

/** Los análisis de un video adjunto (277): quién hace cada encargo, con qué skill y qué documentos del perfil la acompañan. */
export const VIDEO_ANALYSIS: Record<string, { agent: string; skill: string; documents: string[] }> = {
  'resumen-de-video': { agent: 'explorador', skill: 'resumen-de-video', documents: [] },
  'ficha-de-produccion': { agent: 'productor', skill: 'referencia-de-produccion', documents: ['DESIGN.md'] },
};
