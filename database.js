const mysql = require('mysql2/promise');
require('dotenv').config();

const DB_NAME = process.env.DB_NAME || 'toko_app';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

async function initDatabase() {
  try {
    // Pastikan database sudah dibuat jika belum ada di MySQL
    const rootConn = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || ''
    });
    await rootConn.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
    await rootConn.end();

    const connection = await pool.getConnection();

    // Check if legacy INT schema exists and upgrade to GUID schema
    try {
      const [cols] = await connection.query("SHOW COLUMNS FROM items LIKE 'id'");
      if (cols.length > 0 && cols[0].Type.toLowerCase().includes('int')) {
        console.log('Migrating database schema to GUID (CHAR(36))...');
        await connection.query('SET FOREIGN_KEY_CHECKS = 0');
        await connection.query('DROP TABLE IF EXISTS transaction_items');
        await connection.query('DROP TABLE IF EXISTS transactions');
        await connection.query('DROP TABLE IF EXISTS stock_mutation_items');
        await connection.query('DROP TABLE IF EXISTS stock_mutations');
        await connection.query('DROP TABLE IF EXISTS items');
        await connection.query('DROP TABLE IF EXISTS users');
        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
        console.log('Legacy INT tables dropped, recreating with GUID architecture...');
      }
    } catch (err) {
      // Table items might not exist yet, safe to ignore
    }

    // 1. Categories (Master Kategori)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS categories (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        description TEXT DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by VARCHAR(255) DEFAULT NULL,
        updated_by VARCHAR(255) DEFAULT NULL
      )
    `);

    // 2. Units (Master Satuan)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS units (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        code VARCHAR(50) UNIQUE NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by VARCHAR(255) DEFAULT NULL,
        updated_by VARCHAR(255) DEFAULT NULL
      )
    `);

    // 3. Items (Master Produk) - dengan GUID + relasi ke kategori & satuan
    await connection.query(`
      CREATE TABLE IF NOT EXISTS items (
        id CHAR(36) PRIMARY KEY,
        code VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        category_id CHAR(36) DEFAULT NULL,
        unit_id CHAR(36) DEFAULT NULL,
        price_cost INT NOT NULL DEFAULT 0,
        price_retail INT NOT NULL DEFAULT 0,
        price_wholesale INT NOT NULL DEFAULT 0,
        wholesale_min_qty INT NOT NULL DEFAULT 12,
        stock INT NOT NULL DEFAULT 0,
        image TEXT DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by VARCHAR(255) DEFAULT NULL,
        updated_by VARCHAR(255) DEFAULT NULL,
        FOREIGN KEY(category_id) REFERENCES categories(id) ON DELETE SET NULL,
        FOREIGN KEY(unit_id) REFERENCES units(id) ON DELETE SET NULL
      )
    `);

    // 4. Document Counters
    await connection.query(`
      CREATE TABLE IF NOT EXISTS document_counters (
        type VARCHAR(50) PRIMARY KEY,
        current_value INT NOT NULL DEFAULT 0
      )
    `);
    try {
      await connection.query('ALTER TABLE document_counters MODIFY type VARCHAR(50)');
    } catch (e) {
      // ignore if already modified
    }

    // 5. Transactions - pakai GUID
    await connection.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id CHAR(36) PRIMARY KEY,
        doc_number VARCHAR(255) UNIQUE NOT NULL,
        date DATETIME NOT NULL,
        role_executed VARCHAR(50) NOT NULL,
        cashier_name VARCHAR(255) NOT NULL,
        cashier_username VARCHAR(255) NOT NULL,
        total_price INT NOT NULL,
        amount_paid INT NOT NULL,
        change_due INT NOT NULL,
        payment_method VARCHAR(50) NOT NULL DEFAULT 'cash',
        payment_status VARCHAR(50) NOT NULL DEFAULT 'lunas',
        midtrans_id VARCHAR(255),
        midtrans_order_id VARCHAR(255),
        midtrans_qr_url TEXT,
        cancel_status VARCHAR(50) DEFAULT NULL,
        cancel_reason TEXT DEFAULT NULL,
        cancel_requested_at DATETIME DEFAULT NULL,
        cancel_action_at DATETIME DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_by VARCHAR(255) DEFAULT NULL
      )
    `);

    try {
      const [colCancel] = await connection.query("SHOW COLUMNS FROM transactions LIKE 'cancel_reason'");
      if (colCancel.length === 0) {
        await connection.query('ALTER TABLE transactions ADD COLUMN cancel_reason TEXT DEFAULT NULL');
      }
      const [colCustomer] = await connection.query("SHOW COLUMNS FROM transactions LIKE 'customer_name'");
      if (colCustomer.length === 0) {
        await connection.query('ALTER TABLE transactions ADD COLUMN customer_name VARCHAR(255) DEFAULT NULL');
      }
    } catch (e) {}

    // 6. Transaction Items - pakai GUID
    await connection.query(`
      CREATE TABLE IF NOT EXISTS transaction_items (
        id CHAR(36) PRIMARY KEY,
        transaction_id CHAR(36) NOT NULL,
        item_id CHAR(36) NOT NULL,
        qty INT NOT NULL,
        price_type VARCHAR(50) NOT NULL,
        price INT NOT NULL,
        subtotal INT NOT NULL,
        FOREIGN KEY(transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
        FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE RESTRICT
      )
    `);

    // 7. Stock Mutations - pakai GUID
    await connection.query(`
      CREATE TABLE IF NOT EXISTS stock_mutations (
        id CHAR(36) PRIMARY KEY,
        doc_number VARCHAR(255) UNIQUE NOT NULL,
        mutation_type VARCHAR(10) NOT NULL,
        date DATETIME NOT NULL,
        description TEXT,
        reference_doc VARCHAR(255)
      )
    `);

    // 8. Stock Mutation Items - pakai GUID
    await connection.query(`
      CREATE TABLE IF NOT EXISTS stock_mutation_items (
        id CHAR(36) PRIMARY KEY,
        mutation_id CHAR(36) NOT NULL,
        item_id CHAR(36) NOT NULL,
        qty_before INT NOT NULL,
        qty_change INT NOT NULL,
        qty_after INT NOT NULL,
        FOREIGN KEY(mutation_id) REFERENCES stock_mutations(id) ON DELETE CASCADE,
        FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE RESTRICT
      )
    `);

    // 9. Users - pakai GUID
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id CHAR(36) PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // Seed: Categories
    const [catRows] = await connection.query('SELECT COUNT(*) as count FROM categories');
    if (catRows[0].count === 0) {
      const catId1 = generateGUID();
      const catId2 = generateGUID();
      const catId3 = generateGUID();
      await connection.query(`
        INSERT INTO categories (id, name, description, created_by) VALUES 
        (?, 'Makanan & Minuman', 'Produk makanan dan minuman sehari-hari', 'system'),
        (?, 'Kebutuhan Rumah', 'Produk kebutuhan rumah tangga', 'system'),
        (?, 'Bahan Pokok', 'Bahan-bahan pokok kebutuhan dapur', 'system')
      `, [catId1, catId2, catId3]);
    }

    // Seed: Units
    const [unitRows] = await connection.query('SELECT COUNT(*) as count FROM units');
    if (unitRows[0].count === 0) {
      await connection.query(`
        INSERT INTO units (id, name, code, created_by) VALUES 
        (?, 'Pieces', 'PCS', 'system'),
        (?, 'Kilogram', 'KG', 'system'),
        (?, 'Liter', 'LTR', 'system'),
        (?, 'Karton', 'KTN', 'system'),
        (?, 'Lusin', 'LSN', 'system'),
        (?, 'Pak', 'PAK', 'system'),
        (?, 'Botol', 'BTL', 'system'),
        (?, 'Sachet', 'SCH', 'system')
      `, [generateGUID(), generateGUID(), generateGUID(), generateGUID(), generateGUID(), generateGUID(), generateGUID(), generateGUID()]);
    }

    // Seed: Items
    const [rows] = await connection.query('SELECT COUNT(*) as count FROM items');
    if (rows[0].count === 0) {
      console.log('Tabel items kosong, mengisi seed data...');
      // Get category and unit IDs for seed
      const [cats] = await connection.query('SELECT id FROM categories LIMIT 3');
      const [units] = await connection.query('SELECT id FROM units WHERE code IN (\'PCS\', \'KG\', \'LTR\') LIMIT 3');
      const catFood = cats[0]?.id || null;
      const catHouse = cats[1]?.id || null;
      const catBasic = cats[2]?.id || null;
      const unitPcs = units.find(u => true)?.id || null;

      await connection.query(`
        INSERT INTO items (id, code, name, category_id, unit_id, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, created_by) VALUES 
        (?, '8999999123451', 'Indomie Goreng', ?, ?, 2500, 3500, 3200, 40, 100, 'system'),
        (?, '8999999123452', 'Beras Ramos 5kg', ?, ?, 60000, 75000, 72000, 5, 20, 'system'),
        (?, '8999999123453', 'Minyak Goreng Bimoli 1L', ?, ?, 14500, 18000, 17200, 12, 50, 'system'),
        (?, '8999999123454', 'Gula Pasir Gulaku 1kg', ?, ?, 13000, 16500, 15500, 10, 40, 'system'),
        (?, '8999999123455', 'Teh Celup Sariwangi isi 25', ?, ?, 5000, 7000, 6400, 15, 30, 'system')
      `, [
        generateGUID(), catFood, unitPcs,
        generateGUID(), catBasic, unitPcs,
        generateGUID(), catHouse, unitPcs,
        generateGUID(), catBasic, unitPcs,
        generateGUID(), catFood, unitPcs
      ]);
    }

    // Seed: Users
    const [userRows] = await connection.query('SELECT COUNT(*) as count FROM users');
    if (userRows[0].count === 0) {
      console.log('Tabel users kosong, mengisi seed data...');
      await connection.query(`
        INSERT INTO users (id, username, name, password, role) VALUES 
        (?, 'owner', 'Owner Toko', '4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581', 'owner'),
        (?, 'staff1', 'Staff Kasir 1', '010f4928749bd109657b1b4ef213359ac420678c72932b0d5bc110076afc52f7', 'staff')
      `, [generateGUID(), generateGUID()]);
    }

    // 10. QRIS Master (Single QRIS Setting)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS qris_master (
        id INT PRIMARY KEY,
        merchant_name VARCHAR(255) NOT NULL DEFAULT 'TOKO INAYAH',
        nmid VARCHAR(100) NOT NULL DEFAULT 'ID1020025739371',
        bank_name VARCHAR(100) DEFAULT 'GPN | BERSAMA',
        account_name VARCHAR(255) DEFAULT 'TOKO INAYAH',
        image_url LONGTEXT,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        updated_by VARCHAR(255) DEFAULT 'owner'
      )
    `);

    const [qrisRows] = await connection.query('SELECT COUNT(*) as count FROM qris_master');
    if (qrisRows[0].count === 0) {
      await connection.query(`
        INSERT INTO qris_master (id, merchant_name, nmid, bank_name, account_name, image_url, is_active, updated_by)
        VALUES (1, 'TOKO INAYAH', 'ID1020025739371', 'GPN | BERSAMA', 'TOKO INAYAH', '/qris-master.png', 1, 'system')
      `);
    }

    // 11. Transaction Drafts (transaksi belum selesai, stok TIDAK dipotong)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS transaction_drafts (
        id CHAR(36) PRIMARY KEY,
        draft_number VARCHAR(255) UNIQUE NOT NULL,
        cashier_username VARCHAR(255) NOT NULL,
        cashier_name VARCHAR(255) DEFAULT NULL,
        role_executed VARCHAR(50) DEFAULT 'staff',
        items LONGTEXT NOT NULL,
        total_estimate INT NOT NULL DEFAULT 0,
        note VARCHAR(255) DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    // 12. Debt Payments (Pembayaran / Cicilan / Pelunasan Hutang)
    await connection.query(`
      CREATE TABLE IF NOT EXISTS debt_payments (
        id CHAR(36) PRIMARY KEY,
        doc_number VARCHAR(255) UNIQUE NOT NULL,
        transaction_id CHAR(36) NOT NULL,
        payment_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        amount INT NOT NULL,
        cashier_username VARCHAR(255) NOT NULL,
        cashier_name VARCHAR(255) DEFAULT NULL,
        note VARCHAR(255) DEFAULT NULL,
        FOREIGN KEY(transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
      )
    `);

    connection.release();
    console.log('Database MySQL initialized successfully (GUID mode).');
  } catch (err) {
    console.error('Failed to initialize MySQL database:', err);
  }
}

