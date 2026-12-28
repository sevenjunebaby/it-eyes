import { sessionsDir } from '@it-eyes/node-common';
import { Collector } from './collector.js';
import { collectorDataDir, pipePath } from './paths.js';

async function main() {
  const c = new Collector({ dataDir: collectorDataDir(), pipePath: pipePath(), sessionsDir: sessionsDir() });
  await c.start();
  const stop = () => void c.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
main().catch((e: unknown) => { console.error(e); process.exit(1); });
