// Run before Next discovers public/ assets. Repackage installed dependencies without a download.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const out = fileURLToPath(new URL('../public/ocr/', import.meta.url));
mkdirSync(out, { recursive: true });
for (const resource of [
  'tesseract.js/dist/worker.min.js', 'tesseract.js/dist/worker.min.js.LICENSE.txt',
  'tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE',
  ...['', '-simd', '-relaxedsimd'].map(variant => `tesseract.js-core/tesseract-core${variant}-lstm.wasm.js`),
]) copyFileSync(require.resolve(resource), join(out, basename(resource)));

// chi_sim 4.0.0 also contains a ~40 MB classifier for the legacy OCR engine.
// Keep its original LSTM weights, unicharset and dictionaries byte-for-byte.
// These eight legacy configuration keys do not exist in the pinned LSTM-only core.
// Remove them from TESSDATA_LANG_CONFIG, leaving engine diagnostics intact.
const legacyConfigKeys = new Set([
  'language_model_ngram_on', 'segsearch_max_char_wh_ratio',
  'language_model_ngram_space_delimited_language', 'language_model_use_sigmoidal_certainty',
  'language_model_ngram_nonmatch_score', 'classify_integer_matcher_multiplier',
  'assume_fixed_pitch_char_segment', 'allow_blob_division',
]);
// .traineddata: uint32 count, count int64 LE component offsets (-1 for absent), payloads.
// See Tesseract src/ccutil/tessdatamanager.h (TessdataType). Only for this pinned model.
const model = gunzipSync(readFileSync(require.resolve('@tesseract.js-data/chi_sim/4.0.0/chi_sim.traineddata.gz')));
const count = model.readUInt32LE();
if (count !== 24 || model.length !== 44366093) throw new Error('Unexpected chi_sim 4.0.0 model');
const offsets = Array.from({ length: count }, (_, i) => Number(model.readBigInt64LE(4 + 8 * i)));
const header = Buffer.alloc(4 + count * 8, 0xff);
header.writeUInt32LE(count);
const parts = [header];
const modification = '# Modified for local receipt OCR: removed legacy classifier and unsupported legacy parameters.\n';
let cursor = header.length;
for (const id of [0, 1, 17, 18, 19, 20, 23]) {
  const start = offsets[id];
  const end = offsets.slice(id + 1).find(n => n >= 0) ?? model.length;
  if (start < header.length || end <= start || end > model.length) throw new Error('Invalid traineddata');
  header.writeBigInt64LE(BigInt(cursor), 4 + 8 * id);
  const original = model.subarray(start, end);
  const part = id === 0 ? Buffer.from(modification + original.toString('utf8').split('\n')
    .filter(line => !legacyConfigKeys.has(line.trimStart().split(/\s+/, 1)[0])).join('\n')) : original;
  parts.push(part);
  cursor += part.length;
}
writeFileSync(join(out, 'chi_sim.traineddata.gz'), gzipSync(Buffer.concat(parts)));
writeFileSync(join(out, 'NOTICE.txt'), [
  'Tesseract.js / tesseract.js-core 7.0.0: see LICENSE.md, LICENSE and worker.min.js.LICENSE.txt.',
  'chi_sim 4.0.0: https://github.com/tesseract-ocr/tessdata (Apache-2.0, see LICENSE).',
  'Distributed via @tesseract.js-data/chi_sim 1.0.0 (package metadata: MIT).',
  modification,
].join('\n'));
