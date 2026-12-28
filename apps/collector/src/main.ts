import { Collector } from './collector.js';
import { collectorDataDir, pipePath } from './paths.js';

const c = new Collector({ dataDir: collectorDataDir(), pipePath: pipePath() });
c.start().catch((e: unknown) => { console.error(e); process.exit(1); });
const stop = () => void c.stop().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
