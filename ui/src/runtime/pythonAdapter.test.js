import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pythonContent, readPythonContent } from './pythonAdapter';

const node = {
  id: 'python',
  type: 'builtin.python',
  typeVersion: 1,
  config: {},
  inputs: [
    { name: 'file', title: 'Файл', dataType: 'artifact.file' },
    { name: 'count', title: 'Число', dataType: 'number' },
  ],
  outputs: [
    { name: 'text', title: 'Текст', dataType: 'text' },
    { name: 'number', title: 'Число', dataType: 'number' },
  ],
  implementation: {
    language: 'python',
    entrypoint: 'run',
    code: 'def run(inputs):\n    text = open(inputs["file"]).read()\n    print("Прочитал:", text)\n    return {"text": text.upper(), "number": inputs["count"] * 2}\n',
  },
};

describe('Python function adapter', () => {
  it('executes existing run(inputs) code against the backend file contract', () => {
    const directory = mkdtempSync(join(tmpdir(), 'pgraph-python-'));
    try {
      mkdirSync(join(directory, 'inputs'));
      mkdirSync(join(directory, 'outputs'));
      writeFileSync(join(directory, 'inputs/file'), 'привет');
      writeFileSync(join(directory, 'inputs/count'), '21');
      const script = pythonContent(node)
        .replaceAll("'/inputs'", JSON.stringify(join(directory, 'inputs')))
        .replaceAll("'/outputs'", JSON.stringify(join(directory, 'outputs')));
      writeFileSync(join(directory, 'node.py'), script);
      expect(
        execFileSync('python3', [join(directory, 'node.py')], {
          encoding: 'utf8',
        }),
      ).toContain('Прочитал: привет');
      expect(readFileSync(join(directory, 'outputs/text'), 'utf8')).toBe(
        'ПРИВЕТ',
      );
      expect(
        JSON.parse(readFileSync(join(directory, 'outputs/number'), 'utf8')),
      ).toBe(42);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('round-trips Unicode source and preserves external scripts without wrapping them', () => {
    expect(readPythonContent(pythonContent(node)).code).toBe(
      node.implementation.code,
    );
    const script = 'print("Обычный скрипт")\n';
    const implementation = readPythonContent(script);
    expect(implementation.mode).toBe('script');
    expect(pythonContent({ ...node, implementation })).toBe(script);
  });
  it('propagates Python errors as a failing process and a traceback', () => {
    const implementation = {
      ...node.implementation,
      code: 'raise ValueError("bad input")',
    };
    const result = spawnSync(
      'python3',
      ['-c', pythonContent({ ...node, implementation })],
      { encoding: 'utf8' },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('ValueError: bad input');
  });
});
