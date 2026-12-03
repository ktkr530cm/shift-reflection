import {
  ExtractedPersonShift,
  FamilyMember,
  ShiftSymbolMaster,
} from "@/types/shift";

// 2025〜2028年の日本の固定祝日・ハッピーマンデー・春分秋分を含む祝日セット
const JAPAN_HOLIDAYS = new Set<string>([
  // 2026年
  "2026-01-01", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20",
  "2026-04-29", "2026-05-03", "2026-05-04", "2026-05-05", "2026-05-06",
  "2026-07-20", "2026-08-11", "2026-09-21", "2026-09-22", "2026-09-23",
  "2026-10-12", "2026-11-03", "2026-11-23",
  // 2027年
  "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21",
  "2027-03-22", "2027-04-29", "2027-05-03", "2027-05-04", "2027-05-05",
  "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11",
  "2027-11-03", "2027-11-23",
  // 2028年
  "2028-01-01", "2028-01-10", "2028-02-11", "2028-02-23", "2028-03-20",
  "2028-04-29", "2028-05-03", "2028-05-04", "2028-05-05", "2028-07-17",
  "2028-08-11", "2028-09-18", "2028-09-22", "2028-10-09", "2028-11-03",
  "2028-11-23",
]);

export function isWeekendOrHoliday(dateStr: string): boolean {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  if (day === 0 || day === 6) return true;
  return JAPAN_HOLIDAYS.has(dateStr);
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
  workplaceTitle?: string
): ExtractedPersonShift[] {
  const {
    fillWeekdayAsWork,
    weekdayBlankType,
    fillHolidayAsOff,
    holidayBlankType,
  } = resolveMemberBlankFlags(member);
  if (!fillWeekdayAsWork && !fillHolidayAsOff) return shifts;
  // 週ごとの担当表の場合は日別の日勤・休日補完を行わない
  if (workplaceTitle && workplaceTitle.includes("担当表")) {
    return shifts;
  }
  if (!yearMonth || !/^\d{4}-\d{2}$/.test(yearMonth)) {
    return shifts;
  }

  const [year, month] = yearMonth.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();

  const dayShiftMaster = symbolMasters.find((s) => s.symbol === "日" || s.label === "日勤");
  const defaultDayStart = dayShiftMaster?.startTime || "08:30";
  const defaultDayEnd = dayShiftMaster?.endTime || "17:30";

  // 既存シフトを日付ごとにグループ化（同日に複数役割がある場合も保持）
  const byDate = new Map<string, ExtractedPersonShift[]>();
  for (const s of shifts) {
    const arr = byDate.get(s.date) || [];
    arr.push(s);
    byDate.set(s.date, arr);
  }

  const result: ExtractedPersonShift[] = [];

  // 対象月の前月末・翌月初で抽出された日があればそれも結果に含める
  for (const s of shifts) {
    if (!s.date.startsWith(yearMonth)) {
      result.push(s);
    }
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${yearMonth}-${String(d).padStart(2, "0")}`;
    const existing = byDate.get(dateStr);
    if (existing && existing.length > 0) {
      result.push(...existing);
      continue;
    }

    const isHol = isWeekendOrHoliday(dateStr);

    if (isHol && fillHolidayAsOff) {
      const isOff = holidayBlankType === "off";
      result.push({
        date: dateStr,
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
        rawText: "未記載(平日)",
        normalizedLabel: isOff ? "休日" : "日勤",
        startTime: isOff ? "" : defaultDayStart,
        endTime: isOff ? "" : defaultDayEnd,
        isOff,
      });
    }
  }

  result.sort((a, b) => a.date.localeCompare(b.date));
  return result;
}
