// Mantiene release/ con solo los paquetes de la última compilación.
//   --before  borra release/ entero, para que no se acumulen versiones antiguas
//   --after   borra las carpetas *-unpacked y el registro de depuración de electron-builder,
//             que duplican lo que ya va dentro de los instaladores
import fs from 'node:fs/promises';
import path from 'node:path';

const release = path.resolve('release');
const mode = process.argv[2];

if (mode === '--before') {
  await fs.rm(release, { recursive: true, force: true });
} else if (mode === '--after') {
  const entries = await fs.readdir(release, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if ((entry.isDirectory() && entry.name.endsWith('-unpacked')) || entry.name === 'builder-debug.yml') {
      await fs.rm(path.join(release, entry.name), { recursive: true, force: true });
    }
  }
} else {
  console.error('Uso: node scripts/clean-release.mjs --before|--after');
  process.exitCode = 1;
}
