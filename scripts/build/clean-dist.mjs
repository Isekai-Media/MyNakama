// Run by a package's build before tsc: `node ../../scripts/build/clean-dist.mjs && tsc -p tsconfig.json`.
// It empties the package's own dist (the working directory's), so the build leaves only what it emits.
import { cleanDist } from './distHygiene.mjs';

cleanDist(process.cwd());
