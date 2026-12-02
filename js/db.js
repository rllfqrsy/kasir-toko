/**
 * Database Layer for Toko Kelontong POS using IndexedDB
 * Handles Products, Transactions, Stock Logs, and Store Settings.
 */
const DB = {
  dbName: 'TokoKelontongPOS_DB',
  dbVersion: 2,
  _db: null,

  async init() {
    if (this._db) return this._db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // 1. Products Store
        if (!db.objectStoreNames.contains('products')) {
          const productStore = db.createObjectStore('products', { keyPath: 'id', autoIncrement: true });
          productStore.createIndex('barcode', 'barcode', { unique: false });
          productStore.createIndex('code', 'code', { unique: false });
          productStore.createIndex('name', 'name', { unique: false });
          productStore.createIndex('category', 'category', { unique: false });
          productStore.createIndex('stock', 'stock', { unique: false });
          productStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }

        // 2. Transactions Store
        if (!db.objectStoreNames.contains('transactions')) {
          const txStore = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
          txStore.createIndex('invoiceNo', 'invoiceNo', { unique: true });
          txStore.createIndex('date', 'date', { unique: false });
          txStore.createIndex('paymentMethod', 'paymentMethod', { unique: false });
        }

        // 3. Stock Logs Store
        if (!db.objectStoreNames.contains('stock_logs')) {
          const logStore = db.createObjectStore('stock_logs', { keyPath: 'id', autoIncrement: true });
          logStore.createIndex('productId', 'productId', { unique: false });
          logStore.createIndex('date', 'date', { unique: false });
          logStore.createIndex('type', 'type', { unique: false });
        }

        // 4. Settings Store
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }

        // 5. Cash Drawer Sessions (Pembukaan & Penutupan Toko)
        if (!db.objectStoreNames.contains('cash_sessions')) {
          const csStore = db.createObjectStore('cash_sessions', { keyPath: 'id', autoIncrement: true });
          csStore.createIndex('date', 'date', { unique: false });
          csStore.createIndex('status', 'status', { unique: false });
        }

        // 6. Stock Opname (Pengecekan Fisik Barang)
        if (!db.objectStoreNames.contains('stock_opname')) {
          const soStore = db.createObjectStore('stock_opname', { keyPath: 'id', autoIncrement: true });
          soStore.createIndex('date', 'date', { unique: false });
          soStore.createIndex('status', 'status', { unique: false });
        }
      };

      request.onsuccess = (event) => {
        this._db = event.target.result;
        resolve(this._db);
      };

      request.onerror = (event) => {
        console.error('IndexedDB error:', event.target.error);
        reject(event.target.error);
      };
    });
  },

  async getDB() {
    if (!this._db) {
      await this.init();
    }
    return this._db;
  },

  async queueProductSync(products, deletedSyncIds = []) {
    if (typeof SupabaseSync === 'undefined' || !SupabaseSync.isConfigured()) return;
    const updatedProducts = products.filter(Boolean);
    let needsPersist = false;
    updatedProducts.forEach(product => {
      if (!product.syncId) {
        product.syncId = SupabaseSync.createId();
        needsPersist = true;
      }
    });
    if (needsPersist) {
      try {
        const db = await this.getDB();
        const existingProducts = await this.getAllProducts();
        const existingBySyncId = new Map(existingProducts.filter(product => product.syncId).map(product => [product.syncId, product]));
        updatedProducts.forEach(product => {
          if (product.id === undefined && existingBySyncId.has(product.syncId)) {
            product.id = existingBySyncId.get(product.syncId).id;
          }
        });
        const tx = db.transaction('products', 'readwrite');
        const store = tx.objectStore('products');
        updatedProducts.filter(product => product.id !== undefined).forEach(product => store.put(product));
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('Gagal menyimpan ID sinkronisasi produk.'));
        });
      } catch (error) {
        SupabaseSync.setStatus('offline', `Gagal menyiapkan produk untuk sinkronisasi: ${error.message}`);
        console.error('Gagal menyimpan ID sinkronisasi produk:', error);
        return;
      }
    }
    try {
      SupabaseSync.queueProducts(updatedProducts, deletedSyncIds);
    } catch (error) {
      SupabaseSync.setStatus('offline', `Gagal menambahkan perubahan ke antrean: ${error.message}`);
      console.error('Gagal mengantrekan perubahan Supabase:', error);
    }
  },

  // -------------------------------------------------------------
  // PRODUCTS METHODS
  // -------------------------------------------------------------

  async validateProductIdentity(product, excludeId = null) {
    const barcode = (product.barcode || '').trim();
    const code = (product.code || '').trim();

    if (!barcode && !code) {
      throw new Error('Produk wajib memiliki Barcode ATAU Kode Barang Internal!');
    }

    const all = await this.getAllProducts();

    if (barcode) {
      const duplicateBarcode = all.find(p => 
        p.id !== excludeId && (p.barcode || '').trim().toLowerCase() === barcode.toLowerCase()
      );
      if (duplicateBarcode) {
        throw new Error(`Barcode "${barcode}" sudah digunakan oleh produk "${duplicateBarcode.name}"!`);
      }
    }

    if (code) {
      const duplicateCode = all.find(p => 
        p.id !== excludeId && (p.code || '').trim().toLowerCase() === code.toLowerCase()
      );
      if (duplicateCode) {
        throw new Error(`Kode Internal "${code}" sudah digunakan oleh produk "${duplicateCode.name}"!`);
      }
    }

    return { barcode, code };
  },

  async getAllProducts() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('products', 'readonly');
      const store = tx.objectStore('products');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  },

  async getProductById(id) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('products', 'readonly');
      const store = tx.objectStore('products');
      const request = store.get(Number(id));
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  },

  async findProductByBarcodeOrCode(term) {
    if (!term) return null;
    const clean = term.trim().toLowerCase();
    const all = await this.getAllProducts();
    return all.find(p => 
      (p.barcode && p.barcode.trim().toLowerCase() === clean) ||
      (p.code && p.code.trim().toLowerCase() === clean)
    ) || null;
  },

  async addProduct(product) {
    const validated = await this.validateProductIdentity(product);
    const db = await this.getDB();
    const now = new Date().toISOString();
    const minStock = Math.max(0, product.minStock === undefined ? 5 : Number(product.minStock) || 0);

    const record = {
      barcode: validated.barcode,
      code: validated.code,
      name: (product.name || '').trim(),
      category: (product.category || 'Umum').trim(),
      unit: (product.unit || 'Pcs').trim(),
      buyPrice: Number(product.buyPrice) || 0,
      sellPrice: Number(product.sellPrice) || 0,
      wholesaleSellPrice: Math.max(0, Number(product.wholesaleSellPrice) || 0),
      wholesaleMinQty: Math.max(1, Math.floor(Number(product.wholesaleMinQty) || 1)),
      stock: Number(product.stock) || 0,
      minStock,
      wholesaleStock: Math.max(0, Math.floor(Number(product.wholesaleStock) || 0)),
      wholesaleUnit: (product.wholesaleUnit || '').trim() || 'Grosir',
      wholesaleUnitQty: Math.max(1, Math.floor(Number(product.wholesaleUnitQty) || 1)),
      retailTargetStock: Math.max(minStock + 1, Number(product.retailTargetStock) || minStock + 1),
      syncId: typeof SupabaseSync !== 'undefined' ? SupabaseSync.createId() : undefined,
      createdAt: now,
      updatedAt: now
    };

    if (!record.name) {
      throw new Error('Nama produk tidak boleh kosong!');
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'stock_logs'], 'readwrite');
      const pStore = tx.objectStore('products');
      const lStore = tx.objectStore('stock_logs');

      const addReq = pStore.add(record);
      addReq.onsuccess = (e) => {
        const newId = e.target.result;
        record.id = newId;

        // Log initial stock if > 0
        if (record.stock > 0) {
          lStore.add({
            productId: newId,
            productName: record.name,
            type: 'INITIAL',
            qtyChange: record.stock,
            stockBefore: 0,
            stockAfter: record.stock,
            reference: 'Stok Awal Produk Baru',
            date: now
          });
        }
        if (record.wholesaleStock > 0) {
          lStore.add({
            productId: newId,
            productName: record.name,
            type: 'INITIAL',
            stockType: 'WHOLESALE',
            qtyChange: record.wholesaleStock,
            stockBefore: 0,
            stockAfter: record.wholesaleStock,
            unit: record.wholesaleUnit,
            reference: 'Stok Grosir Awal Produk Baru',
            date: now
          });
        }
      };

      tx.oncomplete = () => {
        this.queueProductSync([record]);
        resolve(record);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async updateProduct(id, updates) {
    id = Number(id);
    const existing = await this.getProductById(id);
    if (!existing) {
      throw new Error(`Produk dengan ID ${id} tidak ditemukan!`);
    }

    const merged = { ...existing, ...updates };
    const validated = await this.validateProductIdentity(merged, id);
    const now = new Date().toISOString();
    const minStock = updates.minStock !== undefined
      ? Math.max(0, Number(updates.minStock) || 0)
      : Math.max(0, Number(existing.minStock) || 5);

    const record = {
      ...merged,
      id: id,
      syncId: existing.syncId || (typeof SupabaseSync !== 'undefined' ? SupabaseSync.createId() : undefined),
      barcode: validated.barcode,
      code: validated.code,
      name: (updates.name !== undefined ? updates.name : existing.name).trim(),
      category: (updates.category !== undefined ? updates.category : existing.category).trim(),
      unit: (updates.unit !== undefined ? updates.unit : existing.unit).trim(),
      buyPrice: updates.buyPrice !== undefined ? Number(updates.buyPrice) : existing.buyPrice,
      sellPrice: updates.sellPrice !== undefined ? Number(updates.sellPrice) : existing.sellPrice,
      wholesaleSellPrice: updates.wholesaleSellPrice !== undefined
        ? Math.max(0, Number(updates.wholesaleSellPrice) || 0)
        : Number(existing.wholesaleSellPrice) || 0,
      wholesaleMinQty: updates.wholesaleMinQty !== undefined
        ? Math.max(1, Math.floor(Number(updates.wholesaleMinQty) || 1))
        : Math.max(1, Math.floor(Number(existing.wholesaleMinQty) || 1)),
      stock: updates.stock !== undefined ? Number(updates.stock) : existing.stock,
      minStock,
      wholesaleStock: updates.wholesaleStock !== undefined
        ? Math.max(0, Math.floor(Number(updates.wholesaleStock) || 0))
        : Number(existing.wholesaleStock) || 0,
      wholesaleUnit: updates.wholesaleUnit !== undefined
        ? (updates.wholesaleUnit || '').trim() || 'Grosir'
        : existing.wholesaleUnit || 'Grosir',
      wholesaleUnitQty: updates.wholesaleUnitQty !== undefined
        ? Math.max(1, Math.floor(Number(updates.wholesaleUnitQty) || 1))
        : Math.max(1, Math.floor(Number(existing.wholesaleUnitQty) || 1)),
      retailTargetStock: updates.retailTargetStock !== undefined
        ? Math.max(minStock + 1, Number(updates.retailTargetStock) || minStock + 1)
        : Math.max(minStock + 1, Number(existing.retailTargetStock) || minStock + 1),
      updatedAt: now
    };

    if (!record.name) {
      throw new Error('Nama produk tidak boleh kosong!');
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'stock_logs'], 'readwrite');
      const pStore = tx.objectStore('products');
      const lStore = tx.objectStore('stock_logs');

      // Check if stock was directly edited
      if (updates.stock !== undefined && record.stock !== (Number(existing.stock) || 0)) {
        const diff = record.stock - (Number(existing.stock) || 0);
        lStore.add({
          productId: id,
          productName: record.name,
          type: 'ADJUSTMENT',
          qtyChange: diff,
          stockBefore: existing.stock,
          stockAfter: record.stock,
          unit: record.unit,
          reference: updates.adjustmentReason || 'Penyesuaian Manual',
          date: now
        });
      }
      if (updates.wholesaleStock !== undefined && record.wholesaleStock !== (Number(existing.wholesaleStock) || 0)) {
        const previousWholesaleStock = Number(existing.wholesaleStock) || 0;
        lStore.add({
          productId: id,
          productName: record.name,
          type: 'ADJUSTMENT',
          stockType: 'WHOLESALE',
          qtyChange: record.wholesaleStock - previousWholesaleStock,
          stockBefore: previousWholesaleStock,
          stockAfter: record.wholesaleStock,
          unit: record.wholesaleUnit,
          reference: updates.adjustmentReason || 'Penyesuaian Stok Grosir Manual',
          date: now
        });
      }

      pStore.put(record);

      tx.oncomplete = () => {
        this.queueProductSync([record]);
        resolve(record);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteProduct(id) {
    id = Number(id);
    const existing = await this.getProductById(id);
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'stock_logs'], 'readwrite');
      tx.objectStore('products').delete(id);
      tx.oncomplete = () => {
        this.queueProductSync([], existing && existing.syncId ? [existing.syncId] : []);
        resolve(true);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  // -------------------------------------------------------------
  // TRANSACTIONS & SALES CHECKOUT (ATOMIC STOCK DEDUCTION)
  // -------------------------------------------------------------

  planRetailStock(product, requestedQty) {
    let retailStock = Math.max(0, Number(product.stock) || 0);
    let wholesaleStock = Math.max(0, Number(product.wholesaleStock) || 0);
    const minStock = Math.max(0, Number(product.minStock) || 0);
    const targetStock = Math.max(minStock + 1, Number(product.retailTargetStock) || minStock + 1);
    const unitsPerWholesale = Math.max(1, Math.floor(Number(product.wholesaleUnitQty) || 1));
    const movements = [];

    const transferToRetail = (target, when) => {
      const packageCount = Math.min(
        wholesaleStock,
        Math.ceil(Math.max(0, target - retailStock) / unitsPerWholesale)
      );
      if (packageCount <= 0) return;

      const retailBefore = retailStock;
      const wholesaleBefore = wholesaleStock;
      retailStock += packageCount * unitsPerWholesale;
      wholesaleStock -= packageCount;
      movements.push({
        qty: packageCount * unitsPerWholesale,
        stockBefore: retailBefore,
        stockAfter: retailStock,
        wholesaleQty: packageCount,
        wholesaleStockBefore: wholesaleBefore,
        wholesaleStockAfter: wholesaleStock,
        when
      });
    };

    if (retailStock <= minStock) transferToRetail(targetStock, 'BEFORE_SALE');
    while (retailStock < requestedQty && wholesaleStock > 0) {
      const previousStock = retailStock;
      transferToRetail(Math.max(targetStock, requestedQty), 'BEFORE_SALE');
      if (retailStock === previousStock) break;
    }

    if (retailStock < requestedQty) {
      return { canFulfill: false, retailStock: product.stock, wholesaleStock: product.wholesaleStock, movements: [] };
    }

    const saleStockBefore = retailStock;
    retailStock -= requestedQty;
    if (retailStock <= minStock) transferToRetail(targetStock, 'AFTER_SALE');

    return { canFulfill: true, retailStock, wholesaleStock, saleStockBefore, movements };
  },

  async createTransaction(orderData) {
    if (typeof SupabaseSync !== 'undefined' && SupabaseSync.session && navigator.onLine) {
      await SupabaseSync.syncNow();
    }
    const db = await this.getDB();
    const now = new Date().toISOString();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['transactions', 'products', 'stock_logs'], 'readwrite');
      const txStore = tx.objectStore('transactions');
      const pStore = tx.objectStore('products');
      const logStore = tx.objectStore('stock_logs');
      let stockValidationComplete = false;
      let stockValidationFailed = false;
      let validationError = null;
      const requestedByProduct = new Map();
      const stockPlans = new Map();

      (orderData.items || []).forEach(item => {
        const productId = Number(item.productId);
        const qty = Math.max(0, Number(item.qty) || 0);
        requestedByProduct.set(productId, (requestedByProduct.get(productId) || 0) + qty);
      });

      const productIds = [...requestedByProduct.keys()];
      let pendingReads = productIds.length;

      if (pendingReads === 0) {
        tx.abort();
        reject(new Error('Keranjang tidak memiliki produk yang valid!'));
        return;
      }

      productIds.forEach(productId => {
        const getReq = pStore.get(productId);
        getReq.onsuccess = () => {
          const prod = getReq.result;
          const requestedQty = requestedByProduct.get(productId);
          if (!prod) {
            stockValidationFailed = true;
            validationError = `Produk dengan ID ${productId} tidak ditemukan!`;
          } else if (requestedQty <= 0) {
            stockValidationFailed = true;
            validationError = `Jumlah produk "${prod.name}" tidak valid!`;
          } else {
            const plan = this.planRetailStock(prod, requestedQty);
            if (!plan.canFulfill) {
              stockValidationFailed = true;
              validationError = `Stok "${prod.name}" tidak cukup. Eceran tersisa ${Number(prod.stock) || 0}, grosir tersisa ${Number(prod.wholesaleStock) || 0}!`;
            } else {
              stockPlans.set(productId, { product: prod, requestedQty, ...plan });
            }
          }

          pendingReads--;
          if (pendingReads === 0) {
            stockValidationComplete = true;
            if (stockValidationFailed) {
              tx.abort();
            } else {
              processCheckout();
            }
          }
        };
        getReq.onerror = () => {
          pendingReads--;
          stockValidationFailed = true;
          validationError = 'Gagal memeriksa stok produk!';
          if (pendingReads === 0) tx.abort();
        };
      });

      let record = null;

      const processCheckout = () => {
        if (stockValidationFailed) return;

        // Generate Invoice Number: INV-YYYYMMDD-XXXX
        const datePart = now.slice(0, 10).replace(/-/g, '');
        const randomSuffix = Math.floor(1000 + Math.random() * 9000);
        const invoiceNo = `INV-${datePart}-${randomSuffix}`;

        let subtotal = 0;
        let totalBuyPrice = 0;
        const orderItems = [];

        (orderData.items || []).forEach(item => {
          const qty = Math.max(1, Number(item.qty) || 1);
          const buyPrice = Number(item.buyPrice) || 0;
          const sellPrice = Number(item.sellPrice) || 0;
          const discount = Number(item.discount) || 0;
          const lineTotal = item.subtotal !== undefined
            ? Math.max(0, Number(item.subtotal) || 0)
            : Math.max(0, (sellPrice * qty) - discount);

          subtotal += lineTotal;
          totalBuyPrice += (buyPrice * qty);

          orderItems.push({
            productId: item.productId,
            barcode: item.barcode || '',
            code: item.code || '',
            name: item.name,
            unit: item.unit || 'Pcs',
            buyPrice: buyPrice,
            sellPrice: sellPrice,
            wholesaleSellPrice: Number(item.wholesaleSellPrice) || 0,
            wholesalePackages: Number(item.wholesalePackages) || 0,
            wholesaleUnit: item.wholesaleUnit || 'Grosir',
            wholesaleUnitQty: Math.max(1, Math.floor(Number(item.wholesaleUnitQty) || 1)),
            retailQty: item.retailQty === undefined ? qty : Number(item.retailQty) || 0,
            wholesaleSubtotal: Number(item.wholesaleSubtotal) || 0,
            retailSubtotal: item.retailSubtotal === undefined
              ? (sellPrice * qty)
              : Number(item.retailSubtotal) || 0,
            qty: qty,
            discount: discount,
            subtotal: lineTotal
          });

        });

        stockPlans.forEach((plan, productId) => {
          const prod = plan.product;

          const addTransferLog = (movement) => {
            logStore.add({
              productId,
              productName: prod.name,
              type: 'TRANSFER',
              stockType: 'RETAIL',
              qtyChange: movement.qty,
              stockBefore: movement.stockBefore,
              stockAfter: movement.stockAfter,
              wholesaleQtyChange: -movement.wholesaleQty,
              wholesaleStockBefore: movement.wholesaleStockBefore,
              wholesaleStockAfter: movement.wholesaleStockAfter,
              unit: prod.unit || 'Pcs',
              wholesaleUnit: prod.wholesaleUnit || 'Grosir',
              reference: `Otomatis Grosir ke Eceran - ${invoiceNo}`,
              date: now
            });
          };

          plan.movements.filter(movement => movement.when === 'BEFORE_SALE').forEach(addTransferLog);

          prod.stock = plan.retailStock;
          prod.wholesaleStock = plan.wholesaleStock;
          prod.updatedAt = now;
          pStore.put(prod);

          logStore.add({
            productId,
            productName: prod.name,
            type: 'SALE',
            stockType: 'RETAIL',
            qtyChange: -plan.requestedQty,
            stockBefore: plan.saleStockBefore,
            stockAfter: plan.saleStockBefore - plan.requestedQty,
            unit: prod.unit || 'Pcs',
            reference: invoiceNo,
            date: now
          });

          plan.movements.filter(movement => movement.when === 'AFTER_SALE').forEach(addTransferLog);
        });

        const orderDiscount = Number(orderData.discount) || 0;
        const grandTotal = Math.max(0, subtotal - orderDiscount);
        const amountPaid = Number(orderData.amountPaid) || grandTotal;
        const change = Math.max(0, amountPaid - grandTotal);
        const grossProfit = grandTotal - totalBuyPrice;

        record = {
          invoiceNo: invoiceNo,
          date: now,
          items: orderItems,
          itemCount: orderItems.length,
          totalQty: orderItems.reduce((acc, it) => acc + it.qty, 0),
          subtotal: subtotal,
          discount: orderDiscount,
          grandTotal: grandTotal,
          totalBuyPrice: totalBuyPrice,
          grossProfit: grossProfit,
          paymentMethod: orderData.paymentMethod || 'Tunai',
          amountPaid: amountPaid,
          change: change,
          note: (orderData.note || '').trim(),
          cashier: orderData.cashier || 'Kasir'
        };

        const addReq = txStore.add(record);
        addReq.onsuccess = (e) => {
          record.id = e.target.result;
        };
      };

      tx.oncomplete = () => {
        this.queueProductSync([...stockPlans.values()].map(plan => plan.product));
        resolve(record);
      };
      tx.onabort = () => reject(new Error(validationError || 'Transaksi dibatalkan!'));
      tx.onerror = () => reject(tx.error || new Error(validationError || 'Gagal menyimpan transaksi!'));
    });
  },

  async getAllTransactions(limit = 2000) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('transactions', 'readonly');
      const store = tx.objectStore('transactions');
      const request = store.getAll();
      request.onsuccess = () => {
        const results = request.result || [];
        // Sort newest first
        results.sort((a, b) => new Date(b.date) - new Date(a.date));
        resolve(results.slice(0, limit));
      };
      request.onerror = () => reject(request.error);
    });
  },

  async getTransactionById(id) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('transactions', 'readonly');
      const store = tx.objectStore('transactions');
      const request = store.get(Number(id));
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  },

  // -------------------------------------------------------------
  // RESTOCK / BARANG MASUK (ATOMIC STOCK INCREMENT)
  // -------------------------------------------------------------

  async processRestock(restockBatch) {
    // Items use retail units unless stockType is WHOLESALE.
    const db = await this.getDB();
    const now = new Date().toISOString();
    const changedProducts = [];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'stock_logs'], 'readwrite');
      const pStore = tx.objectStore('products');
      const logStore = tx.objectStore('stock_logs');

      const reference = restockBatch.invoiceNote 
        ? `Barang Masuk (${restockBatch.invoiceNote})` 
        : `Barang Masuk / Restock`;

      restockBatch.items.forEach(item => {
        const qty = item.stockType === 'WHOLESALE'
          ? Math.floor(Number(item.qty) || 0)
          : Number(item.qty) || 0;
        if (qty <= 0) return;
        const stockType = item.stockType === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';

        const getReq = pStore.get(Number(item.productId));
        getReq.onsuccess = () => {
          const prod = getReq.result;
          if (prod) {
            const stockField = stockType === 'WHOLESALE' ? 'wholesaleStock' : 'stock';
            const stockBefore = Number(prod[stockField]) || 0;
            const stockAfter = stockBefore + qty;
            prod[stockField] = stockAfter;
            if (!prod.syncId && typeof SupabaseSync !== 'undefined') prod.syncId = SupabaseSync.createId();
            if (item.buyPrice && Number(item.buyPrice) > 0) {
              prod.buyPrice = Number(item.buyPrice);
            }
            prod.updatedAt = now;
            pStore.put(prod);
            changedProducts.push(prod);

            logStore.add({
              productId: prod.id,
              productName: prod.name,
              type: 'RESTOCK',
              stockType,
              qtyChange: qty,
              stockBefore: stockBefore,
              stockAfter: stockAfter,
              unit: stockType === 'WHOLESALE' ? (prod.wholesaleUnit || 'Grosir') : (prod.unit || 'Pcs'),
              buyPrice: Number(item.buyPrice) || Number(prod.buyPrice) || 0,
              totalCost: qty * (stockType === 'WHOLESALE'
                ? (Number(prod.wholesaleUnitQty) || 1)
                : 1) * (Number(item.buyPrice) || Number(prod.buyPrice) || 0),
              reference: reference + (restockBatch.supplier ? ` - ${restockBatch.supplier}` : ''),
              date: now
            });
          }
        };
      });

      tx.oncomplete = () => {
        this.queueProductSync(changedProducts);
        resolve(true);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  // -------------------------------------------------------------
  // STOCK LOGS
  // -------------------------------------------------------------

  async getStockLogs(limit = 100, productId = null) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('stock_logs', 'readonly');
      const store = tx.objectStore('stock_logs');
      const req = store.getAll();
      req.onsuccess = () => {
        let results = req.result || [];
        if (productId) {
          results = results.filter(l => l.productId === Number(productId));
        }
        results.sort((a, b) => new Date(b.date) - new Date(a.date));
        resolve(results.slice(0, limit));
      };
      req.onerror = () => reject(req.error);
    });
  },

  // -------------------------------------------------------------
  // BATCH IMPORT EXCEL (RULES: NEW ADDED, EXISTING RECOGNIZED BY
  // BARCODE/CODE, MASTER UPDATE NEVER OVERWRITES RUNNING STOCK!)
  // -------------------------------------------------------------

  async batchImportProducts(rows) {
    const db = await this.getDB();
    const existingProducts = await this.getAllProducts();
    const now = new Date().toISOString();

    const barcodeMap = new Map();
    const codeMap = new Map();
    existingProducts.forEach(p => {
      if (p.barcode) barcodeMap.set(p.barcode.trim().toLowerCase(), p);
      if (p.code) codeMap.set(p.code.trim().toLowerCase(), p);
    });

    const report = {
      totalRows: rows.length,
      added: 0,
      updated: 0,
      skipped: 0,
      errors: []
    };

    const toInsert = [];
    const toUpdate = [];

    // Track duplicates inside the excel file itself
    const seenBarcodesInFile = new Set();
    const seenCodesInFile = new Set();

    rows.forEach((row, index) => {
      const rowNum = index + 2; // considering header as row 1
      const barcode = (row.barcode || '').toString().trim();
      const code = (row.code || '').toString().trim();
      const name = (row.name || '').toString().trim();

      // Rule: Must have Barcode OR Code
      if (!barcode && !code) {
        report.skipped++;
        report.errors.push({
          row: rowNum,
          name: name || '(Tanpa Nama)',
          reason: 'Ditolak: Wajib memiliki Barcode atau Kode Internal.'
        });
        return;
      }

      // Check intra-file duplicates
      if (barcode) {
        const lowerBar = barcode.toLowerCase();
        if (seenBarcodesInFile.has(lowerBar)) {
          report.skipped++;
          report.errors.push({
            row: rowNum,
            name: name,
            reason: `Ditolak: Barcode ganda "${barcode}" di dalam file Excel.`
          });
          return;
        }
        seenBarcodesInFile.add(lowerBar);
      }

      if (code) {
        const lowerCode = code.toLowerCase();
        if (seenCodesInFile.has(lowerCode)) {
          report.skipped++;
          report.errors.push({
            row: rowNum,
            name: name,
            reason: `Ditolak: Kode Internal ganda "${code}" di dalam file Excel.`
          });
          return;
        }
        seenCodesInFile.add(lowerCode);
      }

      // Check if matches existing product
      let existing = null;
      const barcodeMatch = barcode && barcodeMap.has(barcode.toLowerCase())
        ? barcodeMap.get(barcode.toLowerCase())
        : null;
      const codeMatch = code && codeMap.has(code.toLowerCase())
        ? codeMap.get(code.toLowerCase())
        : null;

      if (barcodeMatch && codeMatch && barcodeMatch.id !== codeMatch.id) {
        report.skipped++;
        report.errors.push({
          row: rowNum,
          name,
          reason: 'Ditolak: Barcode dan Kode Internal cocok dengan dua produk berbeda.'
        });
        return;
      }

      existing = barcodeMatch || codeMatch;

      const buyPrice = Math.max(0, Number(row.buyPrice) || 0);
      const sellPrice = Math.max(0, Number(row.sellPrice) || 0);
      const wholesaleSellPrice = row.wholesaleSellPrice === null || row.wholesaleSellPrice === undefined
        ? null
        : Math.max(0, Number(row.wholesaleSellPrice) || 0);
      const wholesaleMinQty = row.wholesaleMinQty === null || row.wholesaleMinQty === undefined
        ? null
        : Math.max(1, Math.floor(Number(row.wholesaleMinQty) || 1));
      const minStock = row.minStock === null || row.minStock === undefined
        ? 5
        : Math.max(0, Number(row.minStock) || 0);
      const category = (row.category || 'Umum').toString().trim();
      const unit = (row.unit || 'Pcs').toString().trim();

      if (existing) {
        // UPDATE EXISTING: CRITICAL RULE - DO NOT OVERWRITE RUNNING STOCK!
        toUpdate.push({
          ...existing,
          barcode: barcode || existing.barcode,
          code: code || existing.code,
          name: name || existing.name,
          category: category || existing.category,
          unit: unit || existing.unit,
          buyPrice: buyPrice > 0 ? buyPrice : existing.buyPrice,
          sellPrice: sellPrice > 0 ? sellPrice : existing.sellPrice,
          wholesaleSellPrice: wholesaleSellPrice !== null
            ? wholesaleSellPrice
            : Number(existing.wholesaleSellPrice) || 0,
          wholesaleMinQty: wholesaleMinQty || existing.wholesaleMinQty || 1,
          minStock,
          wholesaleUnit: row.wholesaleUnit || existing.wholesaleUnit || 'Grosir',
          wholesaleUnitQty: row.wholesaleUnitQty || existing.wholesaleUnitQty || 1,
          retailTargetStock: row.retailTargetStock || existing.retailTargetStock || (minStock + 1),
          // KEEP EXISTING RUNNING STOCK!
          stock: existing.stock,
          wholesaleStock: Number(existing.wholesaleStock) || 0,
          updatedAt: now
        });
        report.updated++;
      } else {
        // NEW PRODUCT: ADD TO DATABASE, USE INITIAL STOCK
        const initialStock = Math.max(0, Number(row.stock) || 0);
        toInsert.push({
          syncId: typeof SupabaseSync !== 'undefined' ? SupabaseSync.createId() : undefined,
          barcode: barcode,
          code: code,
          name: name || `Produk Baru ${barcode || code}`,
          category: category,
          unit: unit,
          buyPrice: buyPrice,
          sellPrice: sellPrice,
          wholesaleSellPrice: wholesaleSellPrice || 0,
          wholesaleMinQty: wholesaleMinQty || 1,
          stock: initialStock,
          minStock: minStock,
          wholesaleStock: Math.max(0, Math.floor(Number(row.wholesaleStock) || 0)),
          wholesaleUnit: row.wholesaleUnit || 'Grosir',
          wholesaleUnitQty: Math.max(1, Math.floor(Number(row.wholesaleUnitQty) || 1)),
          retailTargetStock: Math.max(minStock + 1, Number(row.retailTargetStock) || minStock + 1),
          createdAt: now,
          updatedAt: now
        });
        report.added++;
      }
    });

    // Execute in IndexedDB transaction
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'stock_logs'], 'readwrite');
      const pStore = tx.objectStore('products');
      const logStore = tx.objectStore('stock_logs');

      toUpdate.forEach(item => {
        pStore.put(item);
      });

      toInsert.forEach(item => {
        const addReq = pStore.add(item);
        addReq.onsuccess = (e) => {
          const newId = e.target.result;
          item.id = newId;
          if (item.stock > 0) {
            logStore.add({
              productId: newId,
              productName: item.name,
              type: 'INITIAL',
              qtyChange: item.stock,
              stockBefore: 0,
              stockAfter: item.stock,
              reference: 'Import Excel - Produk Baru',
              date: now
            });
          }
          if (item.wholesaleStock > 0) {
            logStore.add({
              productId: newId,
              productName: item.name,
              type: 'INITIAL',
              stockType: 'WHOLESALE',
              qtyChange: item.wholesaleStock,
              stockBefore: 0,
              stockAfter: item.wholesaleStock,
              unit: item.wholesaleUnit,
              reference: 'Import Excel - Stok Grosir Awal',
              date: now
            });
          }
        };
      });

      tx.oncomplete = () => {
        this.queueProductSync([...toUpdate, ...toInsert]);
        resolve(report);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  // -------------------------------------------------------------
  // SETTINGS (STORE INFO, PRINTER WIDTH, ETC.)
  // -------------------------------------------------------------

  async getSetting(key, defaultValue = null) {
    const db = await this.getDB();
    return new Promise((resolve) => {
      const tx = db.transaction('settings', 'readonly');
      const store = tx.objectStore('settings');
      const req = store.get(key);
      req.onsuccess = () => {
        resolve(req.result ? req.result.value : defaultValue);
      };
      req.onerror = () => resolve(defaultValue);
    });
  },

  async saveSetting(key, value) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      store.put({ key, value, updatedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  },

  // -------------------------------------------------------------
  // BACKUP & RESTORE ENTIRE DATABASE (JSON)
  // -------------------------------------------------------------

  async exportEntireDatabase() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'transactions', 'stock_logs', 'settings'], 'readonly');
      const dump = {
        app: 'KelontongPOS',
        version: '1.0.0',
        exportedAt: new Date().toISOString(),
        data: {}
      };

      const pReq = tx.objectStore('products').getAll();
      const tReq = tx.objectStore('transactions').getAll();
      const lReq = tx.objectStore('stock_logs').getAll();
      const sReq = tx.objectStore('settings').getAll();

      pReq.onsuccess = () => dump.data.products = pReq.result || [];
      tReq.onsuccess = () => dump.data.transactions = tReq.result || [];
      lReq.onsuccess = () => dump.data.stock_logs = lReq.result || [];
      sReq.onsuccess = () => dump.data.settings = sReq.result || [];

      tx.oncomplete = () => resolve(dump);
      tx.onerror = () => reject(tx.error);
    });
  },

  async restoreEntireDatabase(backupJson, mode = 'replace') {
    if (!backupJson || !backupJson.data || !Array.isArray(backupJson.data.products)) {
      throw new Error('Format file backup JSON tidak valid!');
    }

    const restoredProducts = backupJson.data.products || [];
    const syncConfigured = typeof SupabaseSync !== 'undefined' && SupabaseSync.isConfigured();
    if (syncConfigured) {
      restoredProducts.forEach(product => {
        if (!product.syncId) product.syncId = SupabaseSync.createId();
      });
    }
    const previousProducts = mode === 'replace' ? await this.getAllProducts() : [];
    const previousSyncConfig = mode === 'replace' ? await this.getSetting('supabase_config', null) : null;
    const restoredSyncIds = new Set(restoredProducts.map(product => product.syncId).filter(Boolean));
    const deletedSyncIds = previousProducts
      .map(product => product.syncId)
      .filter(syncId => syncId && !restoredSyncIds.has(syncId));
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'transactions', 'stock_logs', 'settings'], 'readwrite');
      const pStore = tx.objectStore('products');
      const tStore = tx.objectStore('transactions');
      const lStore = tx.objectStore('stock_logs');
      const sStore = tx.objectStore('settings');

      if (mode === 'replace') {
        pStore.clear();
        tStore.clear();
        lStore.clear();
        sStore.clear();

        (backupJson.data.products || []).forEach(item => pStore.add(item));
        (backupJson.data.transactions || []).forEach(item => tStore.add(item));
        (backupJson.data.stock_logs || []).forEach(item => lStore.add(item));
        (backupJson.data.settings || []).forEach(item => sStore.add(item));
        if (previousSyncConfig) {
          sStore.put({ key: 'supabase_config', value: previousSyncConfig, updatedAt: new Date().toISOString() });
        }
      } else {
        // Merge mode
        (backupJson.data.products || []).forEach(item => pStore.put(item));
        (backupJson.data.transactions || []).forEach(item => tStore.put(item));
        (backupJson.data.stock_logs || []).forEach(item => lStore.put(item));
        (backupJson.data.settings || []).forEach(item => sStore.put(item));
      }

      tx.oncomplete = () => {
        this.queueProductSync(restoredProducts, deletedSyncIds);
        resolve(true);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async clearAllData() {
    const existingProducts = await this.getAllProducts();
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['products', 'transactions', 'stock_logs'], 'readwrite');
      tx.objectStore('products').clear();
      tx.objectStore('transactions').clear();
      tx.objectStore('stock_logs').clear();
      tx.oncomplete = () => {
        this.queueProductSync([], existingProducts.map(product => product.syncId).filter(Boolean));
        resolve(true);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  // -------------------------------------------------------------
  // CASH DRAWER SESSIONS (PEMBUKAAN & PENUTUPAN TOKO)
  // -------------------------------------------------------------

  async getActiveCashSession() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cash_sessions', 'readonly');
      const store = tx.objectStore('cash_sessions');
      const idx = store.index('status');
      const req = idx.getAll('open');
      req.onsuccess = () => {
        const results = req.result || [];
        // Return the most recently opened session
        results.sort((a, b) => new Date(b.openedAt) - new Date(a.openedAt));
        resolve(results[0] || null);
      };
      req.onerror = () => reject(req.error);
    });
  },

  async openCashSession(data) {
    // data: { openingCash, openedBy, note }
    const db = await this.getDB();
    const now = new Date().toISOString();
    const record = {
      date: now.slice(0, 10),
      openedAt: now,
      openingCash: Number(data.openingCash) || 0,
      openedBy: data.openedBy || 'Kasir',
      note: data.note || '',
      status: 'open',
      closedAt: null,
      closingCash: null,
      closedBy: null,
      closeNote: '',
      expectedCash: null,
      cashDifference: null
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cash_sessions', 'readwrite');
      const store = tx.objectStore('cash_sessions');
      const req = store.add(record);
      req.onsuccess = (e) => { record.id = e.target.result; };
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  },

  async closeCashSession(sessionId, data) {
    // data: { closingCash, closedBy, closeNote, expectedCash }
    const db = await this.getDB();
    const now = new Date().toISOString();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cash_sessions', 'readwrite');
      const store = tx.objectStore('cash_sessions');
      const getReq = store.get(Number(sessionId));
      getReq.onsuccess = () => {
        const session = getReq.result;
        if (!session) { tx.abort(); reject(new Error('Sesi kasir tidak ditemukan!')); return; }
        const closingCash = Number(data.closingCash) || 0;
        const expectedCash = Number(data.expectedCash) || 0;
        const updated = {
          ...session,
          status: 'closed',
          closedAt: now,
          closingCash,
          closedBy: data.closedBy || 'Kasir',
          closeNote: data.closeNote || '',
          expectedCash,
          cashDifference: closingCash - expectedCash
        };
        store.put(updated);
        tx.oncomplete = () => resolve(updated);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async getAllCashSessions(limit = 100) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cash_sessions', 'readonly');
      const req = tx.objectStore('cash_sessions').getAll();
      req.onsuccess = () => {
        const results = (req.result || []).sort((a, b) => new Date(b.openedAt) - new Date(a.openedAt));
        resolve(results.slice(0, limit));
      };
      req.onerror = () => reject(req.error);
    });
  },

  async getTransactionsByDateRange(startDate, endDate) {
    const all = await this.getAllTransactions(10000);
    return all.filter(t => {
      const d = t.date.slice(0, 10);
      return d >= startDate && d <= endDate;
    });
  },

  // -------------------------------------------------------------
  // STOCK OPNAME (PENGECEKAN FISIK BARANG)
  // -------------------------------------------------------------

  async createStockOpname(data) {
    // data: { name, note, items: [{productId, productName, barcode, code, systemStock, physicalStock}] }
    const db = await this.getDB();
    const now = new Date().toISOString();
    const record = {
      date: now.slice(0, 10),
      createdAt: now,
      name: data.name || `Opname ${now.slice(0, 10)}`,
      note: data.note || '',
      status: data.status || 'draft', // draft | completed
      items: data.items || [],
      createdBy: data.createdBy || 'Kasir'
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction('stock_opname', 'readwrite');
      const req = tx.objectStore('stock_opname').add(record);
      req.onsuccess = (e) => { record.id = e.target.result; };
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  },

  async updateStockOpname(id, updates) {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('stock_opname', 'readwrite');
      const store = tx.objectStore('stock_opname');
      const getReq = store.get(Number(id));
      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) { tx.abort(); reject(new Error('Data opname tidak ditemukan!')); return; }
        const updated = { ...existing, ...updates };
        store.put(updated);
        tx.oncomplete = () => resolve(updated);
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async getAllStockOpname() {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction('stock_opname', 'readonly').objectStore('stock_opname').getAll();
      req.onsuccess = () => {
        resolve((req.result || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
      };
      req.onerror = () => reject(req.error);
    });
  },

  async applyStockOpnameAdjustments(opnameId) {
    // Apply physical count differences back to product stock
    const db = await this.getDB();
    return new Promise(async (resolve, reject) => {
      const opnameStore = db.transaction('stock_opname', 'readonly').objectStore('stock_opname');
      const getReq = opnameStore.get(Number(opnameId));
      getReq.onsuccess = async () => {
        const opname = getReq.result;
        if (!opname) { reject(new Error('Data opname tidak ditemukan!')); return; }

        const now = new Date().toISOString();
        const changedProducts = [];
        const tx2 = db.transaction(['products', 'stock_logs', 'stock_opname'], 'readwrite');
        const pStore = tx2.objectStore('products');
        const lStore = tx2.objectStore('stock_logs');
        const oStore = tx2.objectStore('stock_opname');

        opname.items.forEach(item => {
          if (item.physicalStock === null || item.physicalStock === undefined) return;
          const diff = item.physicalStock - item.systemStock;
          if (diff === 0) return;

          const getP = pStore.get(Number(item.productId));
          getP.onsuccess = () => {
            const prod = getP.result;
            if (!prod) return;
            const stockBefore = prod.stock;
            prod.stock = item.physicalStock;
            if (!prod.syncId && typeof SupabaseSync !== 'undefined') prod.syncId = SupabaseSync.createId();
            prod.updatedAt = now;
            pStore.put(prod);
            changedProducts.push(prod);
            lStore.add({
              productId: prod.id,
              productName: prod.name,
              type: 'ADJUSTMENT',
              qtyChange: diff,
              stockBefore,
              stockAfter: item.physicalStock,
              reference: `Stock Opname #${opname.id}: ${opname.name}`,
              date: now
            });
          };
        });

        // Mark opname as completed
        opname.status = 'completed';
        opname.completedAt = now;
        oStore.put(opname);

        tx2.oncomplete = () => {
          this.queueProductSync(changedProducts);
          resolve(true);
        };
        tx2.onerror = () => reject(tx2.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  }
};

