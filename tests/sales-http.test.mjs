import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import next from 'next';
import pg from 'pg';
const databaseUrl = process.env.TEST_DATABASE_URL;
test('sales journal: completed orders become sales, manual sales move stock and corrections stay consistent', { skip: !databaseUrl }, async t => {
  const schema = `tixo_sales_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(databaseUrl); url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: url.toString() }); await pool.query(`CREATE SCHEMA ${schema}`);
  process.env.DATABASE_URL = url.toString(); process.env.PGSSL = 'false'; process.env.ADMIN_PASSWORD = randomUUID(); process.env.SESSION_SECRET = randomUUID();
  globalThis.tihoPool = pool; globalThis.tihoSchemaReady = undefined;
  const app = next({ dev: false, dir: process.cwd() }); await app.prepare();
  const server = createServer(app.getRequestHandler()); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); await pool.query(`DROP SCHEMA ${schema} CASCADE`); await pool.end(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = body => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const login = await fetch(base + '/api/admin/login', { method: 'POST', ...json({ password: process.env.ADMIN_PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = (path, options = {}) => fetch(base + path, { ...options, headers: { ...options.headers, cookie } });
  const post = body => admin('/api/admin/reports', { method: 'POST', ...json(body) });
  const report = async () => (await admin('/api/admin/reports')).json();
  assert.equal((await fetch(base + '/api/admin/reports', { method: 'POST', ...json({ action: 'sale' }) })).status, 401);
  const initial = await report(); const product = initial.inventory[0];
  await pool.query('UPDATE products SET stock=5,price=1000 WHERE id=$1', [product.id]);
  const stock = async () => Number((await pool.query('SELECT stock FROM products WHERE id=$1', [product.id])).rows[0].stock);

  // Заказ сайта (остаток уже зарезервирован при оформлении) → «Выполнен» → продажа «Сайт»
  const items = [{ productId: product.id, variantId: null, name: 'Волна', formName: 'Волна', colorName: 'Графит', scentName: 'Кедр', price: 1000, quantity: 2 }];
  const order = (await pool.query("INSERT INTO orders(order_number,customer_name,phone,email,address,delivery,comment,items,total,stock_reserved) VALUES('T-TEST','Анна','+70000000000','','','pickup','',$1::jsonb,2000,TRUE) RETURNING id", [JSON.stringify(items)])).rows[0].id;
  assert.equal((await admin(`/api/orders/${order}`, { method: 'PATCH', ...json({ status: 'completed' }) })).status, 200);
  let r = await report(); assert.equal(r.summary.salesRevenue, 2000); assert.equal(r.sales[0].channel, 'site'); assert.equal(r.sales[0].orderNumber, 'T-TEST');
  assert.equal(r.sales[0].name, 'Волна · Графит · Кедр'); assert.equal(await stock(), 5, 'Completion does not take stock twice');
  assert.equal((await admin(`/api/orders/${order}`, { method: 'PATCH', ...json({ status: 'completed' }) })).status, 200);
  assert.equal((await report()).sales.length, 1, 'Repeated completion does not duplicate sales');
  // Скидка на продажу сайта: цена правится, количество — нет
  const site = (await report()).sales[0];
  assert.equal((await post({ action: 'sale', id: site.id, version: site.version, date: site.date, price: 900, quantity: 99, channel: 'instagram' })).status, 200);
  r = await report(); assert.equal(r.sales[0].quantity, 2); assert.equal(r.sales[0].channel, 'site'); assert.equal(r.summary.salesRevenue, 1800);
  // Вернули заказ в работу — продажа уходит из журнала, снова выполнен — возвращается
  assert.equal((await admin(`/api/orders/${order}`, { method: 'PATCH', ...json({ status: 'in_progress' }) })).status, 200);
  assert.equal((await report()).summary.salesRevenue, 0);
  assert.equal((await admin(`/api/orders/${order}`, { method: 'PATCH', ...json({ status: 'completed' }) })).status, 200);
  assert.equal((await report()).summary.salesRevenue, 2000);
  assert.equal((await admin(`/api/orders/${order}`, { method: 'PATCH', ...json({ status: 'broken' }) })).status, 400);

  // Ручная продажа из Instagram списывает остаток
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
  const manual = { action: 'sale', date: today, channel: 'instagram', productId: product.id, quantity: 2, price: 1200, unitCost: null, customer: '@buyer', note: '' };
  assert.equal((await post(manual)).status, 200); assert.equal(await stock(), 3);
  assert.equal((await post({ ...manual, quantity: 4 })).status, 409, 'Cannot sell more than in stock'); assert.equal(await stock(), 3);
  for (const bad of [{ channel: 'site' }, { channel: 'mail' }, { quantity: 0 }, { price: -1 }, { price: 1.234 }, { date: '2026-02-30' }, { productId: null, name: '' }]) assert.equal((await post({ ...manual, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal(await stock(), 3, 'Rejected sales leave stock untouched');
  let sale = (await report()).sales.find(x => x.channel === 'instagram');
  assert.equal(sale.customer, '@buyer'); assert.match(sale.name, /\S/);
  // Ошиблись количеством: было 2, стало 1 — одна свеча возвращается
  assert.equal((await post({ ...manual, id: sale.id, version: sale.version, quantity: 1 })).status, 200); assert.equal(await stock(), 4);
  assert.equal((await post({ ...manual, id: sale.id, version: sale.version, quantity: 3 })).status, 409, 'Stale version is rejected'); assert.equal(await stock(), 4);
  sale = (await report()).sales.find(x => x.id === sale.id);
  // Свеча не из остатков (WhatsApp) — остаток не трогается, себестоимость вручную
  assert.equal((await post({ ...manual, id: sale.id, version: sale.version, channel: 'whatsapp', productId: null, name: 'Свеча на заказ', quantity: 1, unitCost: 300 })).status, 200); assert.equal(await stock(), 5);
  r = await report(); sale = r.sales.find(x => x.id === sale.id);
  assert.equal(sale.channel, 'whatsapp'); assert.equal(sale.cost, 300); assert.equal(sale.profit, 900);
  assert.equal(r.summary.salesRevenue, 3200);
  // Удаление ручной продажи со свечой возвращает остаток
  assert.equal((await post({ ...manual, quantity: 1 })).status, 200); assert.equal(await stock(), 4);
  const last = (await report()).sales.find(x => x.channel === 'instagram');
  assert.equal((await post({ action: 'remove-sale', id: last.id, version: last.version })).status, 200); assert.equal(await stock(), 5);
  assert.equal((await post({ action: 'remove-sale', id: last.id, version: last.version })).status, 409);

  // Удалённый выполненный заказ не остаётся в выручке
  assert.equal((await admin(`/api/orders/${order}`, { method: 'DELETE' })).status, 200);
  r = await report(); assert.equal(r.sales.some(x => x.channel === 'site'), false); assert.equal(r.summary.salesRevenue, 1200);
  const res = await admin('/api/admin/reports/export?kind=sales'); assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /spreadsheetml/);
});

test('sales journal: orders completed before the journal existed are imported once', { skip: !databaseUrl }, async t => {
  const schema = `tixo_sales_bf_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(databaseUrl); url.searchParams.set('options', `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: url.toString() }); await pool.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => { await pool.query(`DROP SCHEMA ${schema} CASCADE`); await pool.end(); });
  process.env.DATABASE_URL = url.toString(); globalThis.tihoPool = pool; globalThis.tihoSchemaReady = undefined;
  // Создаём схему так же, как приложение, через публичный каталог (ensureSchema), затем — выполненный заказ без журнала
  const app = next({ dev: false, dir: process.cwd() }); await app.prepare();
  const server = createServer(app.getRequestHandler()); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(base + '/api/products');
  const product = (await pool.query('SELECT id FROM products ORDER BY id LIMIT 1')).rows[0].id;
  await pool.query("INSERT INTO orders(order_number,customer_name,phone,email,address,delivery,comment,items,total,stock_reserved,status) VALUES('T-OLD','Ольга','+70000000000','','','pickup','',$1::jsonb,500,TRUE,'completed')", [JSON.stringify([{ productId: product, name: 'Сфера', price: 500, quantity: 1 }])]);
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async () => (await (await fetch(base + '/api/admin/reports', { headers: { cookie } })).json()).summary.salesRevenue;
  assert.equal(await get(), 500); assert.equal(await get(), 500, 'Import runs once');
});
