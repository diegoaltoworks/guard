/** Locks a row from a connection of its own, as somebody changing it would. */
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import pg from 'pg';

export async function holdRow({
  kind,
  url,
  id,
}: {
  kind: 'postgres' | 'mysql';
  url: string;
  id: string;
}): Promise<() => Promise<void>> {
  if (kind === 'postgres') {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id FROM guard_state WHERE id = $1 FOR UPDATE', [
      id,
    ]);
    assert.equal(rows.length, 1);
    return () => client.end();
  }
  const connection = await mysql.createConnection({ uri: url });
  await connection.query('START TRANSACTION');
  // The adapter keeps ids in hex.
  const [rows] = await connection.query('SELECT id FROM guard_state WHERE id = ? FOR UPDATE', [
    Buffer.from(id).toString('hex'),
  ]);
  assert.equal((rows as unknown[]).length, 1);
  return () => connection.end();
}
