import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeOut } from '../../src/main/files';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tda-out-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('writeOut', () => {
  it("leaves the annotator's own files alone, also one called like the chosen file with .tmp", async () => {
    writeFileSync(join(dir, 'r.csv.tmp'), 'mine');
    writeFileSync(join(dir, 'r.csv'), 'old');
    await writeOut(join(dir, 'r.csv'), 'new');
    expect(readFileSync(join(dir, 'r.csv.tmp'), 'utf8')).toBe('mine');
    expect(readFileSync(join(dir, 'r.csv'), 'utf8')).toBe('new');
    expect(readdirSync(dir).sort()).toEqual(['r.csv', 'r.csv.tmp']);
  });
});
