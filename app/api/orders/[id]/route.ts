import { deleteOrder } from "@/lib/server/orders";
import { integer } from "@/lib/server/validation";
import { apiError } from "@/lib/server/http";
import { isAdmin } from "@/lib/server/auth";
import { mapOrder } from "@/lib/server/db";
import { setOrderStatus } from "@/lib/server/sales";
import { NextResponse } from "next/server";
export const runtime = "nodejs";

export async function PATCH(request:Request, context:{params:Promise<{id:string}>}) {
  if (!await isAdmin()) return NextResponse.json({ error:"Требуется вход" }, { status:401 });
  try {
    const { id } = await context.params; const { status } = await request.json();
    // «Выполнен» — заказ уходит в журнал продаж бухгалтерии; возврат в работу убирает его оттуда
    return NextResponse.json(mapOrder(await setOrderStatus(integer(id, "Заказ", 1), status)));
  } catch (error) { return apiError(error); }
}

export async function DELETE(_request:Request, context:{params:Promise<{id:string}>}) {
  if (!await isAdmin()) return NextResponse.json({ error:"Требуется вход" }, { status:401 });
  try {
    await deleteOrder(integer((await context.params).id, "Заказ", 1));
    return NextResponse.json({ ok: true });
  } catch (error) { return apiError(error); }
}
