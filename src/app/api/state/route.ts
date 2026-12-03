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
      // 指定されたメンバー・日付のシフトを上書きまたは追加（同日に複数役割がある場合はラベルを統合せず個別に保持できるよう label も考慮、または同日重複は統合）
      const incomingShifts: Omit<ShiftEntry, "id" | "updatedAt">[] = body.shifts || [];
      // 同一リクエスト内で同じ memberId + date が複数来た場合は「当直 / 早番」のように結合して見やすく整理
      const groupedMap = new Map<string, Omit<ShiftEntry, "id" | "updatedAt">>();
      for (const item of incomingShifts) {
        const key = `${item.memberId}__${item.date}`;
        const prev = groupedMap.get(key);
        if (prev) {
          const mergedLabel = prev.label.includes(item.label)
            ? prev.label
            : `${prev.label}・${item.label}`;
          groupedMap.set(key, {
            ...prev,
            label: mergedLabel,
            rawSymbol: `${prev.rawSymbol}/${item.rawSymbol}`,
            isOff: prev.isOff && item.isOff,
            startTime: prev.startTime || item.startTime,
            endTime: item.endTime || prev.endTime,
          });
        } else {
          groupedMap.set(key, item);
        }
      }

      for (const item of groupedMap.values()) {
        // 異なる表（例: 「勤務予定表」と「担当表」）は同日でも上書きせず両方保持する
        const existingIndex = db.shifts.findIndex(
          (s) =>
            s.memberId === item.memberId &&
            s.date === item.date &&
            (s.sourceWorkplace || "") === (item.sourceWorkplace || "")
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

    if (body.action === "bulkUpdateMemberMonthShifts") {
      const { memberId, yearMonth, shifts } = body as {
        memberId: string;
        yearMonth: string;
        shifts: Omit<ShiftEntry, "updatedAt">[];
      };
      if (!memberId || !yearMonth) {
        return NextResponse.json(
          { error: "memberId and yearMonth are required" },
          { status: 400 }
        );
      }
      const prefix = `${yearMonth}-`;
      // 対象メンバー・対象月の既存シフトを除外し、編集後のリストで置き換える
      db.shifts = db.shifts.filter(
        (s) => !(s.memberId === memberId && s.date.startsWith(prefix))
      );
      const nowIso = new Date().toISOString();
      for (const item of shifts || []) {
        db.shifts.push({
          ...item,
          id:
            item.id ||
            `shift-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          memberId,
          updatedAt: nowIso,
        });
      }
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
