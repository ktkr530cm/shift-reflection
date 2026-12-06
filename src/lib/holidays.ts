import {
  ExtractedPersonShift,
  FamilyMember,
  ShiftSymbolMaster,
} from "@/types/shift";

// 2026〜2028年の日本の固定祝日・ハッピーマンデー・春分秋分を含む祝日名称マップ
const JAPAN_HOLIDAY_NAMES: Record<string, string> = {
  // 2026年
  "2026-01-01": "元日",
  "2026-01-12": "成人の日",
  "2026-02-11": "建国記念の日",
  "2026-02-23": "天皇誕生日",
  "2026-03-20": "春分の日",
  "2026-04-29": "昭和の日",
  "2026-05-03": "憲法記念日",
  "2026-05-04": "みどりの日",
  "2026-05-05": "こどもの日",
  "2026-05-06": "振替休日",
  "2026-07-20": "海の日",
  "2026-08-11": "山の日",
  "2026-09-21": "敬老の日",
  "2026-09-22": "国民の休日",
  "2026-09-23": "秋分の日",
  "2026-10-12": "スポーツの日",
  "2026-11-03": "文化の日",
  "2026-11-23": "勤労感謝の日",
  // 2027年
  "2027-01-01": "元日",
  "2027-01-11": "成人の日",
  "2027-02-11": "建国記念の日",
  "2027-02-23": "天皇誕生日",
  "2027-03-21": "春分の日",
  "2027-03-22": "振替休日",
  "2027-04-29": "昭和の日",
  "2027-05-03": "憲法記念日",
  "2027-05-04": "みどりの日",
  "2027-05-05": "こどもの日",
  "2027-07-19": "海の日",
  "2027-08-11": "山の日",
  "2027-09-20": "敬老の日",
  "2027-09-23": "秋分の日",
  "2027-10-11": "スポーツの日",
  "2027-11-03": "文化の日",
  "2027-11-23": "勤労感謝の日",
  // 2028年
  "2028-01-01": "元日",
  "2028-01-10": "成人の日",
  "2028-02-11": "建国記念の日",
  "2028-02-23": "天皇誕生日",
  "2028-03-20": "春分の日",
  "2028-04-29": "昭和の日",
  "2028-05-03": "憲法記念日",
  "2028-05-04": "みどりの日",
  "2028-05-05": "こどもの日",
  "2028-07-17": "海の日",
  "2028-08-11": "山の日",
  "2028-09-18": "敬老の日",
  "2028-09-22": "秋分の日",
  "2028-10-09": "スポーツの日",
  "2028-11-03": "文化の日",
  "2028-11-23": "勤労感謝の日",
};

const JAPAN_HOLIDAYS = new Set<string>(Object.keys(JAPAN_HOLIDAY_NAMES));

export function getJapaneseHolidayName(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  return JAPAN_HOLIDAY_NAMES[dateStr] ?? null;
}

// 年末年始の指定休日（12/29〜1/3）
const YEAR_END_NEW_YEAR_MMDD = new Set<string>([
  "12-29",
  "12-30",
  "12-31",
  "01-01",
  "01-02",
  "01-03",
]);

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

export function getDayOfWeekJa(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS_JA[dt.getUTCDay()] || "";
}

export function isWeekendOrHoliday(
  dateStr: string,
  customHolidays?: Set<string>
): boolean {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  if (day === 0 || day === 6) return true;
  if (JAPAN_HOLIDAYS.has(dateStr)) return true;
  if (YEAR_END_NEW_YEAR_MMDD.has(dateStr.slice(5))) return true;
  if (customHolidays && customHolidays.has(dateStr)) return true;
  return false;
}

export function resolveMemberBlankFlags(member?: Partial<FamilyMember> | null): {
  fillWeekdayAsWork: boolean;
  weekdayBlankType: "work" | "off";
  fillHolidayAsOff: boolean;
  holidayBlankType: "off" | "work";
} {
  if (!member) {
    return {
      fillWeekdayAsWork: false,
      weekdayBlankType: "work",
      fillHolidayAsOff: false,
      holidayBlankType: "off",
    };
  }
  const weekdayBlankType = member.weekdayBlankType || "work";
  const holidayBlankType = member.holidayBlankType || "off";
  if (
    typeof member.fillWeekdayAsWork === "boolean" ||
    typeof member.fillHolidayAsOff === "boolean"
  ) {
    return {
      fillWeekdayAsWork: Boolean(member.fillWeekdayAsWork),
      weekdayBlankType,
      fillHolidayAsOff: Boolean(member.fillHolidayAsOff),
      holidayBlankType,
    };
  }
  if (member.blankDayRule === "weekday_work_holiday_off") {
    return {
      fillWeekdayAsWork: true,
      weekdayBlankType: "work",
      fillHolidayAsOff: true,
      holidayBlankType: "off",
    };
  }
  if (member.blankDayRule === "holiday_blank_off") {
    return {
      fillWeekdayAsWork: false,
      weekdayBlankType: "work",
      fillHolidayAsOff: true,
      holidayBlankType: "off",
    };
  }
  return {
    fillWeekdayAsWork: false,
    weekdayBlankType: "work",
    fillHolidayAsOff: false,
    holidayBlankType: "off",
  };
}

