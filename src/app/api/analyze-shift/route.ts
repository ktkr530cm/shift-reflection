import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { getDb } from "@/lib/db";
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
  // 完全一致、またはカッコ付き表記（例: "OPE早 (HBO)" → "OPE早"）の前方一致でマスタ照合
  const baseWithoutParen = baseLabel.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim();
  const matched = masters.find(
    (m) =>
      m.symbol === cleaned ||
      m.label === cleaned ||
      m.symbol === baseLabel ||
      m.label === baseLabel ||
      m.symbol === baseWithoutParen ||
      m.label === baseWithoutParen
  );
  if (matched) {
    // カッコ付きの補足情報（例: "(HBO)", "(カテ)"）があればラベルに残す
    const parenMatch = baseLabel.match(/[（(][^）)]+[）)]/) || cleaned.match(/[（(][^）)]+[）)]/);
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
    normalizedLabel: aiLabel || cleaned,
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
    } = body;

    const db = getDb();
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

    const symbolHintText = db.symbolMasters
      .map(
        (s) =>
          `「${s.symbol}」= ${s.label} (${
            s.isOff ? "休日" : `${s.startTime}〜${s.endTime}`
          })`
      )
      .join(", ");

    const targetPersonRule = targetPersonHint
      ? `最重要・高速抽出ルール: 今回は「${targetPersonHint}」のシフトのみを抽出してください！
   ※ 他のスタッフのシフトは一切出力不要です。「detectedPeople」配列には「${targetPersonHint}」1名のみを含めることで、高速かつ正確に100%漏らさず抽出してください（カッコ付き表記や赤枠・色付き強調セル、休み希望欄も含む）。`
      : `表に登場するスタッフ全員を detectedPeople に含めてください（ユーザーが後から誰のシフトか選択できるようにするため）。`;

    const kindHint =
      scheduleKind === "weekly"
        ? "【アップロード種別指定】この画像は「週ごとの業務担当表（パターン3）」としてアップロードされました。週の日付範囲（date〜endDate）として正確に抽出してください。"
        : scheduleKind === "daily"
        ? "【アップロード種別指定】この画像は「日別の勤務予定表（パターン1・2・4）」としてアップロードされました。各日のシフトを正確に抽出してください。"
        : "";

    const prompt = `
あなたは日本のあらゆる職場の勤務表・シフト表を高精度に読み取る専門AIアシスタントです。
${kindHint}

【対応すべき勤務表レイアウトの種類】
この画像は以下のいずれか（または複合型）のレイアウトです。まず画像の構造を正しく判別してから抽出してください。

■ パターン1：縦横マトリクス型（行＝スタッフ名、列＝1日〜31日、および翌月初 1/1〜1/3 等）
  - 各セルに「日」「早」「遅」「夜」「公」「9-17」、あるいは病院・臨床工学技士等の勤務割表（「E」「H早」「H夜」「ON1」「ON2」「OC1」「OC2」「OC3」「OC遅」「心拘」「拘束」「A1」「AA」「AL」「OF1」「育短休」「振休」「希*」「年*」「出」「研1」など）が入っている形式。
  - 列の最後に「1/1」「1/2」「1/3」のように翌月の日付が続いている場合は、翌月（例：12月表なら "2027-01-01", "2027-01-02", "2027-01-03"）として正確に日付を割り当ててください。
  - 「育短休」「振休」「希*」「年*」「年」「公」「休」などは休日・休暇（isOff: true）として扱ってください。
  - セルが空欄の日は「休み/勤務なし」（rawText: "-", normalizedLabel: "休み", isOff: true）または該当なしとして扱ってください。
  - 【重要】表に20〜30名以上のスタッフが載っている場合で「抽出したい人物（targetPersonHint）」が指定されているときは、出力トークン上限で途切れるのを防ぐため、**まずその指定人物の1ヶ月全日程を100%正確に抽出し、他のスタッフは全日程ではなく主要スタッフ数名のみ（または指定人物のみ）に絞って出力**してください。

■ パターン2：カレンダー・役割ベース型（ブロック＝週ごと、列＝日〜土の日付、行＝「当直」「カテ当番」「OPE早」「早番」「日勤」「遅番」「休み希望等」などの業務・役割名、セル＝担当するスタッフ名）
  - 例：「2026年12月 臨床工学科 勤務予定表」のように、カレンダーの各日付列の下に役割行が並び、セルの中に人名（例：「阿部」「阿部 (HBO)」「今井 (カテ)」「野村 (HD)」）が書かれている形式。
  - この形式では、各スタッフ名が登場するすべてのセルを逆引きし、「どの日付に・どの役割（行ラベル）を担当しているか」をそのスタッフのシフト一覧としてまとめてください。
  - 同一日に1人のスタッフが複数行に登場する場合は、日付ごとの別エントリまたは合体ラベル（例：「当直・早番」）として漏れなく出力してください。
  - 「阿部 (HBO)」「今井 (カテ)」「下平 (臨床)」のように人名の後ろにカッコ付きで業務補足がある場合は、スタッフ名（name）は純粋な氏名（「阿部」「今井」「下平」）に統一し、カッコ内の補足は normalizedLabel（例：「OPE早(HBO)」「日勤(臨床)」）や rawText に残してください。
  - セルに赤枠・ハイライト・太字などで強調されている人物（例：赤枠の「阿部」）がある場合は特に見落とさないよう注意深く読み取ってください。
  - 【最重要】一番下の「休み希望等」の行も必ず注意深く確認してください！上のシフト行（当直・早番・日勤等）に名前が書かれていない平日であっても、「休み希望等」の欄に該当スタッフ名（例：「阿部 年休」「阿部 希望休」「阿部 休」「阿部 リフ」や複数名の列記の中に「阿部」が含まれる場合）が記載されている日は、**必ずそのスタッフの休み（isOff: true、normalizedLabel: "休み希望" または記載された休暇名「年休」「希望休」「代休」等、rawText: セルの該当記述）として抽出してください**。「半休」「AM休」「PM休」などの場合は isOff: false のまま normalizedLabel に「午前休」「午後休」等を記載してください。

■ パターン3：週ごとの業務担当表（複数月ブロック＋列＝週・日付範囲＋行＝スタッフ氏名）
  - 例：上部に「担当表」、ブロックごとに「11月」「12月」「1月」の見出しがあり、列が「1週目 (11/1-11/7)」「2週目 (11/8-11/14)」「11/29-12/5」「12/27-1/2」「1/3-1/9」などの日付範囲、行がスタッフ氏名（笹岡、野村、下平、高橋、阿部、北原、唐澤、片桐、名取、今井、小牧、有賀など）、セルにその週の担当業務（「HD」「HBO」「OPE」「カテ」「カテ2nd」「臨床」「直明け」「保守」「使用後」「-」等）が入っている形式。
  - 【重要・期間指定ルール】週ごとの担当表では、1日ずつバラして出力せず、1週分を1オブジェクトとして **date（週の開始日 YYYY-MM-DD）** と **endDate（週の終了日 YYYY-MM-DD）** の両方を設定してください！（サーバー側で自動的に期間内の各日付へ展開するため、全員分を高精度・高速に抽出できます）
  - セルが「-」や空欄の週は担当なしのため出力不要です。
  - 年跨ぎの計算：基準年月（${yearMonth || "現在の年月"}）をもとに、11月→12月→1月と並んでいる場合、12月の次の「1月」は翌年（例：12月が2026年なら1月は2027年）として、"12/27-1/2" は date="2026-12-27", endDate="2027-01-02"、"1/3-1/9" は date="2027-01-03", endDate="2027-01-09" のように正確に計算してください。
  - 週担当の normalizedLabel は「週:保守」「週:HBO」「週:カテ2nd」「週:使用後」「週:臨床」「週:HD」「週:OPE」「週:直明け」のように「週:」を頭につけると、日別の勤務予定表とカレンダー上で見分けやすくなります。isOff は false、startTime・endTime は "" で構いません。
  - 画像内に複数月（例：11月・12月・1月）が写っている場合は、写っているすべての月の週を抽出してください。

■ パターン4：シフト時間帯テキスト型・手書き・スマホスクショ型

【最重要ルール】
1. 対象年月の決定：
   - 画像上部のタイトルに記載された年月（例：「2026年12月」）を最優先で使用してください（タイトルに年月がない場合のみ参考値「${yearMonth || "現在の年月"}」を使用）。
   - カレンダー型の最初にある前月末の日付（例：12月カレンダーの1週目の「29」「30」）は前月（例："2026-11-29", "2026-11-30"）として、最後にある翌月初の日付（例：最終週の「1」「2」）は翌月（例："2027-01-01", "2027-01-02"）として正確に "YYYY-MM-DD" を計算してください。
2. ${targetPersonRule}
3. 登録済みのシフト記号・役割マスタ参考情報:
   ${symbolHintText}
   ※ 画像内に凡例や時刻が直接書かれている場合は画像を最優先し、役割名のみ（「当直」「カテ当番」「OPE早」「早番」「日勤」「遅番」等）の場合は上記マスタや一般的な時間帯を参考にしてください。時間帯が不明な場合は startTime="", endTime="" のままで構いません。
4. 表のセルに「9-17」「9:00〜17:00」「10-15」のように時刻が直接書かれている場合は、startTime="09:00", endTime="17:00" のように24時間表記（HH:MM）に変換してください。
5. パターン1で空欄や「公」「休」「×」「/」「-」など休みを表すセルは isOff: true として抽出してください。パターン2（カレンダー役割型）では、その人の名前が書かれている日付（担当日・休み希望日）をすべて正確に抽出し、日付順に並べてください。
6. 日付は必ず "YYYY-MM-DD" 形式で統一してください。
`;

    const base64Clean = imageBase64.replace(/^data:[^;]+;base64,/, "");

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        workplaceTitle: {
          type: Type.STRING,
          description: "勤務表のタイトルや職場名（例：〇〇病院 3階病棟 11月勤務表）",
        },
        yearMonth: {
          type: Type.STRING,
          description: "対象年月 YYYY-MM",
        },
        notes: {
          type: Type.STRING,
          description: "画像から読み取れた凡例や補足メモ",
        },
        detectedPeople: {
          type: Type.ARRAY,
          description: "勤務表から検出されたスタッフ一覧と各スタッフのシフト",
          items: {
            type: Type.OBJECT,
            properties: {
              name: {
                type: Type.STRING,
                description: "スタッフ氏名",
              },
              shifts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: {
                      type: Type.STRING,
                      description: "開始日（単日シフトの場合はその日付） YYYY-MM-DD",
                    },
                    endDate: {
                      type: Type.STRING,
                      description: "週ごとの担当表など期間シフトの場合のみ終了日 YYYY-MM-DD（単日の場合は空文字）",
                    },
                    rawText: {
                      type: Type.STRING,
                      description: "表のセルに書かれている元の文字（早、日、9-17、公など）",
                    },
                    normalizedLabel: {
                      type: Type.STRING,
                      description: "シフトの名称（早番、日勤、遅番、夜勤、公休、バイトなど）",
                    },
                    startTime: {
                      type: Type.STRING,
                      description: "開始時刻 HH:MM（休みの場合は空文字）",
                    },
                    endTime: {
                      type: Type.STRING,
                      description: "終了時刻 HH:MM（休みの場合は空文字）",
                    },
                    isOff: {
                      type: Type.BOOLEAN,
                      description: "休み・公休・有給の場合はtrue、出勤の場合はfalse",
                    },
                  },
                  required: [
                    "date",
                    "rawText",
                    "normalizedLabel",
                    "startTime",
                    "endTime",
                    "isOff",
                  ],
                },
              },
            },
            required: ["name", "shifts"],
          },
        },
      },
      required: ["workplaceTitle", "yearMonth", "detectedPeople"],
    };

    // 503高負荷やレート制限(429)時に備えた自動バックオフ・リトライ ＋ 利用可能モデルへの動的フォールバック
    const candidateModels = [
      "gemini-3.8-flash",
      "gemini-3.8-flash-lite",
      "gemini-3.8-flash-lite-preview",
      "gemini-3.8-pro",
    ];

    let response: any = null;
    let lastOverloadError: any = null;
    let lastError: any = null;
    let useThinkingBudgetZero = true;

    const triedLog: string[] = [];

    const tryGenerateWithModel = async (modelName: string, maxAttempts: number) => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const config: any = {
            responseMimeType: "application/json",
            responseSchema,
          };
          if (useThinkingBudgetZero && !modelName.includes("pro")) {
            config.thinkingConfig = { thinkingBudget: 0 };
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
                      mimeType: mimeType || "image/png",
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
          if (msg.includes("thinking") && useThinkingBudgetZero) {
            useThinkingBudgetZero = false;
            continue;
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
            const waitMs = attempt * 2500;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          return null;
        }
      }
      return null;
    };

    for (const modelName of candidateModels) {
      const maxAttempts = modelName === "gemini-3.8-flash" ? 2 : 1;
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
            (id.includes("flash") || id.includes("pro")) &&
            !id.includes("tts") &&
            !id.includes("image") &&
            !id.includes("2.5") &&
            !id.includes("2.0") &&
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
      workplaceTitle: string;
      yearMonth: string;
      notes?: string;
      detectedPeople: {
        name: string;
        shifts: {
          date: string;
          endDate?: string;
          rawText: string;
          normalizedLabel: string;
          startTime: string;
          endTime: string;
          isOff: boolean;
        }[];
      }[];
    };

    // 期間指定（date 〜 endDate）の週担当を、カレンダー反映用に日別エントリへ自動展開するヘルパー
    const expandDateRange = (startStr: string, endStr?: string): string[] => {
      if (!endStr || !/^\d{4}-\d{2}-\d{2}$/.test(endStr) || endStr <= startStr) {
        return [startStr];
      }
      const dates: string[] = [];
      const [sy, sm, sd] = startStr.split("-").map(Number);
      const [ey, em, ed] = endStr.split("-").map(Number);
      const cur = new Date(Date.UTC(sy, sm - 1, sd));
      const end = new Date(Date.UTC(ey, em - 1, ed));
      let safety = 0;
      while (cur <= end && safety < 31) {
        const y = cur.getUTCFullYear();
        const m = String(cur.getUTCMonth() + 1).padStart(2, "0");
        const d = String(cur.getUTCDate()).padStart(2, "0");
        dates.push(`${y}-${m}-${d}`);
        cur.setUTCDate(cur.getUTCDate() + 1);
        safety++;
      }
      return dates.length > 0 ? dates : [startStr];
    };

    // シフト記号マスタとの照合・補完 ＋ 期間シフトの日割り展開
    const enhancedPeople = (parsed.detectedPeople || []).map((person) => {
      const expandedShifts = (person.shifts || []).flatMap((s) => {
        const applied = applySymbolMaster(
          s.rawText,
          s.normalizedLabel,
          s.startTime,
          s.endTime,
          s.isOff,
          db.symbolMasters
        );
        const dates = expandDateRange(s.date, s.endDate);
        return dates.map((d) => ({
          date: d,
          rawText: s.rawText,
          ...applied,
        }));
      });
      expandedShifts.sort((a, b) => a.date.localeCompare(b.date));
      return {
        name: person.name,
        shifts: expandedShifts,
      };
    });

    return NextResponse.json({
      result: {
        workplaceTitle: parsed.workplaceTitle,
        yearMonth: parsed.yearMonth,
        notes: parsed.notes,
        detectedPeople: enhancedPeople,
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
