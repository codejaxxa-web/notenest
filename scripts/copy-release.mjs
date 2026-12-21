import { existsSync, mkdirSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
// Falls back to the shared cache dir in case CARGO_TARGET_DIR isn't inherited
// by whatever shell ran this script.
const cargoTargetDir = process.env.CARGO_TARGET_DIR || 'C:\\dev\\cargo-target';
const bundleDir = join(cargoTargetDir, 'release', 'bundle');
const releasesDir = join(projectRoot, 'releases');

if (!existsSync(bundleDir)) {
	console.error(`No bundle output found at ${bundleDir}. Did "tauri build" run?`);
	process.exit(1);
}

mkdirSync(releasesDir, { recursive: true });
cpSync(bundleDir, releasesDir, { recursive: true });
console.log(`Copied installers from ${bundleDir} to ${releasesDir}`);
