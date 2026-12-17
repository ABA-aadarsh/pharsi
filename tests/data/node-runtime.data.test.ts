import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';

describe('data project foundation', () => {
  it('runs in a Node environment with real temporary filesystem access', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pharsi-data-project-'));
    try {
      const probePath = path.join(directory, 'probe.txt');
      fs.writeFileSync(probePath, 'pharsi', 'utf8');
      expect(fs.readFileSync(probePath, 'utf8')).toBe('pharsi');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('opens an in-memory SQLite database through sql.js and executes SQL', async () => {
    const requireFromProject = createRequire(path.join(process.cwd(), 'package.json'));
    const sqlJsEntry = requireFromProject.resolve('sql.js');
    const wasmPath = path.join(path.dirname(sqlJsEntry), 'sql-wasm.wasm');
    expect(fs.existsSync(wasmPath)).toBe(true);

    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    const database = new SQL.Database();
    try {
      database.run('CREATE TABLE probe (value INTEGER NOT NULL)');
      database.run('INSERT INTO probe (value) VALUES (?)', [21]);
      const result = database.exec('SELECT value * 2 AS answer FROM probe');
      expect(result[0]?.values[0]?.[0]).toBe(42);
    } finally {
      database.close();
    }
  });
});
