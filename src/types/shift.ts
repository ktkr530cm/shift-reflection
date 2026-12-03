export type BlankDayRule =
  | "none"
  | "weekday_work_holiday_off"
  | "holiday_blank_off";

export interface FamilyMember {
  id: string;
  name: string;
  email: string;
  color: string; // Tailwind or hex color e.g. "#3b82f6"
  roleLabel: string; // e.g. "パパ (病院勤務)", "ママ (スーパー)", "長女 (カフェバイト)"
  defaultTargetName?: string; // 勤務表画像に書かれている名前（例: "田中 太郎"）
  blankDayRule?: BlankDayRule; // 後方互換用
  fillWeekdayAsWork?: boolean; // 平日の未記載日を自動登録するか
  weekdayBlankType?: "work" | "off"; // 平日の未記載日の種別（デフォルト: work=日勤）
  fillHolidayAsOff?: boolean; // 土日祝日の未記載日を自動登録するか
  holidayBlankType?: "off" | "work"; // 土日祝日の未記載日の種別（デフォルト: off=休日）
}

export interface ShiftSymbolMaster {
  id: string;
  symbol: string; // 勤務表上の表記 (例: "日", "早", "遅", "夜", "A", "公", "休")
  label: string; // カレンダー表示名 (例: "日勤", "早番", "遅番", "夜勤", "公休")
  startTime: string; // "08:30" (休日の場合は "")
  endTime: string; // "17:30" (休日の場合は "")
  isOff: boolean; // 休日フラグ
  badgeColor: string; // "#dbeafe" 等
}

export interface ShiftEntry {
  id: string;
  memberId: string;
  date: string; // "YYYY-MM-DD"
  rawSymbol: string; // 画像から読み取った元の記号・文字列
  label: string; // 表示名 ("日勤", "早番", "9:00-17:00" など)
  startTime: string;
  endTime: string;
  isOff: boolean;
  note?: string;
  sourceWorkplace?: string; // どの勤務表から取り込んだか
  updatedAt: string;
}

export interface ExtractedPersonShift {
  date: string; // "YYYY-MM-DD"
  dayOfWeek?: string;
  rawText: string; // 表のセルに書かれていた文字列 ("早", "9-17", "休" など)
  normalizedLabel: string; // AIまたはマスタが解釈したラベル
  startTime: string;
  endTime: string;
  isOff: boolean;
  note?: string; // 2段セルの下段備考など
  needsReview?: boolean; // マスタ未登録の記号などの要確認フラグ
}

export interface ExtractedScheduleResult {
  workplaceTitle: string;
  yearMonth: string; // "YYYY-MM"
  nextMonthEndDay?: number; // シフト表に翌月分が含まれる場合の翌月最終日（例: 1/1〜1/2なら 2）
  detectedPeople: {
    name: string;
    shifts: ExtractedPersonShift[];
  }[];
  notes?: string;
}

export interface AppDatabase {
  familyName: string;
  inviteCode: string;
  members: FamilyMember[];
  symbolMasters: ShiftSymbolMaster[];
  shifts: ShiftEntry[];
}
