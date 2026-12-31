import './Progreso.css';

/** La barra sin avance conocido. Qué está pasando lo dice el texto que la acompaña. */
export const Progreso = () => <div className="sq-progreso" />;

/** El circular del kit, para una línea de texto. Solo donde algo avanza ahora mismo. */
export const Giro = () => <span className="sq-giro" aria-hidden="true" />;
