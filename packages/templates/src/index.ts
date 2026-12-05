import { fileURLToPath } from 'node:url';

/** Carpeta con las plantillas de TGD que copia `vigia init`. */
export const TGD_TEMPLATES_DIR = fileURLToPath(new URL('../tgd/', import.meta.url));
