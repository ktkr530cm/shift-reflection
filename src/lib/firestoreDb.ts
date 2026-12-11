import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  Unsubscribe,
  writeBatch,
} from "firebase/firestore";
import { getFirebaseFirestore } from "@/lib/firebase";
import { DEFAULT_MEMBERS, DEFAULT_SYMBOLS } from "@/lib/defaultData";
import {
  FamilyMember,
  ShiftEntry,
  ShiftSymbolMaster,
} from "@/types/shift";

export const COLLECTIONS = {
  SHIFTS: "shifts",
  SHIFT_MASTERS: "shift_masters",
  OCR_PRESETS: "ocr_presets",
  FAMILY_MEMBERS: "family_members",
  FAMILY_SETTINGS: "family_settings",
} as const;

export interface OcrPresetRanges {
  headerTop: number;
  headerBottom: number;
  rowTop: number;
  rowBottom: number;
  targetPersonKey?: string;
  updated_at?: string;
}

export function buildShiftDocId(memberName: string, date: string): string {
  const safeName = (memberName || "member")
    .trim()
    .replace(/[/\\#?[\]]/g, "_");
  return `${safeName}_${date}`;
}

export function normalizePresetKey(key?: string): string {
  const cleaned = (key || "default")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[/\\#?[\]]/g, "_");
  return cleaned || "default";
}

export async function seedDefaultMastersIfEmpty(): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  const snap = await getDocs(collection(db, COLLECTIONS.SHIFT_MASTERS));
  if (!snap.empty) return;

  const batch = writeBatch(db);
  for (const master of DEFAULT_SYMBOLS) {
    batch.set(doc(db, COLLECTIONS.SHIFT_MASTERS, master.id), master);
  }
  await batch.commit();
}

export async function seedDefaultMembersIfEmpty(
  loggedInEmail?: string | null,
  loggedInName?: string | null
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  const snap = await getDocs(collection(db, COLLECTIONS.FAMILY_MEMBERS));
  if (!snap.empty) return;

  const batch = writeBatch(db);
  for (let i = 0; i < DEFAULT_MEMBERS.length; i++) {
    const member = { ...DEFAULT_MEMBERS[i] };
    if (i === 0 && loggedInEmail) {
      member.email = loggedInEmail;
      if (loggedInName && !member.name) {
        member.name = loggedInName;
      }
    }
    batch.set(doc(db, COLLECTIONS.FAMILY_MEMBERS, member.id), member);
  }
  await batch.commit();
}

export function subscribeShifts(
  onData: (shifts: ShiftEntry[], rawDocs: Array<Record<string, unknown> & { id: string }>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getFirebaseFirestore();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, COLLECTIONS.SHIFTS),
    (snapshot) => {
      const rawDocs: Array<Record<string, unknown> & { id: string }> = [];
      const shifts: ShiftEntry[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        rawDocs.push({ id: docSnap.id, ...d });
        const shiftCode = String(d.shift_code ?? d.label ?? "");
        const startTime = String(d.start_time ?? d.startTime ?? "");
        const endTime = String(d.end_time ?? d.endTime ?? "");
        const isOff =
          typeof d.isOff === "boolean"
            ? d.isOff
            : !startTime && !endTime && /休|公|有/.test(shiftCode);
        return {
          id: docSnap.id,
          memberId: String(d.memberId ?? ""),
          date: String(d.date ?? ""),
          rawSymbol: String(d.rawSymbol ?? shiftCode),
          label: String(d.label ?? shiftCode),
          startTime,
          endTime,
          isOff,
          note: d.note ? String(d.note) : undefined,
          sourceWorkplace: d.sourceWorkplace
            ? String(d.sourceWorkplace)
            : undefined,
          updatedAt: String(d.updated_at ?? d.updatedAt ?? ""),
        };
      });
      onData(shifts, rawDocs);
    },
    (err) => onError?.(err)
  );
}

