import { NextResponse } from "next/server";
import { getDb, saveDb } from "@/lib/db";
import { ShiftEntry, FamilyMember, ShiftSymbolMaster } from "@/types/shift";

export async function GET() {
  try {
    const db = getDb();
    return NextResponse.json(db);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const db = getDb();

    if (body.action === "saveShifts") {
      // 指定されたメンバー・日付のシフトを上書きまたは追加
      const incomingShifts: Omit<ShiftEntry, "id" | "updatedAt">[] = body.shifts || [];
      for (const item of incomingShifts) {
        const existingIndex = db.shifts.findIndex(
          (s) => s.memberId === item.memberId && s.date === item.date
        );
        const entry: ShiftEntry = {
          ...item,
          id: existingIndex >= 0 ? db.shifts[existingIndex].id : `shift-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          updatedAt: new Date().toISOString(),
        };
        if (existingIndex >= 0) {
          db.shifts[existingIndex] = entry;
        } else {
          db.shifts.push(entry);
        }
      }
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    if (body.action === "deleteShift") {
      const { shiftId } = body;
      db.shifts = db.shifts.filter((s) => s.id !== shiftId);
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    if (body.action === "saveMember") {
      const member: FamilyMember = body.member;
      const idx = db.members.findIndex((m) => m.id === member.id);
      if (idx >= 0) {
        db.members[idx] = member;
      } else {
        db.members.push({
          ...member,
          id: member.id || `member-${Date.now()}`,
        });
      }
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    if (body.action === "deleteMember") {
      const { memberId } = body;
      db.members = db.members.filter((m) => m.id !== memberId);
      db.shifts = db.shifts.filter((s) => s.memberId !== memberId);
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    if (body.action === "saveSymbols") {
      const symbols: ShiftSymbolMaster[] = body.symbolMasters;
      db.symbolMasters = symbols;
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    if (body.action === "updateFamilyInfo") {
      if (body.familyName) db.familyName = body.familyName;
      if (body.inviteCode) db.inviteCode = body.inviteCode;
      saveDb(db);
      return NextResponse.json({ ok: true, db });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
