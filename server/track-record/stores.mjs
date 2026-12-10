// Dónde se guarda el historial. Las dos variantes tienen la misma forma: get, set y list.
//   fileStore: carpeta local para desarrollo (.data/track-record, fuera de git)
//   blobStore: Netlify Blobs en producción (recibe el store de getStore para no depender del paquete aquí)

import fs from 'node:fs/promises';
import path from 'node:path';

export function fileStore(dir) {
  const fileOf = (key) => `${path.join(dir, ...key.split('/'))}.json`;
  return {
    async get(key) {
      try {
        return JSON.parse(await fs.readFile(fileOf(key), 'utf8'));
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async set(key, value) {
      const file = fileOf(key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      // Se escribe a un archivo temporal y se renombra: nunca queda un JSON a medias
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(value));
      await fs.rename(tmp, file);
    },
    async list(prefix) {
      const slash = prefix.lastIndexOf('/');
      const folder = slash >= 0 ? prefix.slice(0, slash) : '';
      const start = prefix.slice(slash + 1);
      try {
        const names = await fs.readdir(path.join(dir, ...folder.split('/').filter(Boolean)));
        return names
          .filter((n) => n.endsWith('.json') && n.startsWith(start))
          .map((n) => `${folder ? `${folder}/` : ''}${n.slice(0, -5)}`);
      } catch (e) {
        if (e.code === 'ENOENT') return [];
        throw e;
      }
    },
  };
}

export function blobStore(store) {
  return {
    get: (key) => store.get(key, { type: 'json' }),
    set: (key, value) => store.setJSON(key, value),
    async list(prefix) {
      const { blobs } = await store.list({ prefix });
      return blobs.map((b) => b.key);
    },
  };
}
