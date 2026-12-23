const mysql = require('mysql2/promise');
require('dotenv').config();

async function fixCounters() {
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  try {
    console.log('Fixing document counters...');
    
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const datePart = `${yy}${mm}${dd}`;

    // Fix today's new format counters
    for (const type of ['TRX', 'GR', 'GI', 'OPN']) {
      const prefix = `TK-${type}-${datePart}`;
      const table = type === 'TRX' ? 'transactions' : 'stock_mutations';
      const [rows] = await pool.query(
        `SELECT doc_number FROM ${table} WHERE doc_number LIKE ? ORDER BY doc_number DESC LIMIT 1`,
        [`${prefix}%`]
      );
      let maxVal = 0;
      if (rows.length > 0) {
        const num = parseInt(rows[0].doc_number.slice(prefix.length), 10);
        if (!isNaN(num)) maxVal = num;
      }
      if (maxVal > 0) {
        const counterKey = `${type}-${datePart}`;
        await pool.query(
          'INSERT INTO document_counters (type, current_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE current_value = ?',
          [counterKey, maxVal, maxVal]
        );
        console.log(`Counter updated for ${counterKey}: ${maxVal}`);
      }
    }
  } catch (e) {
    console.error('Error:', e);
  } finally {
    pool.end();
  }
}

fixCounters();
