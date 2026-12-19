import { APP_TABLES, truncateTables } from './backupTables.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import prisma from '../prisma.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runRestore(backupFilePath: string | null = null) {
  const backupsDir = path.resolve(__dirname, '../../../backups');
  let selectedFile = backupFilePath;

  if (!selectedFile) {
    if (!fs.existsSync(backupsDir)) {
      throw new Error(`Backups folder does not exist: ${backupsDir}`);
    }
    const files = fs.readdirSync(backupsDir)
      .filter(f => f.endsWith('.sql') || f.endsWith('.json'))
      .sort((a, b) => fs.statSync(path.join(backupsDir, b)).mtimeMs - fs.statSync(path.join(backupsDir, a)).mtimeMs);

    if (files.length === 0) {
      throw new Error('No backup files found in ./backups directory.');
    }
    selectedFile = path.join(backupsDir, files[0]);
  }

  console.log(`\n======================================================`);
  console.log(`🔄 Trade Flow v2 Database Restore Starting...`);
  console.log(`📁 Backup File: ${selectedFile}`);
  console.log(`======================================================\n`);

  try {
    const jsonPartner = selectedFile.replace(/\.sql$/, '.json');
    if (!fs.existsSync(jsonPartner)) {
      throw new Error('Restore needs the matching JSON backup. Use psql for standalone SQL dumps.');
    }
    const { data, meta } = JSON.parse(fs.readFileSync(jsonPartner, 'utf8'));
    for (const table of APP_TABLES) {
      if (!Array.isArray(data?.[table]) || data[table].length !== meta?.tables?.[table]) {
        throw new Error(`Incomplete backup for ${table}. No changes made.`);
      }
    }

    const restoredSummary: Record<string, number> = {};
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe(truncateTables);
      for (const table of APP_TABLES) {
        const rows = data[table];
        if (rows.length) {
          await tx.$executeRawUnsafe(
            `INSERT INTO "${table}" SELECT * FROM json_populate_recordset(NULL::"${table}", $1::json)`,
            JSON.stringify(rows)
          );
        }
        const [result] = await tx.$queryRawUnsafe<{ count: number }[]>(
          `SELECT COUNT(*)::int AS count FROM "${table}"`
        );
        if (result.count !== rows.length) throw new Error(`Restore count mismatch for ${table}`);
        restoredSummary[table] = result.count;
      }
    }, { timeout: 120_000 });
    console.table(restoredSummary);

    console.log(`\n======================================================`);
    console.log(`🎉 DATABASE RESTORE COMPLETED SUCCESSFULLY!`);
    console.log(`======================================================\n`);

    return {
      success: true,
      restoredSummary
    };
  } catch (err: any) {
    console.error('❌ Restore Failed:', err);
    throw err;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const customFile = process.argv[2] || null;
  runRestore(customFile)
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
