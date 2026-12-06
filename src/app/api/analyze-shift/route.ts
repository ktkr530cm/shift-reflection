import { NextResponse } from "next/server";
import {
  GoogleGenAI,
  MediaResolution,
  ThinkingLevel,
  Type,
} from "@google/genai";
import { DEFAULT_MEMBERS, DEFAULT_SYMBOLS } from "@/lib/defaultData";
import { getDayOfWeekJa } from "@/lib/holidays";
import { ExtractedScheduleResult, ShiftSymbolMaster } from "@/types/shift";

function applySymbolMaster(
  rawText: string,
  aiLabel: string,
  aiStart: string,
  aiEnd: string,
  aiIsOff: boolean,
  masters: ShiftSymbolMaster[]
) {
  const cleaned = rawText.trim();
  const baseLabel = (aiLabel || cleaned).trim();
  // 表記揺れの正規化（OP早 → OPE早、カテ登板 → カテ当番、透析早番/日勤/遅番の揺れ統一）
  const normalizedInput = baseLabel
    .replace(/^OP早/i, "OPE早")
    .replace(/^カテ登板/, "カテ当番")
    .replace(/^透析[\s・]*[（(]?早番[）)]?/, "透析早番")
    .replace(/^透析[\s・]*[（(]?日勤[）)]?/, "透析日勤")
    .replace(/^透析[\s・]*[（(]?遅番[）)]?/, "透析遅番");
  // 完全一致、またはカッコ付き表記（例: "OPE早 (HBO)" → "OPE早"）の前方一致でマスタ照合
  const baseWithoutParen = normalizedInput
    .replace(/\s*[（(][^）)]*[）)]\s*/g, "")
    .trim();
  const matched = masters.find(
    (m) =>
      m.symbol === cleaned ||
      m.label === cleaned ||
      m.symbol === normalizedInput ||
      m.label === normalizedInput ||
      m.symbol === baseWithoutParen ||
      m.label === baseWithoutParen
  );
  if (matched) {
    // カッコ付きの補足情報（例: "(HBO)", "(カテ)"）があればラベルに残す
    const parenMatch =
      normalizedInput.match(/[（(][^）)]+[）)]/) ||
      cleaned.match(/[（(][^）)]+[）)]/);
    const finalLabel = parenMatch
      ? `${matched.label}${parenMatch[0]}`
      : matched.label;
    return {
      normalizedLabel: finalLabel,
      startTime: aiStart || matched.startTime,
      endTime: aiEnd || matched.endTime,
      isOff: matched.isOff,
    };
  }
  return {
    normalizedLabel: normalizedInput || cleaned,
    startTime: aiStart || "",
    endTime: aiEnd || "",
    isOff: aiIsOff,
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      imageBase64,
      mimeType,
      yearMonth,
      customApiKey,
      targetPersonHint,
      scheduleKind,
      isMatrixCropped,
      mode,
      symbolMasters: incomingSymbolMasters,
    } = body;

    const symbolMasters: ShiftSymbolMaster[] =
      Array.isArray(incomingSymbolMasters) && incomingSymbolMasters.length > 0
        ? incomingSymbolMasters
        : DEFAULT_SYMBOLS;
    const apiKey = (customApiKey || process.env.GEMINI_API_KEY || "").trim();

    if (!imageBase64) {
      return NextResponse.json(
        { error: "画像データがありません。" },
        { status: 400 }
      );
    }

    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY が設定されていません。画面右上の「Gemini API設定」からGemini APIキーを入力するか、.env.local に GEMINI_API_KEY を設定してください。",
          missingApiKey: true,
        },
        { status: 400 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const trimmedHint = (targetPersonHint || "").trim();

    // マトリクス切り出し用のY座標自動検出モード（高速・軽量）
    if (mode === "detectMatrixRows") {
      const targetName =
        trimmedHint || DEFAULT_MEMBERS[0]?.defaultTargetName || "阿部";
      const base64CleanDetect = imageBase64.replace(/^data:[^;]+;base64,/, "");
      const detectPrompt = `
この勤務表画像について、画像全体の高さを 0〜1000 としたときの正規化Y座標（ymin〜ymax）を返してください。
1. 日付ヘッダー行（1日〜31日・曜日が並んでいる横帯）の Y範囲: header_ymin, header_ymax
2. 対象スタッフ「${targetName}」の行（左端の氏名「${targetName}」から右端までの横帯）の Y範囲: row_ymin, row_ymax
※ 上下の罫線・文字が切れないよう少し余裕を含め、JSONのみで返してください。
`.trim();
      const detectSchema = {
        type: Type.OBJECT,
        properties: {
          header_ymin: { type: Type.INTEGER },
          header_ymax: { type: Type.INTEGER },
          row_ymin: { type: Type.INTEGER },
          row_ymax: { type: Type.INTEGER },
        },
        required: ["header_ymin", "header_ymax", "row_ymin", "row_ymax"],
      };
      const detectModels = [
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-3.8-flash",
        "gemini-3.8-flash-lite",
      ];
      let detectRes: any = null;
      let detectLastErr: any = null;

      const tryDetect = async (modelName: string) => {
        try {
          return await ai.models.generateContent({
            model: modelName,
            contents: [
              {
                role: "user",
                parts: [
                  { text: detectPrompt },
                  {
                    inlineData: {
                      mimeType: mimeType || "image/jpeg",
                      data: base64CleanDetect,
                    },
                  },
                ],
              },
            ],
            config: {
              temperature: 0,
              responseMimeType: "application/json",
              responseSchema: detectSchema,
              ...(modelName.includes("2.5")
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : {}),
            },
          });
        } catch (err: any) {
          detectLastErr = err;
          const msg = String(err?.message || "");
          if (
            msg.includes("401") ||
            msg.includes("API key not valid") ||
            msg.includes("UNAUTHENTICATED")
          ) {
            throw err;
          }
          return null;
        }
      };

      for (const m of detectModels) {
        detectRes = await tryDetect(m);
        if (detectRes) break;
      }

      if (!detectRes) {
        try {
          const pager = await ai.models.list();
          for await (const m of pager) {
            const id = (m.name || "").replace(/^models\//, "");
            if (
              id.includes("gemini") &&
              id.includes("flash") &&
              !id.includes("tts") &&
              !id.includes("image") &&
              !detectModels.includes(id)
            ) {
              detectRes = await tryDetect(id);
              if (detectRes) break;
            }
          }
        } catch {
          // ignore
        }
      }

      if (!detectRes) {
        const errDetail = detectLastErr?.message
          ? `（${String(detectLastErr.message).slice(0, 120)}）`
          : "";
        return NextResponse.json(
          {
            error: `行位置の自動検出に失敗しました${errDetail}。手動スライダーで調整してください。`,
          },
          { status: 500 }
        );
      }

      const coords = JSON.parse(detectRes.text || "{}") as {
        header_ymin: number;
        header_ymax: number;
        row_ymin: number;
        row_ymax: number;
      };
      const clampPct = (v: number) =>
        Math.round(Math.max(0, Math.min(100, v / 10)) * 10) / 10;
      const hMin = Math.min(coords.header_ymin ?? 15, coords.header_ymax ?? 75);
      const hMax = Math.max(coords.header_ymin ?? 15, coords.header_ymax ?? 75);
      const rMin = Math.min(coords.row_ymin ?? 400, coords.row_ymax ?? 450);
      const rMax = Math.max(coords.row_ymin ?? 400, coords.row_ymax ?? 450);

      const headerTop = clampPct(Math.max(0, hMin - 4));
      const headerBottom = Math.max(
        headerTop + 1.5,
        clampPct(Math.min(1000, hMax + 4))
      );
      const rowTop = clampPct(Math.max(0, rMin - 4));
      const rowBottom = Math.max(
        rowTop + 1.5,
        clampPct(Math.min(1000, rMax + 4))
      );

      return NextResponse.json({
        ranges: {
          headerTop,
          headerBottom: Math.min(100, headerBottom),
          rowTop,
          rowBottom: Math.min(100, rowBottom),
        },
      });
    }

    const targetRule = trimmedHint
      ? `【対象者】「${trimmedHint}」、および**赤枠＋黄色背景でハイライトされたセル**のみを抽出してください。赤枠・黄色背景がない他人の行・セルは出力不要です。`
      : `【対象者】画像内に**赤枠＋黄色背景でハイライトされたセル**がある場合は、その赤枠＋黄色背景の対象者セルのみを優先してピックアップしてください（赤枠・黄色背景の強調がない表の場合は全員分を抽出し、各セルのスタッフ名を name に入れてください）。`;

    const kindInstruction =
      scheduleKind === "weekly"
        ? `この画像は「週ごとの業務担当表」です。業務が割り当てられている週について、その週に含まれる各日付（YYYY-MM-DD）を role: "週:<業務名>" として出力してください（"-" や空欄の週は出力不要）。`
        : `この画像は勤務予定表・シフト表です。画像のレイアウトを判別し、以下の該当ルールに従って文字が記載されているセル（差分）のみを漏れなく抽出してください。`;

    const croppedNotice = isMatrixCropped
      ? `【重要：切り出し結合画像モード】この画像は、横長マトリクス型の勤務割表から「上段＝日付ヘッダー行」「下段＝対象スタッフ（${trimmedHint || "対象者"}）の行」のみを赤い区切り線を挟んで上下にピッタリ結合した画像です。必ず layout: "matrix" として、上段のすべての日付列（1日〜月末＋翌月1〜3日等）と下段のセルを1対1で左から順番に1日も飛ばさず matrix_rows へ出力してください。`
      : "";

    const prompt = `
あなたは日本の勤務表画像からシフトを超高精度に抽出する専用パーサーです。

${croppedNotice}
${targetRule}
【基準年月（タイトルに年月がない場合のみ使用）】${yearMonth || "画像内の表記を優先"}

【最重要：レイアウト自動判別と1日ズレ完全防止ルール】
まず画像が **A) 縦横マトリクス型（layout: "matrix"）** か **B) カレンダー・役割ベース型／週担当表（layout: "calendar"）** かを判別してください。

■ A) 縦横マトリクス型（行＝スタッフ名、列＝1日〜31日・翌月1/1〜1/3等）の場合 → \`layout: "matrix"\`, \`matrix_rows\` を使用:
  1. **行の固定**: 左端の氏名欄から対象者（例: ${trimmedHint || "阿部 千恵"}）の行のみを対象とし、上下の別人の行（例: 鈴木 啓修、倉澤 知美 など）の記号を絶対に混同しないでください。
  2. **1マスずつの全列走査（列ズレ完全防止）**:
     - 上部の日付ヘッダー（1日〜31日、および翌月1/1〜1/3等）のすべての列について、氏名列のすぐ右隣の「1日（index 0）」から右端まで**1日も飛ばさず左から順番に全日程分**を \`cells\` 配列として出力してください。
     - **セルがグレー塗りつぶしや空白になっている日は、飛ばさずに必ず \`raw_symbol: "休み"\`（または \`""\`）として出力**し、日付とセルの1対1対応を絶対に崩さないでください（特に1日が空白の場合に飛ばさないこと）。
     - **【超重要：土日の空白を3日と誤認しないこと】**: 土・日の2日間が連続してグレー空白のとき、**空白は2列だけ**です。そのすぐ右隣の白いセルは必ず**月曜日**です（月曜日まで空白にして1日ズレを起こさないこと）。各セルごとに真上の「日付(\`day_label\`)」と「曜日(\`dow\`)」および「セル背景(\`cell_bg\`)」を必ず照合してください。
     - 列数チェック: 例として12月（31日）＋翌月1/1〜1/3の計34列ある場合、\`cells\` の要素数は必ず **34** になります。青（土）・赤（日）の週末列のインデックス位置が合っているか確認してください。
  3. **上下2段セルの読み取りルール**:
     - 各日のマスは上下2段に分かれているため、**上段に書かれているメインのシフト記号**（\`E\`, \`H\`, \`H早\`, \`H1\`, \`ON1\`, \`ON2\`, \`育短休\`, \`振休\`, \`希*\`, \`年*\`, \`休日\` 等）を \`raw_symbol\` に優先して入れてください。
     - 下段に小さな備考文字（例: \`下伊那\`, \`会議\`, \`透析委\` 等）がある場合は \`raw_symbol\` に混ぜず \`note\` フィールドに分けて入れてください（備考がない場合は \`""\`）。
  4. \`layout: "matrix"\` のときは \`assignments\` は空配列 \`[]\` にしてください。

■ B) カレンダー・役割ベース型（行＝当直・カテ当番・OPE早・透析担当[早番/日勤/遅番]・休み希望等、セル＝スタッフ名／赤枠黄色背景）または週担当表の場合 → \`layout: "calendar"\`, \`assignments\` を使用:
  1. ${kindInstruction}
  2. **赤枠＋黄色背景のセルを最優先で漏れなく全週走査すること**:
     - カレンダー全体の1週目〜最終週まで、すべての行・列を1マスずつ確認し、**赤枠で囲まれ黄色背景になっているセル**（および対象者名が書かれたセル）を1つも漏らさずピックアップしてください。
     - そのセルの列の最上段にある日付番号と、左端の行ラベルを必ず縦横に正確に照合して日付と役割を確定してください。
     - **月跨ぎの日付に注意**: 1週目の左端に前月末（例: 29, 30）や、最終週の右端に翌月初（例: 1, 2）が含まれている場合があります。そこに赤枠＋黄色背景の対象者がある場合は、タイトルの年月から正しく前月・翌月（年跨ぎも含む）を判定して \`YYYY-MM-DD\` を出力してください（例: 2026年12月の表の最終週の「1」は \`2027-01-01\`）。
  3. **行ラベルごとの抽出ルール**:
     - 「当直」行 → \`role: "当直"\`, \`is_off: false\`
     - 「カテ当番」（または「カテ登板」「カテ」）行 → \`role: "カテ当番"\`, \`is_off: false\`
     - 「OPE早」（または「OP早」）行 → \`role: "OPE早"\`（カッコ付き補足があれば \`"OPE早(HBO)"\` 等）, \`is_off: false\`
     - 「透析担当」（左端に「透析担当」とあり、その右が「早番」「日勤」「遅番」の3行に分かれているブロック）:
       - 「早番」行 → \`role: "透析早番"\`, \`is_off: false\`
       - 「日勤」行 → \`role: "透析日勤"\`, \`is_off: false\`
       - 「遅番」行 → \`role: "透析遅番"\`, \`is_off: false\`
       （※ セル内にカッコ付き補足がある場合は \`"透析日勤(臨床)"\` のように \`role\` に残す）
     - 「休み希望等」行:
       - **「休み希望等」のセルが赤枠＋黄色背景になっている場合は、そこに対象者の休み・休暇のことが記載されています。** 文字が小さく複数人の記載が混在していても絶対に見落とさず、対象者の休みとして必ず抽出してください。
       - 具体的な休暇名（年休, 希望休, 公休, 代休, リフ, 有給, 休 等）が読み取れればその名称を \`role\` に入れ \`is_off: true\` とし、文字が小さくて詳細が読み取りにくい場合や名前のみの場合でも必ず \`role: "休み希望"\`, \`is_off: true\` として出力してください（セル内の読み取れた記載内容があれば \`note\` にも入れてください）。
       - ただし、対象者の記載が明確に「午前休」「午後休」「半休」「会議」「カンファ」「勉強会」「出張」など勤務ありの予定のみである場合は \`is_off: false\` としてください。
       - 赤枠・黄色背景になっていない「休み希望等」セルは、対象者名が明記されていない限り出力不要です。
     - 「阿部 (HBO)」のように名前の後ろにカッコ付き補足がある場合は、\`name\` は純粋な氏名（例: \`"阿部"\`）に統一し、補足は \`role\` に含めてください。
     - 赤枠＋黄色背景の「休み希望等」セルなどで氏名が読み取りにくい場合も、他の赤枠セルの対象者名（例: ${trimmedHint || "阿部"}）を \`name\` に設定して出力してください。
  4. **空白セルや赤枠のない他人のセルは出力しないこと。**「平日＝日勤」「土日祝＝休み」「当直の翌日の明け」は後続プログラムが自動生成するため出力不要です。
  5. \`layout: "calendar"\` のときは \`matrix_rows\` は空配列 \`[]\` にしてください。

【共通ルール】
- 画像のタイトルから対象年（year）と対象月（month）を正確に読み取ってください（切り出し画像でタイトルが写っていない場合は基準年月「${yearMonth || ""}」を使用）。
- シフト表の最終週や右端列に**翌月の日付**（例: 12月のシフト表に翌年1月1日・2日が含まれている等）が入っている場合は、翌月分の対象者シフトも必ず正しい翌月日付（例: \`2027-01-01\`）で抽出し、さらに \`next_month_end_day\` に表に含まれる翌月の最終日（例: 1月2日まで載っていれば \`2\`、翌月が載っていなければ \`0\`）を出力してください。
- 解説文やMarkdown記法は一切不要です。指定のJSONスキーマのみを返してください。
`.trim();

    const base64Clean = imageBase64.replace(/^data:[^;]+;base64,/, "");

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        layout: {
          type: Type.STRING,
          description:
            "縦横マトリクス型なら 'matrix'、カレンダー・役割型や週担当表なら 'calendar'",
        },
        year: {
          type: Type.INTEGER,
          description: "対象年（例: 2026）",
        },
        month: {
          type: Type.INTEGER,
          description: "対象月（1〜12、例: 12）",
        },
        next_month_end_day: {
          type: Type.INTEGER,
          description:
            "シフト表の最終週や右端に翌月の日付が含まれている場合の翌月最終日（例: 翌月1日〜2日が含まれるなら 2、翌月が含まれないなら 0）",
        },
        matrix_rows: {
          type: Type.ARRAY,
          description:
            "layoutが 'matrix' の場合に使用。対象者の1日(index 0)から右端列までの全セル配列（空白・グレーは raw_symbol: '休み'）",
          items: {
            type: Type.OBJECT,
            properties: {
              name: {
                type: Type.STRING,
                description: "スタッフ名（例: 阿部 千恵）",
              },
              cells: {
                type: Type.ARRAY,
                description:
                  "1日(index 0)から右端列まで1列も飛ばさず順番に入れたセル配列",
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day_label: {
                      type: Type.STRING,
                      description:
                        "このセルの真上にある日付ヘッダーの表記（例: '1', '2', '31', '1/1', '1/2'）。氏名列や右端の集計列は出力しないこと",
                    },
                    dow: {
                      type: Type.STRING,
                      description:
                        "このセルの真上にある曜日（例: '月', '火', '水', '木', '金', '土', '日'）",
                    },
                    cell_bg: {
                      type: Type.STRING,
                      description:
                        "セルの背景色（'white'=白, 'gray'=グレー塗りつぶし, 'colored'=黄/緑/橙/青など色付き）",
                    },
                    raw_symbol: {
                      type: Type.STRING,
                      description:
                        "セル上段のメイン記号（例: E, H早, ON1, 育短休）。空白・グレー塗りつぶしは '休み' または ''",
                    },
                    note: {
                      type: Type.STRING,
                      description:
                        "セル下段の小さな備考文字（例: 下伊那, 会議）。なければ空文字 ''",
                    },
                  },
                  required: ["day_label", "dow", "cell_bg", "raw_symbol"],
                },
              },
            },
            required: ["name", "cells"],
          },
        },
        assignments: {
          type: Type.ARRAY,
          description:
            "layoutが 'calendar' の場合に使用。対象者の名前・赤枠が記載されているマス（差分）のみ",
          items: {
            type: Type.OBJECT,
            properties: {
              name: {
                type: Type.STRING,
                description: "スタッフ名（例: 阿部）",
              },
              date: {
                type: Type.STRING,
                description: "日付 YYYY-MM-DD",
              },
              role: {
                type: Type.STRING,
                description:
                  "役割・シフト名（例: 当直, カテ当番, OPE早(HBO), 透析早番, 透析日勤, 透析遅番, 休み希望）",
              },
              is_off: {
                type: Type.BOOLEAN,
                description:
                  "休み・休暇の場合はtrue、勤務・当番・会議等の予定はfalse",
              },
              note: {
                type: Type.STRING,
                description:
                  "休み希望等セルなどに記載された補足・詳細テキストがあれば記入（なければ空文字 ''）",
              },
            },
            required: ["name", "date", "role", "is_off"],
          },
        },
      },
      required: ["layout", "year", "month"],
    };

    // 高速・高精度バランス：安定かつ高速な gemini-2.5-flash を優先
    const candidateModels = [
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.8-flash-lite",
    ];

    let response: any = null;
    let lastOverloadError: any = null;
    let lastError: any = null;
    let useThinkingLevelMedium = true;
    let useThinkingBudget = true;
    let useMediaResolutionHigh = true;

    const triedLog: string[] = [];

    const tryGenerateWithModel = async (modelName: string, maxAttempts: number) => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const config: any = {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema,
          };
          if (useMediaResolutionHigh) {
            config.mediaResolution = MediaResolution.MEDIA_RESOLUTION_HIGH;
          }
          if (!modelName.includes("pro")) {
            if (useThinkingLevelMedium && modelName.includes("3.")) {
              config.thinkingConfig = {
                thinkingLevel: isMatrixCropped
                  ? ThinkingLevel.LOW
                  : ThinkingLevel.MEDIUM,
              };
            } else if (useThinkingBudget) {
              // 34列マトリクスの土日空白誤カウント防止のため 1024 トークンを確保
              config.thinkingConfig = {
                thinkingBudget: 1024,
              };
            }
          }
          const res = await ai.models.generateContent({
            model: modelName,
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: mimeType || "image/jpeg",
                      data: base64Clean,
                    },
                  },
                ],
              },
            ],
            config,
          });
          return res;
        } catch (err: any) {
          lastError = err;
          const msg = String(err?.message || "");
          if (
            msg.includes("401") ||
            msg.includes("API key not valid") ||
            msg.includes("UNAUTHENTICATED") ||
            msg.includes("ACCESS_TOKEN_TYPE_UNSUPPORTED")
          ) {
            throw err;
          }
          if (
            (msg.includes("mediaResolution") || msg.includes("media_resolution")) &&
            useMediaResolutionHigh
          ) {
            useMediaResolutionHigh = false;
            continue;
          }
          if (msg.includes("thinking")) {
            if (useThinkingLevelMedium && modelName.includes("3.")) {
              useThinkingLevelMedium = false;
              continue;
            }
            if (useThinkingBudget) {
              useThinkingBudget = false;
              continue;
            }
          }
          const isOverloaded =
            msg.includes("503") ||
            msg.includes("UNAVAILABLE") ||
            msg.includes("high demand") ||
            msg.includes("429");
          const isNotFound =
            msg.includes("404") ||
            msg.includes("NOT_FOUND") ||
            msg.includes("no longer available");

          if (isOverloaded) {
            lastOverloadError = err;
            triedLog.push(`${modelName}(503混雑)`);
          } else if (isNotFound) {
            triedLog.push(`${modelName}(404未提供)`);
            return null;
          } else {
            triedLog.push(`${modelName}(エラー)`);
          }

          if (isOverloaded && attempt < maxAttempts) {
            const waitMs = attempt * 2000;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          return null;
        }
      }
      return null;
    };

    for (const modelName of candidateModels) {
      const maxAttempts = modelName === "gemini-2.5-flash" ? 2 : 1;
      response = await tryGenerateWithModel(modelName, maxAttempts);
      if (response) break;
    }

    // 上記候補がすべて503/404だった場合、APIキーで利用可能な別のGeminiモデルを動的に探して試行
    if (!response) {
      try {
        const pager = await ai.models.list();
        const dynamicModels: string[] = [];
        for await (const m of pager) {
          const id = (m.name || "").replace(/^models\//, "");
          const supportsGen =
            !m.supportedActions ||
            m.supportedActions.includes("generateContent");
          if (
            supportsGen &&
            id.includes("gemini") &&
            id.includes("flash") &&
            !id.includes("tts") &&
            !id.includes("image") &&
            !id.includes("1.5") &&
            !candidateModels.includes(id)
          ) {
            dynamicModels.push(id);
          }
        }
        for (const dynModel of dynamicModels.slice(0, 5)) {
          response = await tryGenerateWithModel(dynModel, 1);
          if (response) break;
        }
      } catch {
        // モデル一覧取得に失敗した場合は無視して元のエラーを返す
      }
    }

    if (!response) {
      if (lastOverloadError) {
        return NextResponse.json(
          {
            error: `現在Google側のGemini APIサーバーが一時的に混雑しています（503エラー）。数秒〜10秒ほど待ってから再度お試しください。[試行モデル: ${triedLog.join(", ")}]`,
          },
          { status: 503 }
        );
      }
      throw (
        lastError ||
        new Error("画像の解析に失敗しました。時間をおいて再度お試しください。")
      );
    }

    const text = response.text || "{}";
    const parsed = JSON.parse(text) as {
      layout?: string;
      year: number;
      month: number;
      next_month_end_day?: number;
      matrix_rows?: {
        name?: string;
        cells: ({ day_label?: string; raw_symbol?: string; note?: string } | string)[];
      }[];
      assignments?: {
        name?: string;
        date: string;
        role: string;
        is_off: boolean;
        note?: string;
      }[];
    };

    const fallbackYmParts = (yearMonth || "").split("-").map(Number);
    const resolvedYear = parsed.year || fallbackYmParts[0] || new Date().getFullYear();
    const resolvedMonth = parsed.month || fallbackYmParts[1] || new Date().getMonth() + 1;
    const resolvedYearMonth = `${resolvedYear}-${String(resolvedMonth).padStart(2, "0")}`;

    const extractTimeRange = (roleText: string): [string, string] => {
      const m = roleText.match(
        /(\d{1,2})(?::(\d{2}))?\s*[-〜~]\s*(\d{1,2})(?::(\d{2}))?/
      );
      if (!m) return ["", ""];
      const s = `${m[1].padStart(2, "0")}:${m[2] || "00"}`;
      const e = `${m[3].padStart(2, "0")}:${m[4] || "00"}`;
      return [s, e];
    };

    const isOffKeyword = (roleText: string): boolean => {
      return (
        /育短休|振休|希\*|年\*|年休|希望休|公休|代休|リフ|有給|休み|休日|^休$|^公$|^年$/.test(
          roleText.trim()
        ) && !/午前休|午後休|半休|AM休|PM休/.test(roleText)
      );
    };

    const akeMaster = symbolMasters.find(
      (s) => s.symbol === "明" || s.label === "明け" || s.label === "夜勤明け"
    );

    const fallbackPersonName =
      trimmedHint || DEFAULT_MEMBERS[0]?.defaultTargetName || "対象者";

    type ShiftItem = {
      date: string;
      dayOfWeek: string;
      rawText: string;
      normalizedLabel: string;
      startTime: string;
      endTime: string;
      isOff: boolean;
      note?: string;
    };

    // スタッフ名ごとにグルーピングして複数スタッフの切り替えに対応
    const byPerson = new Map<string, ShiftItem[]>();

    // パターンA（マトリクス型）: 各セルの day_label（真上の日付ヘッダー）を優先解析して1日ズレを構造的に防止
    if (parsed.matrix_rows && parsed.matrix_rows.length > 0) {
      const daysInResolvedMonth = new Date(
        Date.UTC(resolvedYear, resolvedMonth, 0)
      ).getUTCDate();

      const resolveCellDate = (dayLabel: string, idx: number): string | null => {
        const cleaned = dayLabel.trim();
        if (!cleaned) {
          const dt = new Date(Date.UTC(resolvedYear, resolvedMonth - 1, 1 + idx));
          return `${dt.getUTCFullYear()}-${String(
            dt.getUTCMonth() + 1
          ).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
        }

        // 「計」「合計」「氏名」「備考」などの集計・非日付列は除外
        if (/^(氏名|名前|スタッフ|合計|計|日数|夜勤|日勤|公休|備考)/.test(cleaned)) {
          return null;
        }

        // 例: "1/1", "12/31"
        const mdMatch = cleaned.match(/^(\d{1,2})\s*[/／]\s*(\d{1,2})/);
        if (mdMatch) {
          const m = Number(mdMatch[1]);
          const d = Number(mdMatch[2]);
          if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            let y = resolvedYear;
            if (resolvedMonth === 12 && m === 1) y = resolvedYear + 1;
            else if (resolvedMonth === 1 && m === 12) y = resolvedYear - 1;
            return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          }
        }

        // 例: "1", "01", "1日", "1(火)"
        const dMatch = cleaned.match(/^(\d{1,2})(?:\s*日)?(?:\s*[（(][月火水木金土日][）)])?$/);
        if (dMatch) {
          const d = Number(dMatch[1]);
          if (d >= 1 && d <= 31) {
            // 月末より後ろのインデックスで1〜7が出たら翌月扱い
            if (idx >= daysInResolvedMonth - 2 && d <= 7) {
              const nextDt = new Date(Date.UTC(resolvedYear, resolvedMonth, d));
              return `${nextDt.getUTCFullYear()}-${String(
                nextDt.getUTCMonth() + 1
              ).padStart(2, "0")}-${String(nextDt.getUTCDate()).padStart(2, "0")}`;
            }
            // 月初の先頭付近で25〜31が出たら前月扱い
            if (idx <= 4 && d >= 25) {
              const prevDt = new Date(Date.UTC(resolvedYear, resolvedMonth - 2, d));
              return `${prevDt.getUTCFullYear()}-${String(
                prevDt.getUTCMonth() + 1
              ).padStart(2, "0")}-${String(prevDt.getUTCDate()).padStart(2, "0")}`;
            }
            return `${resolvedYear}-${String(resolvedMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          }
        }

        const dt = new Date(Date.UTC(resolvedYear, resolvedMonth - 1, 1 + idx));
        return `${dt.getUTCFullYear()}-${String(
          dt.getUTCMonth() + 1
        ).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
      };

      for (const row of parsed.matrix_rows) {
        if (!row || !Array.isArray(row.cells)) continue;
        const cleanName =
          (row.name || fallbackPersonName)
            .replace(/\s*[（(][^）)]*[）)]\s*/g, "")
            .trim() || fallbackPersonName;
        const list = byPerson.get(cleanName) || [];
        row.cells.forEach((rawCell, idx) => {
          const dayLabel =
            typeof rawCell === "string" ? "" : (rawCell?.day_label || "").trim();
          const rawSymbol =
            typeof rawCell === "string"
              ? rawCell.trim()
              : (rawCell?.raw_symbol || "").trim();
          const cellNote =
            typeof rawCell === "string" ? "" : (rawCell?.note || "").trim();

          const dateStr = resolveCellDate(dayLabel, idx);
          if (!dateStr) return;

          // 空白・グレー塗りつぶし・ハイフンは飛ばさずに「休み」として全日程1対1対応を維持
          if (!rawSymbol || rawSymbol === "-" || rawSymbol === "－") {
            list.push({
              date: dateStr,
              dayOfWeek: getDayOfWeekJa(dateStr),
              rawText: "休み",
              normalizedLabel: "休み",
              startTime: "",
              endTime: "",
              isOff: true,
              ...(cellNote ? { note: cellNote } : {}),
            });
            return;
          }

          const [parsedStart, parsedEnd] = extractTimeRange(rawSymbol);
          const applied = applySymbolMaster(
            rawSymbol,
            rawSymbol,
            parsedStart,
            parsedEnd,
            isOffKeyword(rawSymbol),
            symbolMasters
          );
          list.push({
            date: dateStr,
            dayOfWeek: getDayOfWeekJa(dateStr),
            rawText: rawSymbol,
            ...applied,
            ...(cellNote ? { note: cellNote } : {}),
          });
        });
        byPerson.set(cleanName, list);
      }
    }

    // パターンB（カレンダー・役割型／週担当表）: 差分抽出結果をマッピング
    if (byPerson.size === 0) {
      for (const a of parsed.assignments || []) {
        if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(a.date)) continue;
        const rawName = (a.name || fallbackPersonName).trim();
        const parenInName = rawName.match(/[（(][^）)]+[）)]/);
        const cleanName =
          rawName.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim() ||
          fallbackPersonName;
        const roleWithParen =
          parenInName && a.role && !a.role.includes(parenInName[0])
            ? `${a.role}${parenInName[0]}`
            : a.role || "";

        const [parsedStart, parsedEnd] = extractTimeRange(roleWithParen);
        const applied = applySymbolMaster(
          roleWithParen,
          roleWithParen,
          parsedStart,
          parsedEnd,
          Boolean(a.is_off) || isOffKeyword(roleWithParen),
          symbolMasters
        );

        const assignNote = (a.note || "").trim();
        const list = byPerson.get(cleanName) || [];
        list.push({
          date: a.date,
          dayOfWeek: getDayOfWeekJa(a.date),
          rawText: roleWithParen,
          ...applied,
          ...(assignNote ? { note: assignNote } : {}),
        });
        byPerson.set(cleanName, list);
      }
    }

    // スタッフごとに「当直」の翌日を自動的に「明け」として補完し、日付順にソート
    const detectedPeople = Array.from(byPerson.entries()).map(
      ([name, shifts]) => {
        const existingDates = new Set(shifts.map((s) => s.date));
        const akeShiftsToAdd: ShiftItem[] = [];
        for (const s of shifts) {
          if (
            !s.isOff &&
            (s.normalizedLabel.includes("当直") || s.rawText.includes("当直"))
          ) {
            const [y, m, d] = s.date.split("-").map(Number);
            const nextDt = new Date(Date.UTC(y, m - 1, d + 1));
            const nextDate = `${nextDt.getUTCFullYear()}-${String(
              nextDt.getUTCMonth() + 1
            ).padStart(2, "0")}-${String(nextDt.getUTCDate()).padStart(2, "0")}`;
            if (!existingDates.has(nextDate)) {
              existingDates.add(nextDate);
              akeShiftsToAdd.push({
                date: nextDate,
                dayOfWeek: getDayOfWeekJa(nextDate),
                rawText: "当直明け(自動)",
                normalizedLabel: "明け",
                startTime: akeMaster?.startTime || "00:00",
                endTime: akeMaster?.endTime || "08:30",
                isOff: akeMaster?.isOff ?? false,
              });
            }
          }
        }
        const merged = [...shifts, ...akeShiftsToAdd].sort((a, b) =>
          a.date.localeCompare(b.date)
        );
        return { name, shifts: merged };
      }
    );

    const workplaceTitle =
      scheduleKind === "weekly" ? "週ごとの担当表" : "勤務予定表";

    // 翌月分が表に含まれている場合の翌月最終日を算出（AI出力と抽出日付の最大値を採用）
    const nextMonthDt = new Date(Date.UTC(resolvedYear, resolvedMonth, 1));
    const nextYmPrefix = `${nextMonthDt.getUTCFullYear()}-${String(
      nextMonthDt.getUTCMonth() + 1
    ).padStart(2, "0")}-`;
    let resolvedNextMonthEndDay =
      typeof parsed.next_month_end_day === "number" &&
      parsed.next_month_end_day > 0 &&
      parsed.next_month_end_day <= 31
        ? Math.floor(parsed.next_month_end_day)
        : 0;
    for (const person of detectedPeople) {
      for (const s of person.shifts) {
        if (s.date.startsWith(nextYmPrefix)) {
          const dayNum = Number(s.date.slice(8, 10));
          if (dayNum > resolvedNextMonthEndDay) {
            resolvedNextMonthEndDay = dayNum;
          }
        }
      }
    }

    return NextResponse.json({
      result: {
        workplaceTitle,
        yearMonth: resolvedYearMonth,
        ...(resolvedNextMonthEndDay > 0
          ? { nextMonthEndDay: resolvedNextMonthEndDay }
          : {}),
        detectedPeople,
      } as ExtractedScheduleResult,
    });
  } catch (err: any) {
    console.error("Gemini analyze error:", err);
    const rawMsg = String(err?.message || "不明なエラー");
    if (
      rawMsg.includes("401") ||
      rawMsg.includes("API key not valid") ||
      rawMsg.includes("UNAUTHENTICATED") ||
      rawMsg.includes("ACCESS_TOKEN_TYPE_UNSUPPORTED")
    ) {
      return NextResponse.json(
        {
          error:
            "Gemini APIキーが無効です（401エラー）。画面右上の「Gemini API設定」から、Google AI Studio で発行した「AIzaSy...」で始まるAPIキーを前後の空白なしで入力し直してください。",
        },
        { status: 401 }
      );
    }
    return NextResponse.json(
      {
        error: `画像の解析中にエラーが発生しました: ${rawMsg}`,
      },
      { status: 500 }
    );
  }
}
