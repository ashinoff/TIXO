import type { PoolClient } from "pg";
import { ensureSchema, getPool } from "./db";
import { InputError, integer, textValue } from "./validation";
import { saleChannels, type SaleChannel } from "../trade-report";

/** Журнал продаж: выполненные заказы сайта попадают сюда сами, продажи из мессенджеров вносятся вручную. */
export async function prepareSales() {
  await ensureSchema();
  const db = await getPool().connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(84173028)");
    await db.query(`CREATE TABLE IF NOT EXISTS sales (
      id BIGSERIAL PRIMARY KEY, sold_on DATE NOT NULL,
      channel TEXT NOT NULL CHECK (channel IN ('site','instagram','telegram','whatsapp','other')),
      order_id BIGINT REFERENCES orders(id) ON DELETE SET NULL, product_id BIGINT REFERENCES products(id) ON DELETE SET NULL,
      name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity>0), price NUMERIC(14,2) NOT NULL CHECK (price>=0),
      unit_cost NUMERIC(14,2) CHECK (unit_cost>=0), customer TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      stock_taken BOOLEAN NOT NULL DEFAULT FALSE, version INTEGER NOT NULL DEFAULT 1, archived BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.query("CREATE INDEX IF NOT EXISTS sales_date_idx ON sales(sold_on) WHERE NOT archived");
    await db.query("CREATE INDEX IF NOT EXISTS sales_order_idx ON sales(order_id) WHERE NOT archived");
    // Заказы, выполненные до появления журнала, — продажами на дату последнего изменения заказа
    const backfill = await db.query("INSERT INTO app_migrations(key) VALUES('sales-from-completed-orders-v1') ON CONFLICT DO NOTHING RETURNING key");
    if (backfill.rowCount) {
      const done = await db.query("SELECT id,(updated_at AT TIME ZONE 'Europe/Moscow')::date::text AS day FROM orders WHERE status='completed' ORDER BY id");
      for (const order of done.rows) await recordOrderSales(db, Number(order.id), order.day);
    }
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
}

type Item = { productId: number; variantId?: number | null; name: string; formName?: string; colorName?: string; accentColorName?: string; scentName?: string; price: number; quantity: number; customRecipe?: unknown };

/** Строки выполненного заказа → продажи «Сайт». Остаток уже списан при оформлении заказа, здесь не трогаем. */
async function recordOrderSales(db: PoolClient, orderId: number, day?: string) {
  if ((await db.query("SELECT 1 FROM sales WHERE order_id=$1 AND NOT archived LIMIT 1", [orderId])).rowCount) return;
  const order = (await db.query("SELECT customer_name,items FROM orders WHERE id=$1", [orderId])).rows[0];
  if (!order) return;
  for (const item of (Array.isArray(order.items) ? order.items : []) as Item[]) {
    if (!(item.quantity > 0)) continue;
    let productId: number | null = null;
    if (!item.customRecipe && item.productId > 0) {
      const found = item.variantId
        ? await db.query("SELECT id FROM products WHERE legacy_variant_id=$1 AND legacy_parent_id=$2", [item.variantId, item.productId])
        : await db.query("SELECT id FROM products WHERE id=$1", [item.productId]);
      productId = found.rowCount ? Number(found.rows[0].id) : null;
    }
    const name = [item.formName || item.name, [item.colorName, item.accentColorName].filter(Boolean).join(" / "), item.scentName].filter(Boolean).join(" · ");
    await db.query(`INSERT INTO sales(sold_on,channel,order_id,product_id,name,quantity,price,customer,note)
      VALUES(COALESCE($1::date,(NOW() AT TIME ZONE 'Europe/Moscow')::date),'site',$2,$3,$4,$5,$6,$7,$8)`,
    [day ?? null, orderId, productId, name.slice(0, 300), item.quantity, Number(item.price) || 0, String(order.customer_name ?? "").slice(0, 200), item.customRecipe ? "Авторская свеча — укажите цену" : ""]);
  }
}

/** Смена статуса заказа: «Выполнен» добавляет продажи, возврат в работу — убирает их из журнала. */
export async function setOrderStatus(id: number, status: string) {
  if (!["new", "in_progress", "completed"].includes(status)) throw new InputError("Некорректный статус");
  await prepareSales();
  const db = await getPool().connect();
  try {
    await db.query("BEGIN");
    const prior = await db.query("SELECT status FROM orders WHERE id=$1 FOR UPDATE", [id]);
    if (!prior.rowCount) throw new InputError("Заказ не найден", 404);
    const result = await db.query("UPDATE orders SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING *", [status, id]);
    if (status === "completed" && prior.rows[0].status !== "completed") await recordOrderSales(db, id);
    if (status !== "completed" && prior.rows[0].status === "completed") await db.query("UPDATE sales SET archived=TRUE,version=version+1,updated_at=NOW() WHERE order_id=$1 AND channel='site' AND NOT archived", [id]);
    await db.query("COMMIT");
    return result.rows[0];
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
}

const money = (value: unknown, label: string, allowEmpty = false) => {
  if (allowEmpty && (value === null || value === undefined || value === "")) return null;
  if ((typeof value !== "number" && typeof value !== "string") || !/^\d+(\.\d{1,2})?$/.test(String(value)) || Number(value) > 100000000) throw new InputError(`${label}: от 0 до 100 000 000 ₽, не более двух знаков после запятой`);
  return Number(value);
};

async function takeStock(db: PoolClient, productId: number, quantity: number) {
  const product = (await db.query(`SELECT p.stock,COALESCE(f.name,p.name) AS name FROM products p LEFT JOIN candle_forms f ON f.id=p.form_id WHERE p.id=$1 FOR UPDATE OF p`, [productId])).rows[0];
  if (!product) throw new InputError("Свеча не найдена. Обновите страницу.", 409);
  if (Number(product.stock) < quantity) throw new InputError(`«${product.name}»: в остатке ${product.stock} шт., продажа на ${quantity} шт. не проходит`, 409);
  await db.query("UPDATE products SET stock=stock-$1,updated_at=NOW() WHERE id=$2", [quantity, productId]);
}

async function productName(db: PoolClient, productId: number) {
  const row = (await db.query(`SELECT COALESCE(f.name,p.name) AS name,c.name AS color,a.name AS accent,s.name AS scent FROM products p
    LEFT JOIN candle_forms f ON f.id=p.form_id LEFT JOIN colors c ON c.id=p.color_id LEFT JOIN colors a ON a.id=p.accent_color_id LEFT JOIN scents s ON s.id=p.scent_id WHERE p.id=$1`, [productId])).rows[0];
  return row ? [row.name, [row.color, row.accent].filter(Boolean).join(" / "), row.scent].filter(Boolean).join(" · ") : "";
}

/** Ручная продажа или правка любой продажи. Остаток списывается и при правке/удалении возвращается. */
export async function saveSale(body: Record<string, unknown>) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("Некорректные данные продажи");
  if (body.action !== "sale" && body.action !== "remove-sale") throw new InputError("Неизвестная операция");
  const id = body.id ? integer(body.id, "Номер продажи", 1) : null;
  const version = id ? integer(body.version, "Версия продажи", 1) : null;
  if (body.action === "remove-sale" && !id) throw new InputError("Не указана продажа");
  await prepareSales();
  const db = await getPool().connect();
  try {
    await db.query("BEGIN");
    const old = id ? (await db.query("SELECT * FROM sales WHERE id=$1 AND version=$2 AND NOT archived FOR UPDATE", [id, version])).rows[0] : null;
    if (id && !old) throw new InputError("Продажа уже изменена или удалена. Обновите список.", 409);
    // Сначала вернуть то, что эта продажа списала, — дальше спишем заново по новым данным
    if (old?.stock_taken && old.product_id) await db.query("UPDATE products SET stock=stock+$1,updated_at=NOW() WHERE id=$2", [old.quantity, old.product_id]);
    if (body.action === "remove-sale") {
      await db.query("UPDATE sales SET archived=TRUE,version=version+1,updated_at=NOW() WHERE id=$1", [id]);
      await db.query("COMMIT"); return;
    }
    const date = textValue(body.date, "Дата продажи", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "2000-01-01" || date > "2100-12-31" || new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) throw new InputError("Укажите корректную дату продажи");
    const price = money(body.price, "Цена за штуку")!, unitCost = money(body.unitCost, "Себестоимость за штуку", true);
    const customer = textValue(body.customer ?? "", "Покупатель", 200, false), note = textValue(body.note ?? "", "Примечание", 1000, false);
    if (old?.order_id != null || old?.channel === "site") {
      // Продажа из заказа сайта: товар и количество — из заказа, правятся цена, дата, себестоимость и примечание
      await db.query("UPDATE sales SET sold_on=$1,price=$2,unit_cost=$3,customer=$4,note=$5,version=version+1,updated_at=NOW() WHERE id=$6", [date, price, unitCost, customer, note, id]);
      await db.query("COMMIT"); return;
    }
    const channel = String(body.channel) as SaleChannel;
    if (!saleChannels.includes(channel) || channel === "site") throw new InputError("Выберите канал продажи");
    const quantity = integer(body.quantity, "Количество", 1, 10000);
    const productId = body.productId ? integer(body.productId, "Свеча", 1) : null;
    if (productId) await takeStock(db, productId, quantity);
    const name = textValue(body.name ?? "", "Что продано", 300, false) || (productId ? await productName(db, productId) : "");
    if (!name) throw new InputError("Выберите свечу из остатков или впишите, что продано");
    const values = [date, channel, productId, name, quantity, price, unitCost, customer, note, !!productId];
    if (id) await db.query("UPDATE sales SET sold_on=$1,channel=$2,product_id=$3,name=$4,quantity=$5,price=$6,unit_cost=$7,customer=$8,note=$9,stock_taken=$10,version=version+1,updated_at=NOW() WHERE id=$11", [...values, id]);
    else await db.query("INSERT INTO sales(sold_on,channel,product_id,name,quantity,price,unit_cost,customer,note,stock_taken) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", values);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  finally { db.release(); }
}
