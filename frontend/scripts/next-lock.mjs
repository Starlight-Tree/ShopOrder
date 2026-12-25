// `next build` と E2E（中で build して next start する）は、どちらも frontend/.next に書く。同時に流すと、片方が、もう片方の途中の成果物で動く。
// 鍵のファイルを取れたときだけコマンドを流し、使用中なら待たずに断る。package.json の build と test:e2e が使う。
//   node scripts/next-lock.mjs <コマンド> [引数…]
// 鍵は node_modules/.cache に置く（開発コンテナでは .next と同じく専用のボリュームで、作業ツリーを汚さない）。`next dev` は対象外（.next/dev に書く）。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const lock = process.env.NEXT_LOCK_FILE || fileURLToPath(new URL('../node_modules/.cache/shoporder-next.lock', import.meta.url));

function running(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function acquire() {
  mkdirSync(dirname(lock), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' });
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const pid = Number(readFileSync(lock, 'utf8'));
    if (running(pid)) {
      console.error(`ほかの build か E2E（PID ${pid}）が frontend/.next を使っています。終わってから流してください。`);
      process.exit(1);
    }
    rmSync(lock, { force: true }); // 鍵を持ったまま消えたプロセスの残り
  }
  console.error('鍵を取れませんでした。もう一度流してください。');
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('使い方: node scripts/next-lock.mjs <コマンド> [引数…]');
  process.exit(64);
}
const nested = process.env.NEXT_LOCK_HELD === '1'; // 鍵を持つ E2E の中の build
if (!nested) {
  acquire();
  process.on('exit', () => rmSync(lock, { force: true }));
}
const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, NEXT_LOCK_HELD: '1' } });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('error', (e) => {
  console.error(`${command} を起動できません（${e.code ?? e.name}）`);
  process.exit(127);
});
child.on('exit', (code, signal) => process.exit(signal ? 128 + constants.signals[signal] : code));
