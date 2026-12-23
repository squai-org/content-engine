/** Íconos del kit: Iconoir 7.12.2, sin cambios. Licencia MIT en `LICENSE-iconoir.txt`. */
const PATHS = {
  abajo: ['M6 9L12 15L18 9'],
  alerta: [
    'M12 7L12 13',
    'M12 17.01L12.01 16.9989',
    'M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z',
  ],
  buscar: [
    'M17 17L21 21',
    'M3 11C3 15.4183 6.58172 19 11 19C13.213 19 15.2161 18.1015 16.6644 16.6493C18.1077 15.2022 19 13.2053 19 11C19 6.58172 15.4183 3 11 3C6.58172 3 3 6.58172 3 11Z',
  ],
  cerrar: [
    'M6.75827 17.2426L12.0009 12M17.2435 6.75736L12.0009 12M12.0009 12L6.75827 6.75736M12.0009 12L17.2435 17.2426',
  ],
  check: ['M5 13L9 17L19 7'],
  calendario: [
    'M15 4V2M15 4V6M15 4H10.5M3 10V19C3 20.1046 3.89543 21 5 21H19C20.1046 21 21 20.1046 21 19V10H3Z',
    'M3 10V6C3 4.89543 3.89543 4 5 4H7',
    'M7 2V6',
    'M21 10V6C21 4.89543 20.1046 4 19 4H18.5',
  ],
  derecha: ['M9 6L15 12L9 18'],
  izquierda: ['M15 6L9 12L15 18'],
  detener: ['M21 3.6V20.4C21 20.7314 20.7314 21 20.4 21H3.6C3.26863 21 3 20.7314 3 20.4V3.6C3 3.26863 3.26863 3 3.6 3H20.4C20.7314 3 21 3.26863 21 3.6Z'],
  enviar: ['M12 21L12 3M12 3L20.5 11.5M12 3L3.5 11.5'],
  luna: [
    'M3 11.5066C3 16.7497 7.25034 21 12.4934 21C16.2209 21 19.4466 18.8518 21 15.7259C12.4934 15.7259 8.27411 11.5066 8.27411 3C5.14821 4.55344 3 7.77915 3 11.5066Z',
  ],
  pantalla: [
    'M2 21L17 21',
    'M21 21L22 21',
    'M2 16.4V3.6C2 3.26863 2.26863 3 2.6 3H21.4C21.7314 3 22 3.26863 22 3.6V16.4C22 16.7314 21.7314 17 21.4 17H2.6C2.26863 17 2 16.7314 2 16.4Z',
  ],
  siguiente: ['M9 6L15 12L9 18'],
  sol: [
    'M12 18C15.3137 18 18 15.3137 18 12C18 8.68629 15.3137 6 12 6C8.68629 6 6 8.68629 6 12C6 15.3137 8.68629 18 12 18Z',
    'M22 12L23 12',
    'M12 2V1',
    'M12 23V22',
    'M20 20L19 19',
    'M20 4L19 5',
    'M4 20L5 19',
    'M4 4L5 5',
    'M1 12L2 12',
  ],
  subir: ['M6 20L18 20', 'M12 16V4M12 4L15.5 7.5M12 4L8.5 7.5'],
  volver: ['M15 6L9 12L15 18'],
};

export type IconoName = keyof typeof PATHS;

/** 16 px junto a texto de 14, 20 junto a texto de 16 y 24 cuando va solo. */
export function Icono({ name, size = 16 }: { name: IconoName; size?: 16 | 20 | 24 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name].map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}
