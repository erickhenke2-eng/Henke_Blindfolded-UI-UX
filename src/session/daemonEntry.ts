import { runSessionDaemonServer } from './SessionDaemon.js';
import type { SessionStartOptions } from './BlindfoldSessionController.js';

async function main(): Promise<void> {
  const b64 = process.env.BLINDFOLD_DAEMON_OPTS_B64;
  if (!b64) {
    process.stderr.write('Missing BLINDFOLD_DAEMON_OPTS_B64 environment variable.\n');
    process.exit(1);
  }
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  const options = JSON.parse(decoded) as SessionStartOptions;
  await runSessionDaemonServer(options);
}

main().catch((err) => {
  process.stderr.write(
    `Daemon fatal error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