// GUID Generator
function generateGUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

async function getNextDocumentNumber(type) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const datePart = `${yy}${mm}${dd}`;

    const counterKey = `${type}-${datePart}`;
    const prefix = `TK-${type}-${datePart}`;

    const [rows] = await connection.query('SELECT current_value FROM document_counters WHERE type = ? FOR UPDATE', [counterKey]);
    let nextVal = 1;
    if (rows.length > 0) {
      nextVal = rows[0].current_value + 1;
      await connection.query('UPDATE document_counters SET current_value = ? WHERE type = ?', [nextVal, counterKey]);
    } else {
      // Check if any existing document with this prefix exists (e.g. if table had records prior to counter row)
      let maxExisting = 0;
      if (type === 'TRX') {
        const [existing] = await connection.query(
          "SELECT doc_number FROM transactions WHERE doc_number LIKE ? ORDER BY doc_number DESC LIMIT 1",
          [`${prefix}%`]
        );
        if (existing.length > 0) {
          const suffix = existing[0].doc_number.slice(prefix.length);
          const num = parseInt(suffix, 10);
          if (!isNaN(num)) maxExisting = num;
        }
      } else {
        const [existing] = await connection.query(
          "SELECT doc_number FROM stock_mutations WHERE doc_number LIKE ? ORDER BY doc_number DESC LIMIT 1",
          [`${prefix}%`]
        );
        if (existing.length > 0) {
          const suffix = existing[0].doc_number.slice(prefix.length);
          const num = parseInt(suffix, 10);
          if (!isNaN(num)) maxExisting = num;
        }
      }
      nextVal = maxExisting + 1;
      await connection.query('INSERT INTO document_counters (type, current_value) VALUES (?, ?)', [counterKey, nextVal]);
    }
    await connection.commit();
    return `${prefix}${String(nextVal).padStart(4, '0')}`;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = {
  pool,
  initDatabase,
  getNextDocumentNumber,
  generateGUID
};