export function subscribeShiftMasters(
  onData: (masters: ShiftSymbolMaster[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getFirebaseFirestore();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, COLLECTIONS.SHIFT_MASTERS),
    (snapshot) => {
      const masters: ShiftSymbolMaster[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data() as Partial<ShiftSymbolMaster>;
        return {
          id: docSnap.id,
          symbol: d.symbol ?? "",
          label: d.label ?? "",
          startTime: d.startTime ?? "",
          endTime: d.endTime ?? "",
          isOff: Boolean(d.isOff),
          badgeColor: d.badgeColor ?? "#2563eb",
        };
      });
      onData(masters);
    },
    (err) => onError?.(err)
  );
}

export function subscribeFamilyMembers(
  onData: (members: FamilyMember[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getFirebaseFirestore();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, COLLECTIONS.FAMILY_MEMBERS),
    (snapshot) => {
      const members: FamilyMember[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data() as FamilyMember;
        return {
          ...d,
          id: docSnap.id,
        };
      });
      onData(members);
    },
    (err) => onError?.(err)
  );
}

export interface IncomingShiftInput {
  memberId: string;
  memberName: string;
  date: string;
  rawSymbol: string;
  label: string;
  startTime: string;
  endTime: string;
  isOff: boolean;
  note?: string;
  sourceWorkplace?: string;
}

export async function batchUpsertShifts(
  incomingShifts: IncomingShiftInput[]
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db || incomingShifts.length === 0) return;

  // 同日・同一メンバーの複数シフトは結合して {member_name}_{YYYY-MM-DD} に一意保存
  const groupedMap = new Map<string, IncomingShiftInput>();
  for (const item of incomingShifts) {
    const key = buildShiftDocId(item.memberName, item.date);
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
        note: [prev.note, item.note].filter(Boolean).join(" / ") || undefined,
      });
    } else {
      groupedMap.set(key, item);
    }
  }

  const entries = Array.from(groupedMap.entries());
  const nowIso = new Date().toISOString();
  const CHUNK_SIZE = 450;

  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    const chunk = entries.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const [docId, item] of chunk) {
      batch.set(
        doc(db, COLLECTIONS.SHIFTS, docId),
        {
          member_name: item.memberName,
          date: item.date,
          shift_code: item.label || item.rawSymbol,
          start_time: item.isOff ? "" : item.startTime,
          end_time: item.isOff ? "" : item.endTime,
          note: item.note ?? "",
          updated_at: nowIso,
          // UI表示・フィルタ用フィールド
          memberId: item.memberId,
          rawSymbol: item.rawSymbol,
          label: item.label,
          isOff: item.isOff,
          sourceWorkplace: item.sourceWorkplace ?? "",
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
}

export async function deleteShiftDoc(shiftId: string): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  await deleteDoc(doc(db, COLLECTIONS.SHIFTS, shiftId));
}

export async function bulkReplaceMemberMonthShifts(
  memberId: string,
  memberName: string,
  yearMonth: string,
  existingMemberMonthShiftIds: string[],
  nextShifts: Omit<ShiftEntry, "updatedAt">[]
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;

  const batch = writeBatch(db);
  const nextDocIds = new Set<string>();
  const nowIso = new Date().toISOString();

  for (const item of nextShifts) {
    const docId = buildShiftDocId(memberName, item.date);
    nextDocIds.add(docId);
    batch.set(
      doc(db, COLLECTIONS.SHIFTS, docId),
      {
        member_name: memberName,
        date: item.date,
        shift_code: item.label || item.rawSymbol,
        start_time: item.isOff ? "" : item.startTime,
        end_time: item.isOff ? "" : item.endTime,
        note: item.note ?? "",
        updated_at: nowIso,
        memberId,
        rawSymbol: item.rawSymbol,
        label: item.label,
        isOff: item.isOff,
        sourceWorkplace: item.sourceWorkplace ?? "一括編集",
      },
      { merge: true }
    );
  }

  for (const oldId of existingMemberMonthShiftIds) {
    if (!nextDocIds.has(oldId)) {
      batch.delete(doc(db, COLLECTIONS.SHIFTS, oldId));
    }
  }

  await batch.commit();
}

export async function saveShiftMastersBatch(
  masters: ShiftSymbolMaster[],
  existingIds: string[]
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;

  const batch = writeBatch(db);
  const nextIds = new Set(masters.map((m) => m.id));

  for (const oldId of existingIds) {
    if (!nextIds.has(oldId)) {
      batch.delete(doc(db, COLLECTIONS.SHIFT_MASTERS, oldId));
    }
  }

  for (const master of masters) {
    batch.set(doc(db, COLLECTIONS.SHIFT_MASTERS, master.id), master);
  }

  await batch.commit();
}

export async function saveFamilyMemberDoc(member: FamilyMember): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  await setDoc(doc(db, COLLECTIONS.FAMILY_MEMBERS, member.id), member, {
    merge: true,
  });
}

