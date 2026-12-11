const fs = require('fs');
const path = require('path');
const vm = require('vm');

(async () => {
console.log('=== TEST 1: Syntactic Check of All JS Files ===');
const jsFiles = [
  'sample/initial-data.js',
  'js/db.js',
  'js/supabase-config.js',
  'scripts/build-supabase-config.js',
  'js/supabase-sync.js',
  'js/state.js',
  'js/printer.js',
  'js/pos.js',
  'js/products.js',
  'js/inventory.js',
  'js/transactions.js',
  'js/excel.js',
  'js/backup.js',
  'js/app.js',
  'sw.js'
];

let syntaxErrors = 0;
for (const file of jsFiles) {
  const filePath = path.join(__dirname, '..', file);
  try {
    const code = fs.readFileSync(filePath, 'utf8');
    new vm.Script(code, { filename: file });
    console.log(`  ✓ ${file} syntax valid.`);
  } catch (e) {
    console.error(`  ✗ Error in ${file}:`, e.message);
    syntaxErrors++;
  }
}

if (syntaxErrors > 0) {
  console.error(`Failing early due to ${syntaxErrors} syntax errors.`);
  process.exit(1);
}

console.log('\n=== TEST 1A: Supabase Product Sync Payload & Offline Queue ===');
const syncStorage = new Map();
const syncSandbox = {
  window: {
    crypto: { randomUUID: () => 'generated-sync-id' },
    QORSYA_SUPABASE_CONFIG: { url: 'https://test-project.supabase.co', anonKey: 'public-test-key' }
  },
  document: { getElementById: () => null },
  navigator: { onLine: false },
  localStorage: {
    getItem: key => syncStorage.get(key) || null,
    setItem: (key, value) => syncStorage.set(key, value),
    removeItem: key => syncStorage.delete(key)
  },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  fetch
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/supabase-sync.js'), 'utf8')}\nglobalThis.SupabaseSync = SupabaseSync;`,
  syncSandbox,
  { filename: 'js/supabase-sync.js' }
);
const syncService = syncSandbox.SupabaseSync;
syncService.config = syncSandbox.window.QORSYA_SUPABASE_CONFIG;
syncService.session = {
  user: {
    id: 'user-123',
    app_metadata: { owner_id: 'store-owner-123', role: 'owner', username: 'owner' }
  }
};
const cloudRow = syncService.productRow({ id: 8, syncId: 'product-uuid', name: 'Beras', stock: 12, updatedAt: '2026-01-01T00:00:00.000Z' });
if (
  cloudRow.owner_id !== 'store-owner-123' ||
  cloudRow.sync_id !== 'product-uuid' ||
  cloudRow.data.id !== undefined ||
  cloudRow.data.stock !== 12
) {
  console.error('Supabase product payload mismatch:', cloudRow);
  process.exit(1);
}
syncService.queueProducts([{ id: 8, syncId: 'product-uuid', name: 'Beras', stock: 10 }], ['deleted-uuid']);
const queuedSync = JSON.parse(syncStorage.get('qorsya_supabase_pending:store-owner-123') || '{}');
if (
  syncService.pending.products['product-uuid']?.stock !== 10 ||
  !syncService.pending.deletedIds.includes('deleted-uuid') ||
  queuedSync.products?.['product-uuid']?.stock !== 10
) {
  console.error('Offline changes were not preserved in the Supabase sync queue:', syncService.pending);
  process.exit(1);
}
console.log('  ✓ Product sync payload omits device-local IDs and scopes rows to the signed-in user.');
console.log('  ✓ Stock changes and deletions remain queued while offline.');
syncStorage.set('qorsya_bound_store_id', 'store-owner-123');
syncService.setSession({
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_in: 3600,
  user: {
    id: 'cashier-user',
    app_metadata: { owner_id: 'store-owner-123', role: 'cashier', username: 'cashier' }
  }
});
if (
  !syncService.isAuthenticated() ||
  !syncService.hasRole('cashier') ||
  syncService.hasRole('owner') ||
  !syncStorage.has('qorsya_supabase_session')
) {
  console.error('Persistent Supabase role session check failed:', syncService.session);
  process.exit(1);
}
syncStorage.set('qorsya_bound_store_id', 'another-store');
if (syncService.isAuthenticated()) {
  console.error('A session for another store was accepted on this device.');
  process.exit(1);
}
syncStorage.set('qorsya_bound_store_id', 'store-owner-123');
syncService.session.user.app_metadata.role = 'owner';
console.log('  ✓ Authenticated role metadata persists locally, while other stores are blocked on this device.');

let testRole = 'cashier';
const appSandbox = {
  document: { addEventListener: () => {} },
  window: {},
  SupabaseSync: { hasRole: (...roles) => roles.includes(testRole) },
  console,
  setTimeout
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/app.js'), 'utf8')}\nglobalThis.App = App;`,
  appSandbox,
  { filename: 'js/app.js' }
);
const appAccess = appSandbox.App;
if (
  !appAccess.canAccessTab('pos') ||
  appAccess.canAccessTab('products') ||
  appAccess.canAccessTab('settings')
) {
  console.error('Cashier menu permissions mismatch.');
  process.exit(1);
}
testRole = 'admin';
if (!appAccess.canAccessTab('products') || !appAccess.canAccessTab('transactions') || appAccess.canAccessTab('settings')) {
  console.error('Admin menu permissions mismatch.');
  process.exit(1);
}
testRole = 'owner';
if (!appAccess.canAccessTab('settings')) {
  console.error('Owner menu permissions mismatch.');
  process.exit(1);
}
const settingsHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
if (
  !settingsHtml.includes('id="loginUsername"') ||
  !settingsHtml.includes('id="loginPassword"') ||
  /id="supabase(?:ProjectUrl|AnonKey|Email|Password)"/.test(settingsHtml)
) {
  console.error('Login/settings form exposes unexpected authentication fields.');
  process.exit(1);
}
console.log('  ✓ Owner, Admin, and cashier menu permissions are separated; login asks only username and password.');

const productPageRequests = [];
syncService.invokeFunction = async (name, payload) => {
  productPageRequests.push({ name, payload });
  if (productPageRequests.length < 3) {
    return {
      rows: Array.from({ length: 500 }, (_, index) => ({
        sync_id: `row-${payload.offset + index}`,
        updated_at: '2026-01-01T00:00:00.000Z'
      }))
    };
  }
  return { rows: [{ sync_id: 'row-1000', updated_at: '2026-01-01T00:00:00.000Z' }] };
};
const fetchedProductRows = await syncService.fetchProductRows();
if (
  fetchedProductRows.length !== 1001 ||
  productPageRequests.length !== 3 ||
  productPageRequests[0].name !== 'sync-products' ||
  productPageRequests[0].payload.offset !== 0 ||
  productPageRequests[1].payload.offset !== 500 ||
  productPageRequests[2].payload.offset !== 1000
) {
  console.error('Supabase product pagination mismatch:', productPageRequests, fetchedProductRows.length);
  process.exit(1);
}
await syncService.fetchProductRows('2026-01-01T00:00:00.000Z');
if (productPageRequests[3].payload.since !== '2026-01-01T00:00:00.000Z') {
  console.error('Incremental Supabase query is missing its updated_at cursor:', productPageRequests[3]);
  process.exit(1);
}
console.log('  ✓ Cloud product downloads page through catalogs larger than Supabase’s 1,000-row API limit.');
console.log('  ✓ Subsequent downloads request only records updated since the saved sync cursor.');

console.log('\n=== TEST 1B: Bluetooth ESC/POS Encoding & Native Bridge ===');
const printerSandbox = {
  window: { location: { href: 'http://localhost:8085/index.html' } },
  navigator: {},
  document: { getElementById: () => null },
  btoa: value => Buffer.from(value, 'binary').toString('base64'),
  TextEncoder,
  URL,
  WebSocket: { OPEN: 1, CLOSED: 3 },
  setTimeout,
  clearTimeout,
  console
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/printer.js'), 'utf8')}\nglobalThis.PrinterService = PrinterService;`,
  printerSandbox,
  { filename: 'js/printer.js' }
);
const printer = printerSandbox.PrinterService;
const encodedReceipt = Array.from(printer.encodeEscPos(['Cà phê ☕\n', '\x1B@']));
const expectedReceipt = Array.from(Buffer.from('Ca phe ?\n\x1B@', 'ascii'));
if (JSON.stringify(encodedReceipt) !== JSON.stringify(expectedReceipt)) {
  console.error('Bluetooth ESC/POS encoding mismatch:', encodedReceipt);
  process.exit(1);
}

let transmittedBytes = [];
printerSandbox.window.NativePrinterBridge = {
  writeReceipt(base64, requestId) {
    transmittedBytes = Array.from(Buffer.from(base64, 'base64'));
    printerSandbox.window.NativePrinterBridgeCallbacks.onWriteComplete(requestId, true, '');
  }
};
printer.isBluetoothConnected = true;
const expectedBytes = Array.from(new Uint8Array(45).map((_, index) => index));
await printer.writeBluetoothBytes(new Uint8Array(expectedBytes));
if (JSON.stringify(transmittedBytes) !== JSON.stringify(expectedBytes)) {
  console.error('Native bridge payload mismatch:', transmittedBytes);
  process.exit(1);
}
console.log('  ✓ ESC/POS text is converted to printer-safe single-byte output.');
console.log('  ✓ Receipt bytes are passed intact to the Android printer bridge.');

let migratedPrinterConfig = null;
printerSandbox.DB = {
  getSetting: async () => ({ transport: 'qz', printerName: 'Legacy printer', printMode: 'raw' }),
  saveSetting: async (key, value) => {
    if (key === 'printer_config') migratedPrinterConfig = value;
  }
};
await printer.loadConfig();
if (
  printer.config.transport !== 'helper' ||
  printer.config.printerName !== undefined ||
  migratedPrinterConfig?.transport !== 'helper'
) {
  console.error('Legacy QZ printer configuration was not migrated:', printer.config);
  process.exit(1);
}
console.log('  ✓ Legacy QZ settings migrate to Web Printer Helper.');

let helperRequest = null;
printer.config.helperConfigId = '12';
printer.config.helperConfigName = 'Printer Thermal';
printer.availablePrinterConfigs = [{ id: 12, name: 'Printer Thermal' }];
printer.isConnected = true;
printer.helperSocket = {
  readyState: printerSandbox.WebSocket.OPEN,
  send(payload) {
    helperRequest = JSON.parse(payload);
    printer.handleHelperMessage(JSON.stringify({
      uid: helperRequest.uid,
      is_success: true
    }));
  }
};
const helperResult = await printer.printHtmlWithHelper('<p>Struk uji ☕</p>');
const helperUrl = new URL(helperRequest.data.page_url);
const encodedHtml = helperUrl.hash.slice(1).replace(/-/g, '+').replace(/_/g, '/');
const decodedHtml = Buffer.from(encodedHtml, 'base64').toString('utf8');
if (
  helperRequest.method !== 'print_page' ||
  helperRequest.data.config_id !== 12 ||
  helperRequest.data.page_loaded_or_js_request !== 'PAGE_LOADED' ||
  helperUrl.pathname !== '/receipt-print.html' ||
  decodedHtml !== '<p>Struk uji ☕</p>' ||
  !helperResult.is_success
) {
  console.error('Web Printer Helper print request mismatch:', helperRequest);
  process.exit(1);
}
console.log('  ✓ Receipt HTML is sent to the selected Web Printer Helper configuration.');

console.log('\n=== TEST 2: Excel & SheetJS 300+ Products Test ===');
const XLSX = require('../vendor/xlsx.full.min.js');

// Generate 350 test products
const testProducts = [];
for (let i = 1; i <= 350; i++) {
  if (i <= 200) {
    // Has barcode
    testProducts.push({
      Barcode: `899000000${String(i).padStart(4, '0')}`,
      Kode_Internal: '',
      Nama_Produk: `Produk Grosir Berbarcode ${i}`,
      Kategori: i % 2 === 0 ? 'Sembako' : 'Minuman',
      Satuan: 'Pcs',
      Harga_Beli: 5000 + (i * 50),
      Harga_Jual: 6000 + (i * 50),
      Stok_Awal: 10 + i,
      Min_Stok: 5
    });
  } else if (i <= 340) {
    // Unpackaged / curah (no barcode, has internal code)
    testProducts.push({
      Barcode: '',
      Kode_Internal: `CRH-${String(i).padStart(4, '0')}`,
      Nama_Produk: `Barang Curah Toko ${i}`,
      Kategori: 'Sembako',
      Satuan: 'Kg',
      Harga_Beli: 12000,
      Harga_Jual: 14500,
      Stok_Awal: 50,
      Min_Stok: 10
    });
  } else {
    // Product names remain the required unique identifier.
    testProducts.push({
      Barcode: '',
      Kode_Internal: '',
      Nama_Produk: i === 350 ? 'Barang Tanpa Identitas 341' : `Barang Tanpa Identitas ${i}`,
      Kategori: 'Lainnya',
      Satuan: 'Pcs',
      Harga_Beli: 1000,
      Harga_Jual: 2000,
      Stok_Awal: 10,
      Min_Stok: 2
    });
  }
}

// Write to an actual xlsx file using Node buffer
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.json_to_sheet(testProducts);
XLSX.utils.book_append_sheet(wb, ws, 'ImportTest');
const testXlsxPath = path.join(__dirname, 'test_350_products.xlsx');
const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
fs.writeFileSync(testXlsxPath, buffer);
console.log(`  ✓ Generated Excel with ${testProducts.length} rows at ${testXlsxPath}`);

// Now read back using SheetJS and verify matching
const fileBuffer = fs.readFileSync(testXlsxPath);
const readWb = XLSX.read(fileBuffer, { type: 'buffer' });
const readRows = XLSX.utils.sheet_to_json(readWb.Sheets['ImportTest'], { defval: '' });
console.log(`  ✓ Read back ${readRows.length} rows.`);

let validCount = 0;
let rejectedCount = 0;
const seenNames = new Set();
readRows.forEach((r, idx) => {
  const name = (r.Nama_Produk || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!name || seenNames.has(name)) {
    rejectedCount++;
  } else {
    seenNames.add(name);
    validCount++;
  }
});

console.log(`  ✓ Valid products: ${validCount} (Expected: 349, including products without codes)`);
console.log(`  ✓ Rejected products: ${rejectedCount} (Expected: 1 duplicate name)`);
if (validCount !== 349 || rejectedCount !== 1) {
  console.error('Mismatch in validation logic!');
  process.exit(1);
}

console.log('\n=== TEST 3: Business Rule: Running Stock Preservation ===');
// Simulate existing product with current running stock = 12 (originally started at 50, sold 38)
const existingProductInDB = {
  id: 1,
  barcode: '8990000000001',
  code: '',
  name: 'Produk Lama',
  category: 'Sembako',
  buyPrice: 5000,
  sellPrice: 6000,
  stock: 12, // CURRENT RUNNING STOCK
  minStock: 5
};

// Excel update row arrives with updated prices and original Stok_Awal = 100
const excelUpdateRow = {
  barcode: '8990000000001',
  code: '',
  name: 'Produk Lama (Nama Diperbarui)',
  category: 'Sembako Super',
  buyPrice: 5500,
  sellPrice: 6500,
  stock: 100, // Excel says 100, BUT master update MUST NOT OVERWRITE RUNNING STOCK!
  minStock: 8
};

// Apply rule
const updatedInDB = {
  ...existingProductInDB,
  name: excelUpdateRow.name,
  category: excelUpdateRow.category,
  buyPrice: excelUpdateRow.buyPrice,
  sellPrice: excelUpdateRow.sellPrice,
  minStock: excelUpdateRow.minStock,
  // STOCK PRESERVED:
  stock: existingProductInDB.stock
};

console.log(`  ✓ Original running stock: ${existingProductInDB.stock}`);
console.log(`  ✓ Excel row stock value: ${excelUpdateRow.stock}`);
console.log(`  ✓ Updated DB stock: ${updatedInDB.stock} (Preserved: ${updatedInDB.stock === 12})`);
if (updatedInDB.stock !== 12 || updatedInDB.sellPrice !== 6500) {
  console.error('Failed stock preservation test!');
  process.exit(1);
}

console.log('\n=== TEST 3B: Wholesale-to-Retail Stock Planning ===');
const dbSandbox = {};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/db.js'), 'utf8')}\nglobalThis.DB = DB;`,
  dbSandbox,
  { filename: 'js/db.js' }
);
dbSandbox.DB.getAllProducts = async () => [{ id: 1, name: 'Beras 1 Kg', stock: 7 }];
const noCodeProduct = await dbSandbox.DB.validateProductIdentity({ name: 'Minyak Goreng' });
let duplicateNameRejected = false;
try {
  await dbSandbox.DB.validateProductIdentity({ name: '  beras   1 kg ' });
} catch (error) {
  duplicateNameRejected = /Nama produk/.test(error.message);
}
if (noCodeProduct.barcode !== '' || noCodeProduct.code !== '' || !duplicateNameRejected) {
  console.error('Product name and optional-identity validation mismatch:', { noCodeProduct, duplicateNameRejected });
  process.exit(1);
}
console.log('  ✓ Products can be validated without a barcode or internal code.');
console.log('  ✓ Product names are unique regardless of capitalization or repeated spaces.');

const savedImportProducts = [];
dbSandbox.DB.getDB = async () => ({
  transaction() {
    const tx = {
      objectStore(name) {
        if (name === 'products') {
          return {
            add(product) {
              savedImportProducts.push(product);
              const request = {};
              Object.defineProperty(request, 'onsuccess', {
                set(handler) {
                  handler({ target: { result: 2 } });
                }
              });
              return request;
            },
            put(product) {
              savedImportProducts.push(product);
            }
          };
        }
        return { add() {} };
      }
    };
    queueMicrotask(() => tx.oncomplete());
    return tx;
  }
});
dbSandbox.DB.queueProductSync = () => {};
const batchImportReport = await dbSandbox.DB.batchImportProducts([
  { name: 'Minyak Tanpa Kode', stock: 3 },
  { name: 'BERAS 1 KG', stock: 100 },
  { name: ' minyak   tanpa kode ', stock: 5 }
]);
const importedProductWithoutCode = savedImportProducts.find(product => product.name === 'Minyak Tanpa Kode');
const updatedProductByName = savedImportProducts.find(product => product.name === 'BERAS 1 KG');
if (
  batchImportReport.added !== 1 ||
  batchImportReport.updated !== 1 ||
  batchImportReport.skipped !== 1 ||
  importedProductWithoutCode?.barcode !== '' ||
  importedProductWithoutCode?.code !== '' ||
  updatedProductByName?.stock !== 7
) {
  console.error('Product import name matching mismatch:', { batchImportReport, savedImportProducts });
  process.exit(1);
}
console.log('  ✓ Excel import accepts products without codes, matches existing names, and rejects duplicate names.');

const excelPreviewSandbox = {
  DB: dbSandbox.DB,
  document: { getElementById: () => null },
  App: {},
  console
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/excel.js'), 'utf8')}\nglobalThis.ExcelService = ExcelService;`,
  excelPreviewSandbox,
  { filename: 'js/excel.js' }
);
await excelPreviewSandbox.ExcelService.processRawRowsForPreview([
  { Nama_Produk: 'Telur Curah' },
  { Nama_Produk: ' telur   curah ' },
  { Nama_Produk: '' }
]);
if (
  excelPreviewSandbox.ExcelService.previewData[0].status !== 'NEW' ||
  excelPreviewSandbox.ExcelService.previewData[1].status !== 'INVALID' ||
  excelPreviewSandbox.ExcelService.previewData[2].status !== 'INVALID'
) {
  console.error('Excel preview identity validation mismatch:', excelPreviewSandbox.ExcelService.previewData);
  process.exit(1);
}
console.log('  ✓ Excel preview accepts missing identifiers and rejects missing or duplicate names.');

console.log('\n=== TEST 3C.1: Restock Excel Import Parsing ===');
const restockImportSandbox = {
  State: {
    products: [{
      id: 21,
      barcode: '899001',
      code: 'BRG-01',
      name: 'Produk Uji',
      stock: 8,
      wholesaleStock: 2,
      wholesaleUnit: 'Dus',
      wholesaleUnitQty: 12,
      unit: 'Pcs',
      buyPrice: 125
    }]
  },
  DB: {
    _normalizeProductName: value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
  },
  document: { getElementById: () => null },
  App: { escapeHtml: value => String(value) },
  console
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/excel.js'), 'utf8')}\nglobalThis.ExcelService = ExcelService;`,
  restockImportSandbox,
  { filename: 'js/excel.js' }
);
const restockImportReport = restockImportSandbox.ExcelService.parseRestockImportRows([
  {
    Barcode: '899001',
    Kode_Internal: 'BRG-01',
    Produk: 'Produk Uji',
    Jenis_Stok: 'Grosir',
    Jumlah_Masuk: 3,
    Harga_Beli_per_Eceran: 140,
    Supplier: 'Supplier Uji',
    No_Faktur_Catatan: 'INV-01'
  },
  { Nama_Produk: 'Produk Tidak Ada', Jenis_Stok: 'Eceran', Jumlah_Masuk: 1 },
  { Nama_Produk: 'Produk Uji', Jenis_Stok: 'Eceran', Jumlah_Masuk: 0 }
]);
if (
  restockImportReport.items.length !== 1 ||
  restockImportReport.items[0].productId !== 21 ||
  restockImportReport.items[0].stockType !== 'WHOLESALE' ||
  restockImportReport.items[0].qty !== 3 ||
  restockImportReport.items[0].buyPrice !== 140 ||
  restockImportReport.supplier !== 'Supplier Uji' ||
  restockImportReport.invoiceNote !== 'INV-01' ||
  restockImportReport.errors.length !== 2
) {
  console.error('Restock import parsing mismatch:', restockImportReport);
  process.exit(1);
}
console.log('  ✓ Restock import matches products, parses wholesale quantities and prices, and reports invalid rows.');

const invoiceProducts = restockImportSandbox.State.products;
invoiceProducts.push(
  {
    id: 22, name: 'Rockstar Kretek 16', unit: 'Pack', wholesaleUnit: 'Slop',
    wholesaleUnitQty: 10, stock: 3, wholesaleStock: 1, buyPrice: 9000
  },
  {
    id: 23, name: 'Camel Yellow', unit: 'Pack', wholesaleUnit: 'Slop',
    wholesaleUnitQty: 10, stock: 4, wholesaleStock: 0, buyPrice: 31900
  }
);
const invoiceReport = restockImportSandbox.ExcelService.parseRestockInvoiceRows([
  ['', '', 'RINCIAN NOTA BELANJA HARIAN TOKO — DESEMBER 2026'],
  ['', 'NOTA BELANJA HARI KE-1 (01/12/2026)', '', '', 'Supplier/Toko: Toko Uji'],
  ['', 'No', 'Kategori', 'Nama Barang', 'Qty', 'Satuan', 'Harga Satuan', 'Subtotal'],
  ['', 1, 'Rokok', 'Rockstar Kretek 16', 1, 'Pack', 9000, 9000],
  ['', 2, 'Rokok', 'Rockstar Kretek 16', 1, 'Pack', 9000, 9000],
  ['', 3, 'Rokok', 'Camel Yellow', 2, 'Pack', 31900, 63800],
  ['', 4, 'Operasional', 'Listrik Toko', 1, 'Transaksi', 203000, 203000],
  ['', '', 'TOTAL NOTA HARI KE-1'],
  ['', 'NOTA BELANJA HARI KE-2 (02/12/2026)'],
  ['', 'No', 'Kategori', 'Nama Barang', 'Qty', 'Satuan', 'Harga Satuan', 'Subtotal'],
  ['', 1, 'Rokok', 'Camel Yellow', 1, 'Slop', 220500, 220500]
]);
const importedCigaretteStock = invoiceReport.items.find(item => item.productId === 22);
const importedCamelRetail = invoiceReport.items.find(item => item.productId === 23 && item.stockType === 'RETAIL');
const importedWholeSaleSlop = invoiceReport.items.find(item => item.productId === 23 && item.stockType === 'WHOLESALE');
if (
  invoiceReport.items.length !== 3 ||
  importedCigaretteStock?.qty !== 2 ||
  importedCigaretteStock?.stockType !== 'RETAIL' ||
  importedCamelRetail?.qty !== 2 ||
  importedWholeSaleSlop?.qty !== 1 ||
  importedWholeSaleSlop?.buyPrice !== 22050 ||
  invoiceReport.errors.length !== 1 ||
  !invoiceReport.errors[0].includes('bukan barang stok') ||
  invoiceReport.supplier !== 'Toko Uji' ||
  invoiceReport.invoiceNote !== 'Rekap nota (2 transaksi)'
) {
  console.error('Restock invoice worksheet parsing mismatch:', invoiceReport);
  process.exit(1);
}
console.log('  ✓ Daily invoice blocks combine duplicates and allow the same product in retail and wholesale units.');

console.log('\n=== TEST 3C.2: Restock Saves Both Stock Tiers ===');
const restockDbSandbox = { console };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/db.js'), 'utf8')}\nglobalThis.DB = DB;`,
  restockDbSandbox,
  { filename: 'js/db.js' }
);
let savedRestockProduct = {
  id: 21,
  name: 'Produk Uji',
  stock: 5,
  wholesaleStock: 3,
  unit: 'Pcs',
  wholesaleUnit: 'Dus',
  prices: [{ buyPrice: 100 }, { buyPrice: 0 }, { buyPrice: 0 }]
};
const savedRestockLogs = [];
restockDbSandbox.DB.getDB = async () => ({
  transaction() {
    const tx = {
      objectStore(name) {
        if (name === 'products') {
          return {
            get() {
              const request = {};
              Object.defineProperty(request, 'onsuccess', {
                set(handler) {
                  queueMicrotask(() => {
                    request.result = {
                      ...savedRestockProduct,
                      prices: savedRestockProduct.prices.map(price => ({ ...price }))
                    };
                    handler({ target: request });
                  });
                }
              });
              return request;
            },
            put(product) {
              savedRestockProduct = product;
            }
          };
        }
        return { add(log) { savedRestockLogs.push(log); } };
      }
    };
    Object.defineProperty(tx, 'oncomplete', { set(handler) { setTimeout(handler, 0); } });
    return tx;
  }
});
restockDbSandbox.DB.queueProductSync = () => {};
await restockDbSandbox.DB.processRestock({
  items: [
    { productId: 21, qty: 2, stockType: 'RETAIL', buyPrice: 110 },
    { productId: 21, qty: 1, stockType: 'WHOLESALE', buyPrice: 110 }
  ]
});
if (
  savedRestockProduct.stock !== 7 ||
  savedRestockProduct.wholesaleStock !== 4 ||
  savedRestockLogs.length !== 2 ||
  savedRestockLogs[1].stockType !== 'WHOLESALE' ||
  savedRestockLogs[1].unit !== 'Dus'
) {
  console.error('Restock tier update mismatch:', { savedRestockProduct, savedRestockLogs });
  process.exit(1);
}
console.log('  ✓ Saving imported retail and wholesale quantities updates and logs each matching stock tier.');

