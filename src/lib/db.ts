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
  { id: "sym-11", symbol: "当直", label: "当直", startTime: "17:00", endTime: "08:30", isOff: false, badgeColor: "#16a34a" },
  { id: "sym-12", symbol: "カテ当番", label: "カテ当番", startTime: "08:30", endTime: "17:30", isOff: false, badgeColor: "#0284c7" },
  { id: "sym-13", symbol: "OPE早", label: "OPE早", startTime: "07:30", endTime: "16:30", isOff: false, badgeColor: "#ca8a04" },
  { id: "sym-14", symbol: "透析早番", label: "透析早番", startTime: "07:30", endTime: "16:30", isOff: false, badgeColor: "#0d9488" },
  { id: "sym-15", symbol: "透析日勤", label: "透析日勤", startTime: "08:30", endTime: "17:30", isOff: false, badgeColor: "#0284c7" },
  { id: "sym-16", symbol: "透析遅番", label: "透析遅番", startTime: "10:00", endTime: "19:00", isOff: false, badgeColor: "#d97706" },
  { id: "sym-6", symbol: "A", label: "A勤(早番)", startTime: "08:00", endTime: "17:00", isOff: false, badgeColor: "#0891b2" },
  { id: "sym-7", symbol: "B", label: "B勤(遅番)", startTime: "11:00", endTime: "20:00", isOff: false, badgeColor: "#ea580c" },
  { id: "sym-8", symbol: "公", label: "公休", startTime: "", endTime: "", isOff: true, badgeColor: "#94a3b8" },
  { id: "sym-9", symbol: "休", label: "休み", startTime: "", endTime: "", isOff: true, badgeColor: "#94a3b8" },
  { id: "sym-10", symbol: "有", label: "有給休暇", startTime: "", endTime: "", isOff: true, badgeColor: "#f43f5e" },
];

const DEFAULT_MEMBERS: FamilyMember[] = [
  {
    id: "member-1795965748411",
    name: "まさや",
    email: "ktkr1530cm@gmail.com",
    color: "#2563eb",
    roleLabel: "臨床工学科",
    defaultTargetName: "阿部",
    fillWeekdayAsWork: true,
    fillHolidayAsOff: true,
  },
];

export function getDb(): AppDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initialDb: AppDatabase = {
      familyName: "阿部家",
      inviteCode: "ABE-FAMILY-2026",
      members: DEFAULT_MEMBERS,
      symbolMasters: DEFAULT_SYMBOLS,
      shifts: [],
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
