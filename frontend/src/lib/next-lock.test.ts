// @vitest-environment node
// scripts/next-lock.mjs（build と E2E が、同じ frontend/.next を同時に使わないようにする）の検査。鍵のファイルは、テストごとの一時フォルダーに作る。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/next-lock.mjs', import.meta.url));
let lock = '';
const env = () => ({ ...process.env, NEXT_LOCK_FILE: lock, NEXT_LOCK_HELD: '' });
const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { env: env(), encoding: 'utf8' });

beforeEach(() => {
  lock = join(mkdtempSync(join(tmpdir(), 'next-lock-')), 'next.lock');
});

describe('next-lock', () => {
  it('コマンドを流し、終了コードをそのまま返す。終わったら鍵を外す', () => {
    expect(run(process.execPath, '-e', 'process.exit(0)').status).toBe(0);
    expect(run(process.execPath, '-e', 'process.exit(7)').status).toBe(7);
    expect(existsSync(lock)).toBe(false);
  });

  it('ほかが使っている間は、待たずに断る（コマンドは流れない）', async () => {
    const holder = spawn(process.execPath, [SCRIPT, process.execPath, '-e', 'console.log("ready"); setTimeout(() => {}, 60000)'], { env: env(), stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise((resolve) => holder.stdout.once('data', resolve));
      const second = run(process.execPath, '-e', 'console.log("流れた")');
      expect(second.status).toBe(1);
      expect(second.stdout).not.toContain('流れた');
      expect(second.stderr).toContain('使っています');
      expect(readFileSync(lock, 'utf8').trim()).toBe(String(holder.pid)); // 相手の鍵は外さない
    } finally {
      const closed = new Promise((resolve) => holder.once('close', resolve));
      holder.kill('SIGTERM');
      await closed;
    }
    expect(existsSync(lock)).toBe(false); // 止められても、鍵は残らない
  });

  it('鍵を持ったまま消えたプロセスの鍵は、取り直す', () => {
    writeFileSync(lock, `${spawnSync(process.execPath, ['-e', '']).pid}\n`);
    expect(run(process.execPath, '-e', 'process.exit(0)').status).toBe(0);
  });

  it('鍵を持つコマンドの中から呼ばれたときは、そのまま流す（E2E が、中で build を呼ぶ）', () => {
    expect(run(process.execPath, SCRIPT, process.execPath, '-e', 'process.exit(0)').status).toBe(0);
  });
});
