import { APP_TABLES, truncateTables } from './backupTables.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import prisma from '../prisma.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runBackup(outputDir: string | null = null) {
  const backupsDir = outputDir || path.resolve(__dirname, '../../../backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const now = new Date();
  const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const sqlFilePath = path.join(backupsDir, `tradeflow_backup_${timestamp}.sql`);
  const jsonFilePath = path.join(backupsDir, `tradeflow_backup_${timestamp}.json`);

  console.log(`\n======================================================`);
  console.log(`📦 Trade Flow v2 Database Backup Starting...`);
  console.log(`🕒 Timestamp: ${now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST)`);
  console.log(`======================================================\n`);

  try {
    const backupData: Record<string, any> = {
      meta: {
        version: '2.0.0',
        createdAt: now.toISOString(),
        tables: {}
      },
      data: {}
    };

    let sqlDump = `-- Trade Flow v2 PostgreSQL Database Backup\n`;
    sqlDump += `-- Generated: ${now.toISOString()}\n\n`;

    const summary: Record<string, number> = {};

    sqlDump += `BEGIN;\nSET LOCAL standard_conforming_strings = on;\n${truncateTables};\n`;
    await prisma.$transaction(async tx => {
      for (const table of APP_TABLES) {
        const rows = await tx.$queryRawUnsafe<{ record: object }[]>(
          `SELECT row_to_json(t) AS record FROM "${table}" t`
        );
        const records = rows.map(row => row.record);
        backupData.data[table] = records;
        backupData.meta.tables[table] = summary[table] = records.length;
        if (records.length) {
          const json = JSON.stringify(records).replace(/'/g, "''");
          sqlDump += `INSERT INTO "${table}" SELECT * FROM json_populate_recordset(NULL::"${table}", '${json}'::json);\n`;
        }
      }
    }, { isolationLevel: 'RepeatableRead', timeout: 120_000 });
    sqlDump += 'COMMIT;\n';

    fs.writeFileSync(sqlFilePath, sqlDump, { mode: 0o600, flag: 'wx' });
    fs.writeFileSync(jsonFilePath, JSON.stringify(backupData, null, 2), { mode: 0o600, flag: 'wx' });

    console.log(`\n======================================================`);
    console.log(`🎉 BACKUP COMPLETED SUCCESSFULLY!`);
    console.log(`📄 SQL Dump:  ${sqlFilePath}`);
    console.log(`📊 JSON Dump: ${jsonFilePath}`);
    console.log(`📈 Row Counts Summary:`);
    console.table(summary);
    console.log(`======================================================\n`);

    return {
      success: true,
      sqlFile: sqlFilePath,
      jsonFile: jsonFilePath,
      summary
    };
  } catch (err: any) {
    console.error('❌ Backup Failed:', err);
    throw err;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runBackup()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
