import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// Windows' native spelling component can make malformed relative directories
// under the Codex sandbox. Keep every automated launch in a disposable cwd,
// including native initialization that happens before the application's main.
export async function launchTestApp({ profile, environment = {}, packaged, timeout = 30_000 } = {}) {
  const artifacts = join(root, 'artifacts');
  await mkdir(artifacts, { recursive: true });
  profile = profile ? resolve(profile) : await mkdtemp(join(artifacts, 'smoke-profile-'));
  await mkdir(profile, { recursive: true });
  const env = { ...process.env, ...environment, YGG_SMOKE: '1', YGG_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({ executablePath: packaged ? resolve(packaged) : electronPath,
    args: packaged ? [] : [root], cwd: profile, env, timeout });
}
