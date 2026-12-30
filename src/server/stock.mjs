import { nowIsoLocal } from './db.mjs';

const VALID_TYPES = new Set(['IN', 'OUT', 'ADJUST', 'SALE', 'CANCEL_REVERT']);
let savepointSeq = 0;

function roundQty(val) {
  return Math.round((Number(val) || 0) * 10000) / 10000;
}

function withSavepoint(db, fn) {
  const sp = `sp_stock_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${sp}`);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${sp}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function adjustStock(db, { productId, type, quantity, reason = '', invoiceId = null }) {
  const normType = String(type || '').toUpperCase();
  if (!VALID_TYPES.has(normType)) {
    throw new Error(`Tipo de movimentação inválido: ${type}`);
  }

  const numQty = Number(quantity);
  if (!Number.isFinite(numQty) || (normType !== 'ADJUST' && numQty < 0)) {
    throw new Error('Quantidade de movimentação inválida.');
  }
  if (normType !== 'ADJUST' && numQty === 0) {
    throw new Error('Quantidade de movimentação deve ser maior que zero.');
  }

  return withSavepoint(db, () => {
    const product = db.prepare('SELECT id, name, stock FROM products WHERE id = ?').get(Number(productId));
    if (!product) {
      throw new Error(`Produto #${productId} não encontrado.`);
    }

    const previousStock = roundQty(product.stock);
    let newStock = previousStock;
    let recordedQty = roundQty(numQty);

    if (normType === 'IN' || normType === 'CANCEL_REVERT') {
      newStock = roundQty(previousStock + recordedQty);
    } else if (normType === 'OUT' || normType === 'SALE') {
      newStock = roundQty(previousStock - recordedQty);
    } else if (normType === 'ADJUST') {
      newStock = roundQty(numQty);
      recordedQty = roundQty(newStock - previousStock);
    }

    const now = nowIsoLocal();
    db.prepare('UPDATE products SET stock = ?, updatedAt = ? WHERE id = ?').run(newStock, now, product.id);

    const info = db
      .prepare(
        `INSERT INTO stock_movements (productId, productName, type, quantity, previousStock, newStock, reason, invoiceId, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        product.id,
        product.name,
        normType,
        recordedQty,
        previousStock,
        newStock,
        String(reason || ''),
        invoiceId != null ? Number(invoiceId) : null,
        now
      );

    return {
      movementId: Number(info.lastInsertRowid),
      productId: product.id,
      productName: product.name,
      type: normType,
      quantity: recordedQty,
      previousStock,
      newStock,
      reason: String(reason || ''),
      invoiceId: invoiceId != null ? Number(invoiceId) : null,
      createdAt: now,
    };
  });
}

export function deductInvoiceStock(db, invoiceId, items = []) {
  return withSavepoint(db, () => {
    const movements = [];
    for (const item of items) {
      const productId = Number(item?.productId);
      const qty = Number(item?.quantity ?? item?.qty ?? 0);
      if (!productId || !Number.isFinite(qty) || qty <= 0) continue;

      const product = db
        .prepare('SELECT id, trackStock, itemType FROM products WHERE id = ?')
        .get(productId);
      if (!product) continue;
      if (!product.trackStock || product.itemType === 'service') continue;

      movements.push(
        adjustStock(db, {
          productId,
          type: 'SALE',
          quantity: qty,
          reason: `Saída venda NF #${invoiceId}`,
          invoiceId,
        })
      );
    }
    return movements;
  });
}

export function revertInvoiceStock(db, invoiceId) {
  return withSavepoint(db, () => {
    const existingRevert = db
      .prepare(`SELECT COUNT(*) as c FROM stock_movements WHERE invoiceId = ? AND type = 'CANCEL_REVERT'`)
      .get(Number(invoiceId));
    if (existingRevert && existingRevert.c > 0) {
      return [];
    }

    const saleMovements = db
      .prepare(`SELECT productId, quantity FROM stock_movements WHERE invoiceId = ? AND type = 'SALE'`)
      .all(Number(invoiceId));

    const reverted = [];
    for (const mov of saleMovements) {
      const qty = Math.abs(Number(mov.quantity || 0));
      if (!qty) continue;
      reverted.push(
        adjustStock(db, {
          productId: mov.productId,
          type: 'CANCEL_REVERT',
          quantity: qty,
          reason: `Estorno cancelamento NF #${invoiceId}`,
          invoiceId,
        })
      );
    }
    return reverted;
  });
}
