// Running the pinned engine, and this repository's own offline steps, on one template folder (a
// package unpacked: manifest.json at the top). Shared word for word by Adminiumjs/templates and
// Adminiumjs/templates-check.
//
// Every step runs with an environment that holds no token, and in CI with no network but loopback:
// scripts/offline.sh gives the command a network namespace of its own. The only thing that needs the
// network, the upstream font comparison, runs before, outside (upstream.mjs).
//
// On a Mac there is no namespace. TEMPLATES_LOCAL_RUN=1 runs the steps without it, to try the whole
// check by hand; the switch is refused wherever CI or GITHUB_ACTIONS is set, so a runner can never
// take it.
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { brokenStep, jsonTail } from './report.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENGINE = join(ROOT, 'engine/node_modules/@adminiumjs/adminium/dist/cli/index.js');
export const OFFLINE = join(ROOT, 'scripts/offline.sh');
export const LOCAL_SWITCH = 'TEMPLATES_LOCAL_RUN';
const STEP_TIMEOUT_MS = 15 * 60_000;
const KEPT_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'RUNNER_TEMP', 'PLAYWRIGHT_BROWSERS_PATH', 'CI'];

/** The environment a step gets: nothing of the run's but these, and what the step itself needs. */
export const cleanEnv = (env, extra = {}) => ({ ...Object.fromEntries(KEPT_ENV.filter((k) => env[k] !== undefined).map((k) => [k, env[k]])), ...extra });

/** Whether this run goes without the namespace: only by the local switch, never on CI. Throws there. */
export function runsLocal(env = process.env) {
  if (env[LOCAL_SWITCH] !== '1') return false;
  if (env.CI !== undefined || env.GITHUB_ACTIONS !== undefined) throw new Error(`${LOCAL_SWITCH} runs a step with the network; it is refused on CI`);
  return true;
}

/** The command line of a node script, offline unless the local switch says otherwise. */
export function commandOf(script, args, env = process.env) {
  return runsLocal(env) ? [process.execPath, [script, ...args]] : [OFFLINE, [process.execPath, script, ...args]];
}

/** Runs a node script as a step: `{ code, stdout, stderr }`. */
export function runStep(script, args, { env = process.env, extra = {}, timeout = STEP_TIMEOUT_MS } = {}) {
  const [cmd, argv] = commandOf(script, args, env);
  return new Promise((done) => {
    execFile(cmd, argv, { env: cleanEnv(env, extra), timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      done({ code: err === null ? 0 : typeof err.code === 'number' ? err.code : -1, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

const tail = (run) => (run.stderr || run.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 400);

/** One step's JSON, or a finding saying why there is none. 0 and 2 (something must be fixed) are answers. */
export function stepOf(name, run) {
  if (run.code !== 0 && run.code !== 2) return brokenStep(`${name}-failed`, `${name} stopped (exit ${run.code}): ${tail(run)}`);
  try {
    return jsonTail(run.stdout);
  } catch (err) {
    return brokenStep(`${name}-failed`, `${name} printed no result: ${err.message}`);
  }
}

/** The four offline steps' runners, each on a template folder. Tests hand in their own. */
export const steps = {
  reencode: (folder, opts) => runStep(join(ROOT, 'scripts/reencode.mjs'), [folder], opts),
  check: (folder, opts) => runStep(ENGINE, ['template', 'check', folder, '--catalog', '--json'], opts),
  shoot: (folder, shots, opts) => runStep(join(ROOT, 'scripts/shoot.mjs'), [folder, '--shots', shots], opts),
};

/** Every plain file under a folder, by its path with `/`. */
export function readFolder(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) files.set(relative(dir, p).split(sep).join('/'), readFileSync(p));
    }
  };
  walk(dir);
  return files;
}

/** Writes files under `dir`, each path kept inside it, none over another. */
export function writeFiles(dir, files) {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  for (const [path, bytes] of files) {
    const target = resolve(root, path);
    if (!target.startsWith(root + sep)) throw new Error(`${path} leaves the folder`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
}
