import fs from "fs";
import path from "path";
import { AppDatabase, ShiftSymbolMaster, FamilyMember, ShiftEntry } from "@/types/shift";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "db.json");

const DEFAULT_SYMBOLS: ShiftSymbolMaster[] = [
  { id: "sym-1", symbol: "日", label: "日勤", startTime: "08:30", endTime: "17:30", isOff: false, badgeColor: "#2563eb" },
  { id: "sym-2", symbol: "早", label: "早番", startTime: "07:00", endTime: "16:00", isOff: false, badgeColor: "#059669" },
  { id: "sym-3", symbol: "遅", label: "遅番", startTime: "12:00", endTime: "21:00", isOff: false, badgeColor: "#d97706" },
  { id: "sym-4", symbol: "夜", label: "夜勤", startTime: "16:30", endTime: "09:00", isOff: false, badgeColor: "#7c3aed" },
  { id: "sym-5", symbol: "明", label: "夜勤明け", startTime: "00:00", endTime: "09:00", isOff: false, badgeColor: "#6366f1" },
  { id: "sym-6", symbol: "A", label: "A勤(早番)", startTime: "08:00", endTime: "17:00", isOff: false, badgeColor: "#0891b2" },
  { id: "sym-7", symbol: "B", label: "B勤(遅番)", startTime: "11:00", endTime: "20:00", isOff: false, badgeColor: "#ea580c" },
  { id: "sym-8", symbol: "公", label: "公休", startTime: "", endTime: "", isOff: true, badgeColor: "#94a3b8" },
  { id: "sym-9", symbol: "休", label: "休み", startTime: "", endTime: "", isOff: true, badgeColor: "#94a3b8" },
  { id: "sym-10", symbol: "有", label: "有給休暇", startTime: "", endTime: "", isOff: true, badgeColor: "#f43f5e" },
];

const DEFAULT_MEMBERS: FamilyMember[] = [
  {
    id: "member-1",
    name: "パパ（健太）",
    email: "kenta.family@gmail.com",
    color: "#2563eb",
    roleLabel: "総合病院（3交代シフト）",
    defaultTargetName: "佐藤 健太",
  },
  {
    id: "member-2",
    name: "ママ（美咲）",
    email: "misaki.family@gmail.com",
    color: "#db2777",
    roleLabel: "ドラッグストア（パート）",
    defaultTargetName: "佐藤 美咲",
  },
  {
    id: "member-3",
    name: "長女（陽菜）",
    email: "hina.family@gmail.com",
    color: "#059669",
    roleLabel: "カフェ（アルバイト）",
    defaultTargetName: "佐藤 陽菜",
  },
];

function generateInitialShifts(): ShiftEntry[] {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");

  return [
    {
      id: "init-1",
      memberId: "member-1",
      date: `${year}-${month}-01`,
      rawSymbol: "日",
      label: "日勤",
      startTime: "08:30",
      endTime: "17:30",
      isOff: false,
      sourceWorkplace: "病棟勤務表",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "init-2",
      memberId: "member-2",
      date: `${year}-${month}-01`,
      rawSymbol: "9-15",
      label: "パート勤務",
      startTime: "09:00",
      endTime: "15:00",
      isOff: false,
      sourceWorkplace: "店舗シフト表",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "init-3",
      memberId: "member-1",
      date: `${year}-${month}-02`,
      rawSymbol: "夜",
      label: "夜勤",
      startTime: "16:30",
      endTime: "09:00",
      isOff: false,
      sourceWorkplace: "病棟勤務表",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "init-4",
      memberId: "member-3",
      date: `${year}-${month}-02`,
      rawSymbol: "17:00-21:30",
      label: "バイト",
      startTime: "17:00",
      endTime: "21:30",
      isOff: false,
      sourceWorkplace: "カフェシフト",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "init-5",
      memberId: "member-1",
      date: `${year}-${month}-03`,
      rawSymbol: "明",
      label: "夜勤明け",
      startTime: "00:00",
      endTime: "09:00",
      isOff: false,
      sourceWorkplace: "病棟勤務表",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "init-6",
      memberId: "member-2",
      date: `${year}-${month}-03`,
      rawSymbol: "公",
      label: "公休",
      startTime: "",
      endTime: "",
      isOff: true,
      sourceWorkplace: "店舗シフト表",
      updatedAt: new Date().toISOString(),
    },
  ];
}

export function getDb(): AppDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initialDb: AppDatabase = {
      familyName: "佐藤ファミリー",
      inviteCode: "SATO-FAMILY-2026",
      members: DEFAULT_MEMBERS,
      symbolMasters: DEFAULT_SYMBOLS,
      shifts: generateInitialShifts(),
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initialDb, null, 2), "utf-8");
    return initialDb;
  }
  const raw = fs.readFileSync(DB_PATH, "utf-8");
  return JSON.parse(raw) as AppDatabase;
}

export function saveDb(db: AppDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf-8");
}