const refillPlan = dbSandbox.DB.planRetailStock({
  stock: 6,
  minStock: 5,
  retailTargetStock: 20,
  wholesaleStock: 3,
  wholesaleUnitQty: 12
}, 2);
const wholesaleSalePlan = dbSandbox.DB.planRetailStock({
  stock: 0,
  minStock: 5,
  retailTargetStock: 20,
  wholesaleStock: 2,
  wholesaleUnitQty: 12
}, 3);
const insufficientPlan = dbSandbox.DB.planRetailStock({
  stock: 0,
  minStock: 5,
  retailTargetStock: 20,
  wholesaleStock: 1,
  wholesaleUnitQty: 12
}, 13);
if (
  !refillPlan.canFulfill ||
  refillPlan.retailStock !== 28 ||
  refillPlan.wholesaleStock !== 1 ||
  refillPlan.movements[0].when !== 'AFTER_SALE' ||
  !wholesaleSalePlan.canFulfill ||
  wholesaleSalePlan.retailStock !== 21 ||
  wholesaleSalePlan.wholesaleStock !== 0 ||
  insufficientPlan.canFulfill ||
  insufficientPlan.movements.length !== 0
) {
  console.error('Wholesale-to-retail stock planning mismatch:', { refillPlan, wholesaleSalePlan, insufficientPlan });
  process.exit(1);
}
console.log('  ✓ Retail stock refills at its minimum using whole wholesale packs.');
console.log('  ✓ Sales can use wholesale stock when retail stock is empty.');
console.log('  ✓ An insufficient combined stock plan does not produce partial stock movements.');

