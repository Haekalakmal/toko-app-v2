const fs = require('fs');
const mysql = require('mysql2/promise');
require('dotenv').config();

async function migrateData() {
  const dbData = JSON.parse(fs.readFileSync('db.json', 'utf-8'));
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const connection = await pool.getConnection();
  try {
    console.log('Mulai migrasi data dari db.json ke MySQL...');
    await connection.beginTransaction();

    // 1. Migrasi items (jika ada barang baru yang belum diseed)
    for (const item of dbData.items) {
      const [existing] = await connection.query('SELECT id FROM items WHERE code = ?', [item.code]);
      if (existing.length === 0) {
        await connection.query(`
          INSERT INTO items (code, name, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, image)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [item.code, item.name, item.price_cost, item.price_retail, item.price_wholesale, item.wholesale_min_qty, item.stock, item.image || null]);
        console.log(`Migrasi item: ${item.name}`);
      } else {
        await connection.query('UPDATE items SET stock = ? WHERE code = ?', [item.stock, item.code]);
      }
    }

    // 2. Migrasi users
    for (const user of dbData.users) {
      const [existing] = await connection.query('SELECT id FROM users WHERE username = ?', [user.username]);
      if (existing.length === 0) {
        await connection.query(`
          INSERT INTO users (username, name, password, role)
          VALUES (?, ?, ?, ?)
        `, [user.username, user.name, user.password, user.role]);
        console.log(`Migrasi user: ${user.username}`);
      }
    }

    // 3. Migrasi stock_mutations
    await connection.query('DELETE FROM stock_mutation_items');
    await connection.query('DELETE FROM stock_mutations');
    for (const mut of dbData.stock_mutations) {
      const [mutRes] = await connection.query(`
        INSERT INTO stock_mutations (doc_number, mutation_type, date, description, reference_doc)
        VALUES (?, ?, ?, ?, ?)
      `, [mut.doc_number, mut.mutation_type, mut.date, mut.description, mut.reference_doc]);
      const mutId = mutRes.insertId;

      if (mut.items) {
        for (const mItem of mut.items) {
          await connection.query(`
            INSERT INTO stock_mutation_items (mutation_id, item_id, qty_before, qty_change, qty_after)
            VALUES (?, ?, ?, ?, ?)
          `, [mutId, mItem.item_id, mItem.qty_before, mItem.qty_change, mItem.qty_after]);
        }
      }
      console.log(`Migrasi mutasi stok: ${mut.doc_number}`);
    }

    // 4. Migrasi transactions
    await connection.query('DELETE FROM transaction_items');
    await connection.query('DELETE FROM transactions');
    for (const trx of dbData.transactions) {
      const [trxRes] = await connection.query(`
        INSERT INTO transactions (doc_number, date, role_executed, cashier_name, cashier_username, total_price, amount_paid, change_due, payment_method, payment_status, midtrans_id, midtrans_order_id, cancel_status, cancel_requested_at, cancel_action_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [trx.doc_number, trx.date, trx.role_executed || 'staff', trx.cashier_name || 'Staff', trx.cashier_username || 'staff', trx.total_price, trx.amount_paid, trx.change_due, trx.payment_method || 'cash', trx.payment_status || 'lunas', trx.midtrans_id, trx.midtrans_order_id, trx.cancel_status, trx.cancel_requested_at, trx.cancel_action_at]);
      const trxId = trxRes.insertId;

      if (trx.items) {
        for (const tItem of trx.items) {
          await connection.query(`
            INSERT INTO transaction_items (transaction_id, item_id, qty, price_type, price, subtotal)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [trxId, tItem.item_id, tItem.qty, tItem.price_type, tItem.price, tItem.subtotal]);
        }
      }
      console.log(`Migrasi transaksi: ${trx.doc_number}`);
    }

    await connection.commit();
    console.log('Migrasi selesai! Data Anda sudah dipindahkan ke MySQL.');
  } catch (err) {
    await connection.rollback();
    console.error('Error saat migrasi:', err);
  } finally {
    connection.release();
    pool.end();
  }
}

migrateData();
