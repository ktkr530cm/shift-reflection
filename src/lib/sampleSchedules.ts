import { ExtractedScheduleResult } from "@/types/shift";

export type SampleTemplateType = "hospital" | "retail" | "cafe";

export interface SampleSchedulePreset {
  id: SampleTemplateType;
  title: string;
  subtitle: string;
  badge: string;
  targetMemberId: string;
  defaultPersonName: string;
}

export const SAMPLE_PRESETS: SampleSchedulePreset[] = [
  {
    id: "hospital",
    title: "パターンA：総合病院の縦横マトリクス勤務表",
    subtitle: "「日・夜・明・早・公」などの記号が並ぶ看護・介護系シフト表（パパ：佐藤 健太を含む5名分）",
    badge: "記号マトリクス型",
    targetMemberId: "member-1",
    defaultPersonName: "佐藤 健太",
  },
  {
    id: "retail",
    title: "パターンB：ドラッグストアの時間帯記載シフト表",
    subtitle: "「9-15」「13-21」「休」など時刻が直接書かれた店舗シフト表（ママ：佐藤 美咲を含む4名分）",
    badge: "時間帯テキスト型",
    targetMemberId: "member-2",
    defaultPersonName: "佐藤 美咲",
  },
  {
    id: "cafe",
    title: "パターンC：カフェのアルバイト週間・月間シフト表",
    subtitle: "「A勤」「B勤」「17:00-21:30」などが混在する飲食店シフト表（長女：佐藤 陽菜を含む4名分）",
    badge: "アルファベット＋時間型",
    targetMemberId: "member-3",
    defaultPersonName: "佐藤 陽菜",
  },
];

/**
 * ブラウザ上のCanvasを使って実際にリアルな勤務表PNG画像（DataURL）を描画生成する
 * → そのままGemini Vision APIにアップロードして本物の画像OCRテストが可能！
 */
