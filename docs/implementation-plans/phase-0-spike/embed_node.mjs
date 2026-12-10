import { pipeline, env } from '@huggingface/transformers';
import fs from 'fs';
const [name, dtype, out] = process.argv.slice(2);
env.allowRemoteModels = false; env.localModelPath = '/tmp/spike/models/';
const cat = JSON.parse(fs.readFileSync('/tmp/spike/cat.json'));
const T = cat.map(c => c[1]);
const t0 = Date.now();
const ex = await pipeline('feature-extraction', name, { dtype, session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } });
const load = (Date.now() - t0) / 1000;
await ex(T.slice(0, 8), { pooling: 'cls', normalize: true });
const BS = 32, parts = [];
const t1 = Date.now();
for (let i = 0; i < T.length; i += BS) { const r = await ex(T.slice(i, i + BS), { pooling: 'cls', normalize: true }); parts.push(...r.tolist()); }
const dt = (Date.now() - t1) / 1000;
fs.writeFileSync(out, JSON.stringify(parts));
console.log(JSON.stringify({ runtime: 'node-transformers.js', model: name, dtype, texts: T.length, seconds: +dt.toFixed(2), texts_per_s: +(T.length / dt).toFixed(1), load_s: +load.toFixed(2), peak_rss_mb: Math.round(process.memoryUsage().rss / 1048576) }));
