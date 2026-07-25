import { spawn } from 'node:child_process';

/**
 * "python -m yt_dlp" gibi boşluklu komut dizelerini argv'ye ayırır.
 * Tırnak içindeki boşlukları korur.
 */
export function splitCommand(cmd: string): string[] {
  return cmd.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^["']|["']$/g, '')) ?? [];
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(
  command: string,
  args: string[],
  opts: { cwd?: string; onStderr?: (chunk: string) => void } = {},
): Promise<RunResult> {
  const [bin, ...prefix] = splitCommand(command);
  if (!bin) return Promise.reject(new Error(`Geçersiz komut: "${command}"`));

  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...prefix, ...args], {
      cwd: opts.cwd,
      windowsHide: true,
      // Windows'ta "python" gibi PATH üzerinden çözülen komutlar için gerekli
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => (stdout += d));
    child.stderr.on('data', (d: string) => {
      stderr += d;
      opts.onStderr?.(d);
    });

    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

/** run() ile aynı ama sıfır olmayan çıkış kodunda hata fırlatır. */
export async function runOrThrow(
  command: string,
  args: string[],
  opts?: { cwd?: string; onStderr?: (chunk: string) => void },
): Promise<RunResult> {
  const result = await run(command, args, opts);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split('\n').slice(-6).join('\n');
    throw new Error(`Komut başarısız (${command}, çıkış ${result.code}):\n${detail}`);
  }
  return result;
}
