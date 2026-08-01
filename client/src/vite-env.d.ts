/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Puerto del backend en desarrollo (el hostname se deriva de la URL). */
  readonly VITE_SERVER_PORT?: string;
  /** Override completo de la URL del backend, para casos especiales. */
  readonly VITE_SERVER_URL?: string;
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