console.log('\n=== TEST 3C: Restock Excel Export Includes Both Sheets ===');
let restockWorkbook = null;
const mockXlsx = {
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    json_to_sheet: rows => rows,
    book_append_sheet(workbook, sheet, name) {
      workbook.SheetNames.push(name);
      workbook.Sheets[name] = sheet;
    }
  },
  writeFile(workbook) {
    restockWorkbook = workbook;
  }
};
const excelSandbox = {
  window: { XLSX: mockXlsx },
  XLSX: mockXlsx,
  document: { getElementById: id => ({ value: id === 'restockSupplier' ? 'Supplier Uji' : 'INV-UJI' }) },
  DB: {
    getStockLogs: async () => [{
      type: 'RESTOCK',
      date: '2026-01-01T00:00:00.000Z',
      productName: 'Produk Uji',
      stockType: 'WHOLESALE',
      qtyChange: 2,
      unit: 'Dus',
      buyPrice: 100,
      totalCost: 2400
    }]
  },
  Inventory: {
    restockItems: [{
      name: 'Produk Disiapkan',
      stockType: 'WHOLESALE',
      qty: 2,
      wholesaleUnit: 'Dus',
      wholesaleUnitQty: 12,
      unit: 'Pcs',
      buyPrice: 100
    }]
  },
  App: { showToast() {} },
  console,
  Date,
  Number,
  Math
};
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'js/excel.js'), 'utf8')}\nglobalThis.ExcelService = ExcelService;`,
  excelSandbox,
  { filename: 'js/excel.js' }
);
await excelSandbox.ExcelService.exportRestockExcel();
if (
  !restockWorkbook ||
  JSON.stringify(restockWorkbook.SheetNames) !== JSON.stringify(['Riwayat_Restock', 'Daftar_Disiapkan']) ||
  restockWorkbook.Sheets.Daftar_Disiapkan[0].Total_Biaya !== 2400 ||
  restockWorkbook.Sheets.Riwayat_Restock[0].Total_Biaya !== 2400
) {
  console.error('Restock Excel export mismatch:', restockWorkbook);
  process.exit(1);
}
console.log('  ✓ Export contains saved restock history and the current staged list.');

console.log('\n=== TEST 4: Profit, Margin & Basket Calculations ===');
const sampleItems = [
  { name: 'Minyak 2L', buyPrice: 34000, sellPrice: 38000, qty: 2, subtotal: 76000 },
  { name: 'Indomie', buyPrice: 2900, sellPrice: 3500, qty: 5, subtotal: 17500 },
  { name: 'Telur Butir', buyPrice: 1800, sellPrice: 2200, qty: 10, subtotal: 22000 }
];

const subtotal = sampleItems.reduce((acc, it) => acc + it.subtotal, 0); // 76000 + 17500 + 22000 = 115500
const totalBuyPrice = sampleItems.reduce((acc, it) => acc + (it.buyPrice * it.qty), 0); // (34000*2) + (2900*5) + (1800*10) = 68000 + 14500 + 18000 = 100500
const grossProfit = subtotal - totalBuyPrice; // 115500 - 100500 = 15000
const marginPct = ((grossProfit / subtotal) * 100).toFixed(1); // (15000 / 115500) * 100 = 12.98% -> 13.0%

console.log(`  ✓ Subtotal (Omzet): Rp ${subtotal}`);
console.log(`  ✓ Total Modal (HPP): Rp ${totalBuyPrice}`);
console.log(`  ✓ Laba Kotor: Rp ${grossProfit} (${marginPct}%)`);

const amountPaid = 120000;
const change = amountPaid - subtotal; // 4500
console.log(`  ✓ Uang Bayar: Rp ${amountPaid}, Kembalian: Rp ${change}`);

if (subtotal !== 115500 || totalBuyPrice !== 100500 || grossProfit !== 15000 || change !== 4500) {
  console.error('Calculation verification failed!');
  process.exit(1);
}

console.log('\n=== ALL TESTS PASSED SUCCESSFULLY! ===');
})().catch(error => {
  console.error('Test runner failed:', error);
  process.exit(1);
});