export async function deleteFamilyMemberAndShifts(
  memberId: string,
  memberShiftIds: string[]
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;

  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.FAMILY_MEMBERS, memberId));
  for (const shiftId of memberShiftIds) {
    batch.delete(doc(db, COLLECTIONS.SHIFTS, shiftId));
  }
  await batch.commit();
}

export function subscribeOcrPreset(
  targetPersonKey: string | undefined,
  onData: (ranges: OcrPresetRanges | null) => void
): Unsubscribe {
  const db = getFirebaseFirestore();
  if (!db) return () => {};
  const presetId = normalizePresetKey(targetPersonKey);
  return onSnapshot(
    doc(db, COLLECTIONS.OCR_PRESETS, presetId),
    (docSnap) => {
      if (!docSnap.exists()) {
        onData(null);
        return;
      }
      const d = docSnap.data() as Partial<OcrPresetRanges>;
      if (
        typeof d.headerTop === "number" &&
        typeof d.headerBottom === "number" &&
        typeof d.rowTop === "number" &&
        typeof d.rowBottom === "number"
      ) {
        onData({
          headerTop: Math.max(0, Math.min(98, d.headerTop)),
          headerBottom: Math.max(1, Math.min(100, d.headerBottom)),
          rowTop: Math.max(0, Math.min(98, d.rowTop)),
          rowBottom: Math.max(1, Math.min(100, d.rowBottom)),
          targetPersonKey: d.targetPersonKey,
          updated_at: d.updated_at,
        });
      }
    },
    (err) => {
      console.error("ocr_presets subscribe error:", err);
    }
  );
}

export function subscribeGeminiApiKey(
  onData: (apiKey: string) => void
): Unsubscribe {
  const db = getFirebaseFirestore();
  if (!db) return () => {};
  return onSnapshot(
    doc(db, COLLECTIONS.FAMILY_SETTINGS, "gemini"),
    (docSnap) => {
      if (docSnap.exists()) {
        const d = docSnap.data() as { apiKey?: string };
        if (d.apiKey) {
          onData(d.apiKey);
        }
      }
    },
    () => {
      // ルール未追加時などはローカルストレージのみで動作継続
    }
  );
}

export async function saveGeminiApiKeyToFirestore(
  apiKey: string
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  await setDoc(
    doc(db, COLLECTIONS.FAMILY_SETTINGS, "gemini"),
    {
      apiKey,
      updated_at: new Date().toISOString(),
    },
    { merge: true }
  );
}

export async function saveOcrPreset(
  targetPersonKey: string | undefined,
  ranges: OcrPresetRanges
): Promise<void> {
  const db = getFirebaseFirestore();
  if (!db) return;
  const presetId = normalizePresetKey(targetPersonKey);
  await setDoc(
    doc(db, COLLECTIONS.OCR_PRESETS, presetId),
    {
      ...ranges,
      targetPersonKey: targetPersonKey || "default",
      updated_at: new Date().toISOString(),
    },
    { merge: true }
  );
}
