// The authoring pipeline's GLTFLoader, read from disk under DATA_DIR (the folder holding companions/): a clip GLB parses as it is; the model
// (its textures need a DOM) stands in as the first clip GLB's skeleton.
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { GLTFLoader: Real } = await import(pathToFileURL(process.env.THREE_DIR + '/examples/jsm/loaders/GLTFLoader.js').href);
const DATA = process.env.DATA_DIR + '/';
export class GLTFLoader {
  async loadAsync(url) {
    let path = DATA + url;
    if (url.includes('/model/')) { const dir = DATA + url.split('/model/')[0] + '/clips/'; path = dir + readdirSync(dir).sort()[0]; }
    const b = readFileSync(path);
    return new Real().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  }
}