export function renderSampleScheduleCanvas(
  type: SampleTemplateType,
  yearMonth: string
): { dataUrl: string; mockExtracted: ExtractedScheduleResult } {
  const [yearStr, monthStr] = yearMonth.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);

  const canvas = document.createElement("canvas");
  canvas.width = 1100;
  canvas.height = 540;
  const ctx = canvas.getContext("2d")!;

  // 背景
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const daysToShow = 14; // 見やすくかつ十分な1日〜14日分を描画

  if (type === "hospital") {
    // 病院マトリクス表
    ctx.fillStyle = "#1e3a8a";
    ctx.fillRect(0, 0, canvas.width, 65);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`医療法人さくら総合病院 3階東病棟 勤務表 (${year}年${month}月前半)`, 24, 42);

    const staffRows = [
      { name: "高橋 由美", cells: ["日", "日", "公", "早", "日", "夜", "明", "公", "日", "早", "公", "日", "夜", "明"] },
      { name: "佐藤 健太", cells: ["日", "夜", "明", "公", "早", "日", "日", "公", "夜", "明", "公", "早", "日", "公"] },
      { name: "鈴木 健一", cells: ["公", "早", "日", "夜", "明", "公", "早", "日", "日", "公", "夜", "明", "公", "日"] },
      { name: "渡辺 彩香", cells: ["早", "公", "日", "日", "公", "早", "夜", "明", "公", "日", "日", "公", "早", "夜"] },
      { name: "伊藤 翔太", cells: ["夜", "明", "公", "日", "遅", "公", "日", "早", "公", "夜", "明", "日", "公", "早"] },
    ];

    const startX = 24;
    const startY = 90;
    const nameColW = 160;
    const cellW = 62;
    const rowH = 54;

    // ヘッダー
    ctx.fillStyle = "#eff6ff";
    ctx.fillRect(startX, startY, nameColW + cellW * daysToShow, rowH);
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(startX, startY, nameColW + cellW * daysToShow, rowH * (staffRows.length + 1));

    ctx.fillStyle = "#1e293b";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText("職員氏名", startX + 35, startY + 33);

    for (let d = 1; d <= daysToShow; d++) {
      const x = startX + nameColW + (d - 1) * cellW;
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, startY + rowH * (staffRows.length + 1));
      ctx.stroke();
      ctx.fillStyle = "#1e293b";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText(`${d}日`, x + 15, startY + 33);
    }

    staffRows.forEach((row, rIdx) => {
      const y = startY + (rIdx + 1) * rowH;
      if (row.name === "佐藤 健太") {
        ctx.fillStyle = "#fef9c3";
        ctx.fillRect(startX + 1, y + 1, nameColW + cellW * daysToShow - 2, rowH - 2);
      }
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(startX + nameColW + cellW * daysToShow, y);
      ctx.stroke();

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 17px sans-serif";
      ctx.fillText(row.name, startX + 20, y + 34);

      row.cells.forEach((sym, cIdx) => {
        const x = startX + nameColW + cIdx * cellW;
        ctx.font = "bold 19px sans-serif";
        if (sym === "公") ctx.fillStyle = "#dc2626";
        else if (sym === "夜" || sym === "明") ctx.fillStyle = "#7c3aed";
        else if (sym === "早") ctx.fillStyle = "#059669";
        else ctx.fillStyle = "#1d4ed8";
        ctx.fillText(sym, x + 21, y + 35);
      });
    });

    // 凡例
    ctx.fillStyle = "#334155";
    ctx.font = "15px sans-serif";
    ctx.fillText(
      "【凡例】 日:日勤(08:30-17:30) / 早:早番(07:00-16:00) / 遅:遅番(12:00-21:00) / 夜:夜勤(16:30-09:00) / 明:夜勤明け / 公:公休",
      startX,
      465
    );

    const symbolLookup: Record<string, { label: string; start: string; end: string; isOff: boolean }> = {
      日: { label: "日勤", start: "08:30", end: "17:30", isOff: false },
      早: { label: "早番", start: "07:00", end: "16:00", isOff: false },
      遅: { label: "遅番", start: "12:00", end: "21:00", isOff: false },
      夜: { label: "夜勤", start: "16:30", end: "09:00", isOff: false },
      明: { label: "夜勤明け", start: "00:00", end: "09:00", isOff: false },
      公: { label: "公休", start: "", end: "", isOff: true },
    };

    const mockExtracted: ExtractedScheduleResult = {
      workplaceTitle: `さくら総合病院 3階東病棟 (${year}年${month}月)`,
      yearMonth,
      notes: "日=08:30-17:30, 早=07:00-16:00, 夜=16:30-09:00, 明=夜勤明け, 公=公休",
      detectedPeople: staffRows.map((row) => ({
        name: row.name,
        shifts: row.cells.map((sym, idx) => {
          const day = String(idx + 1).padStart(2, "0");
          const info = symbolLookup[sym] || { label: sym, start: "", end: "", isOff: false };
          return {
            date: `${yearMonth}-${day}`,
            rawText: sym,
            normalizedLabel: info.label,
            startTime: info.start,
            endTime: info.end,
            isOff: info.isOff,
          };
        }),
      })),
    };

    return { dataUrl: canvas.toDataURL("image/png"), mockExtracted };
  }

  if (type === "retail") {
    // ドラッグストアの時間帯シフト表
    ctx.fillStyle = "#be185d";
    ctx.fillRect(0, 0, canvas.width, 65);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`スマイル薬局 駅前店 パート・社員シフト表 (${year}年${month}月)`, 24, 42);

    const staffRows = [
      { name: "山本 店長", cells: ["9-18", "9-18", "休", "9-18", "12-21", "9-18", "9-18", "休", "9-18", "9-18", "休", "12-21", "9-18", "9-18"] },
      { name: "佐藤 美咲", cells: ["9-15", "休", "9-15", "10-16", "休", "9-15", "休", "9-15", "10-16", "休", "9-15", "9-15", "休", "10-16"] },
      { name: "中村 恵子", cells: ["休", "13-19", "13-19", "休", "9-15", "13-19", "9-15", "休", "13-19", "9-15", "13-19", "休", "9-15", "休"] },
      { name: "小林 誠", cells: ["13-21", "13-21", "9-18", "休", "13-21", "休", "13-21", "9-18", "休", "13-21", "13-21", "9-18", "13-21", "休"] },
    ];

    const startX = 24;
    const startY = 95;
    const nameColW = 150;
    const cellW = 63;
    const rowH = 62;

    ctx.fillStyle = "#fdf2f8";
    ctx.fillRect(startX, startY, nameColW + cellW * daysToShow, rowH);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(startX, startY, nameColW + cellW * daysToShow, rowH * (staffRows.length + 1));

    ctx.fillStyle = "#831843";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText("スタッフ名", startX + 28, startY + 37);

    for (let d = 1; d <= daysToShow; d++) {
      const x = startX + nameColW + (d - 1) * cellW;
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, startY + rowH * (staffRows.length + 1));
      ctx.stroke();
      ctx.fillStyle = "#831843";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText(`${month}/${d}`, x + 14, startY + 37);
    }

    staffRows.forEach((row, rIdx) => {
      const y = startY + (rIdx + 1) * rowH;
      if (row.name === "佐藤 美咲") {
        ctx.fillStyle = "#fce7f3";
        ctx.fillRect(startX + 1, y + 1, nameColW + cellW * daysToShow - 2, rowH - 2);
      }
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(startX + nameColW + cellW * daysToShow, y);
      ctx.stroke();

      ctx.fillStyle = "#1e293b";
      ctx.font = "bold 17px sans-serif";
      ctx.fillText(row.name, startX + 20, y + 38);

      row.cells.forEach((txt, cIdx) => {
        const x = startX + nameColW + cIdx * cellW;
        ctx.font = "bold 15px sans-serif";
        ctx.fillStyle = txt === "休" ? "#ef4444" : "#0f172a";
        ctx.fillText(txt, txt === "休" ? x + 22 : x + 10, y + 38);
      });
    });

    const parseTimeRange = (txt: string) => {
      if (txt === "休") {
        return { label: "休み", start: "", end: "", isOff: true };
      }
      const [s, e] = txt.split("-");
      const start = `${s.padStart(2, "0")}:00`;
      const end = `${e.padStart(2, "0")}:00`;
      return { label: `${txt}勤務`, start, end, isOff: false };
    };

    const mockExtracted: ExtractedScheduleResult = {
      workplaceTitle: `スマイル薬局 駅前店 (${year}年${month}月)`,
      yearMonth,
      notes: "セル内に開始-終了時刻が直接記載されたフォーマット",
      detectedPeople: staffRows.map((row) => ({
        name: row.name,
        shifts: row.cells.map((txt, idx) => {
          const day = String(idx + 1).padStart(2, "0");
          const info = parseTimeRange(txt);
          return {
            date: `${yearMonth}-${day}`,
            rawText: txt,
            normalizedLabel: info.label,
            startTime: info.start,
            endTime: info.end,
            isOff: info.isOff,
          };
        }),
      })),
    };

    return { dataUrl: canvas.toDataURL("image/png"), mockExtracted };
  }

  // パターンC: カフェのバイトシフト表
  ctx.fillStyle = "#065f46";
  ctx.fillRect(0, 0, canvas.width, 65);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText(`Cafe Green Leaf スタッフシフト表 (${year}年${month}月)`, 24, 42);

  const staffRows = [
    { name: "吉田 拓海", cells: ["A", "A", "休", "B", "A", "A", "休", "A", "B", "休", "A", "A", "B", "休"] },
    { name: "佐藤 陽菜", cells: ["休", "17-21", "A", "休", "17-21", "B", "A", "休", "17-21", "17-21", "休", "A", "休", "B"] },
    { name: "松本 莉子", cells: ["B", "休", "B", "A", "休", "17-21", "B", "B", "休", "A", "B", "休", "A", "17-21"] },
    { name: "井上 蓮", cells: ["17-21", "B", "休", "17-21", "B", "休", "17-21", "A", "休", "B", "17-21", "B", "休", "A"] },
  ];

  const startX = 24;
  const startY = 95;
  const nameColW = 150;
  const cellW = 63;
  const rowH = 60;

  ctx.fillStyle = "#ecfdf5";
  ctx.fillRect(startX, startY, nameColW + cellW * daysToShow, rowH);
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(startX, startY, nameColW + cellW * daysToShow, rowH * (staffRows.length + 1));

  ctx.fillStyle = "#064e3b";
  ctx.font = "bold 16px sans-serif";
  ctx.fillText("Name", startX + 42, startY + 37);

  for (let d = 1; d <= daysToShow; d++) {
    const x = startX + nameColW + (d - 1) * cellW;
    ctx.beginPath();
    ctx.moveTo(x, startY);
    ctx.lineTo(x, startY + rowH * (staffRows.length + 1));
    ctx.stroke();
    ctx.fillStyle = "#064e3b";
    ctx.font = "bold 15px sans-serif";
    ctx.fillText(`${d}日`, x + 15, startY + 37);
  }

  staffRows.forEach((row, rIdx) => {
    const y = startY + (rIdx + 1) * rowH;
    if (row.name === "佐藤 陽菜") {
      ctx.fillStyle = "#d1fae5";
      ctx.fillRect(startX + 1, y + 1, nameColW + cellW * daysToShow - 2, rowH - 2);
    }
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(startX + nameColW + cellW * daysToShow, y);
    ctx.stroke();

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 17px sans-serif";
    ctx.fillText(row.name, startX + 20, y + 36);

    row.cells.forEach((txt, cIdx) => {
      const x = startX + nameColW + cIdx * cellW;
      ctx.font = "bold 15px sans-serif";
      ctx.fillStyle = txt === "休" ? "#ef4444" : "#065f46";
      ctx.fillText(txt, txt.length === 1 ? x + 23 : x + 10, y + 36);
    });
  });

  ctx.fillStyle = "#334155";
  ctx.font = "15px sans-serif";
  ctx.fillText(
    "※ A: 早番(08:00-17:00) / B: 遅番(11:00-20:00) / 17-21: 夕方バイト(17:00-21:00) / 休: OFF",
    startX,
    440
  );

  const parseCafeCell = (txt: string) => {
    if (txt === "休") return { label: "休み", start: "", end: "", isOff: true };
    if (txt === "A") return { label: "A勤(早番)", start: "08:00", end: "17:00", isOff: false };
    if (txt === "B") return { label: "B勤(遅番)", start: "11:00", end: "20:00", isOff: false };
    return { label: "夕方バイト", start: "17:00", end: "21:00", isOff: false };
  };

  const mockExtracted: ExtractedScheduleResult = {
    workplaceTitle: `Cafe Green Leaf (${year}年${month}月)`,
    yearMonth,
    notes: "A=08:00-17:00, B=11:00-20:00, 17-21=17:00-21:00",
    detectedPeople: staffRows.map((row) => ({
      name: row.name,
      shifts: row.cells.map((txt, idx) => {
        const day = String(idx + 1).padStart(2, "0");
        const info = parseCafeCell(txt);
        return {
          date: `${yearMonth}-${day}`,
          rawText: txt,
          normalizedLabel: info.label,
          startTime: info.start,
          endTime: info.end,
          isOff: info.isOff,
        };
      }),
    })),
  };

  return { dataUrl: canvas.toDataURL("image/png"), mockExtracted };
}