export function applyBlankDayRule(
  shifts: ExtractedPersonShift[],
  yearMonth: string,
  member: FamilyMember | undefined,
  symbolMasters: ShiftSymbolMaster[],
  workplaceTitle?: string,
  customHolidays?: Set<string>,
  nextMonthEndDay?: number
): ExtractedPersonShift[] {
  const withDayOfWeek = (s: ExtractedPersonShift): ExtractedPersonShift => ({
    ...s,
    dayOfWeek: s.dayOfWeek || getDayOfWeekJa(s.date),
  });

  const {
    fillWeekdayAsWork,
    weekdayBlankType,
    fillHolidayAsOff,
    holidayBlankType,
  } = resolveMemberBlankFlags(member);
  if (!fillWeekdayAsWork && !fillHolidayAsOff) {
    return shifts.map(withDayOfWeek);
  }
  // 週ごとの担当表の場合は日別の日勤・休日補完を行わない
  if (workplaceTitle && workplaceTitle.includes("担当表")) {
    return shifts.map(withDayOfWeek);
  }
  if (!yearMonth || !/^\d{4}-\d{2}$/.test(yearMonth)) {
    return shifts.map(withDayOfWeek);
  }

  const [year, month] = yearMonth.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  // 翌月（例: 2026-12 の翌月は 2027-01）の年月と、シフト表に含まれる翌月最終日を算出
  const nextMonthDt = new Date(Date.UTC(year, month, 1));
  const nextYear = nextMonthDt.getUTCFullYear();
  const nextMonth = nextMonthDt.getUTCMonth() + 1;
  const nextYearMonth = `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
  const daysInNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();

  let effectiveNextEndDay =
    typeof nextMonthEndDay === "number" && nextMonthEndDay > 0
      ? Math.min(Math.floor(nextMonthEndDay), daysInNextMonth)
      : 0;
  for (const s of shifts) {
    if (s.date.startsWith(`${nextYearMonth}-`)) {
      const d = Number(s.date.slice(8, 10));
      if (d > effectiveNextEndDay && d <= daysInNextMonth) {
        effectiveNextEndDay = d;
      }
    }
  }

  const dayShiftMaster = symbolMasters.find((s) => s.symbol === "日" || s.label === "日勤");
  const defaultDayStart = dayShiftMaster?.startTime || "08:30";
  const defaultDayEnd = dayShiftMaster?.endTime || "17:30";

  // 既存シフトを日付ごとにグループ化（同日に複数役割がある場合も保持）
  const byDate = new Map<string, ExtractedPersonShift[]>();
  for (const s of shifts) {
    const arr = byDate.get(s.date) || [];
    arr.push(withDayOfWeek(s));
    byDate.set(s.date, arr);
  }

  const result: ExtractedPersonShift[] = [];
  const handledDates = new Set<string>();

  const pushOrFillDate = (dateStr: string) => {
    handledDates.add(dateStr);
    const existing = byDate.get(dateStr);
    if (existing && existing.length > 0) {
      result.push(...existing);
      return;
    }

    const isHol = isWeekendOrHoliday(dateStr, customHolidays);
    const dayOfWeek = getDayOfWeekJa(dateStr);

    if (isHol && fillHolidayAsOff) {
      const isOff = holidayBlankType === "off";
      result.push({
        date: dateStr,
        dayOfWeek,
        rawText: "未記載(土日祝)",
        normalizedLabel: isOff ? "休日" : "日勤",
        startTime: isOff ? "" : defaultDayStart,
        endTime: isOff ? "" : defaultDayEnd,
        isOff,
      });
    } else if (!isHol && fillWeekdayAsWork) {
      const isOff = weekdayBlankType === "off";
      result.push({
        date: dateStr,
        dayOfWeek,
        rawText: "未記載(平日)",
        normalizedLabel: isOff ? "休日" : "日勤",
        startTime: isOff ? "" : defaultDayStart,
        endTime: isOff ? "" : defaultDayEnd,
        isOff,
      });
    }
  };

  // 対象月の1日〜末日を補完
  for (let d = 1; d <= daysInMonth; d++) {
    pushOrFillDate(`${yearMonth}-${String(d).padStart(2, "0")}`);
  }

  // シフト表に翌月分が含まれている場合は翌月1日〜翌月最終日まで補完して翌月カレンダーにも反映
  for (let d = 1; d <= effectiveNextEndDay; d++) {
    pushOrFillDate(`${nextYearMonth}-${String(d).padStart(2, "0")}`);
  }

  // 上記範囲外（前月末など）で抽出された日があれば重複しないように結果に含める
  for (const s of shifts) {
    if (!handledDates.has(s.date)) {
      result.push(withDayOfWeek(s));
    }
  }

  result.sort((a, b) => a.date.localeCompare(b.date));
  return result;
}
