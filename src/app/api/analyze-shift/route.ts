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
  const matched = masters.find(
    (m) => m.symbol === cleaned || m.label === cleaned
  );
  if (matched) {
    return {
      normalizedLabel: matched.label,
      startTime: matched.startTime,
      endTime: matched.endTime,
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
    } = body;

    const db = getDb();
    const apiKey = customApiKey || process.env.GEMINI_API_KEY;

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
            "GEMINI_API_KEY が設定されていません。画面右上の「API設定」からGemini APIキーを入力するか、.env.local に GEMINI_API_KEY を設定してください。（キーなしでも「AIデモ読み取りを試す」ボタンで動作確認が可能です）",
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

    const prompt = `
あなたは日本のあらゆる職場の勤務表・シフト表（病院・介護施設の縦横マトリクス表、店舗の時間帯バー、Excel印刷物、手書きシフト表、スマホのスクリーンショットなど）を高精度に読み取るAIアシスタントです。

以下の勤務表の画像を解析し、画像に記載されているスタッフ全員の名前と、各スタッフの日付ごとのシフト情報を抽出してください。

【解析の前提条件】
1. 対象年月: ${yearMonth || "画像から読み取れる年月（不明な場合は現在の年月）"} (YYYY-MM形式)
2. もし特定の人物のヒント「${targetPersonHint || "特になし"}」があればその人物を漏らさず含めつつ、表に載っている他のスタッフも可能な限り全員 detectedPeople に含めてください（ユーザーが後から誰のシフトか選択できるようにするため）。
3. 登録済みのシフト記号マスタ参考情報:
   ${symbolHintText}
   ※ 画像内に凡例（例: A=8:00-17:00 等）が書かれている場合は画像の凡例を最優先し、書かれていない場合は上記マスタを参考にしてください。
4. 表のセルに「9-17」「9:00〜17:00」「10-15」のように時刻が直接書かれている場合は、startTime="09:00", endTime="17:00" のように24時間表記（HH:MM）に変換してください。
5. 空欄や「公」「休」「×」「/」「-」など休みを表すセルも、日付がわかる限り isOff: true として抽出してください。
6. 日付は必ず "YYYY-MM-DD" 形式（例: "${yearMonth || "2026-11"}-01"）で統一してください。
`;

    const base64Clean = imageBase64.replace(/^data:[^;]+;base64,/, "");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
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
      config: {
        responseMimeType: "application/json",
        responseSchema: {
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
                          description: "YYYY-MM-DD",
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
        },
      },
    });

    const text = response.text || "{}";
    const parsed = JSON.parse(text) as ExtractedScheduleResult;

    // シフト記号マスタとの照合・補完
    const enhancedPeople = (parsed.detectedPeople || []).map((person) => ({
      ...person,
      shifts: (person.shifts || []).map((s) => {
        const applied = applySymbolMaster(
          s.rawText,
          s.normalizedLabel,
          s.startTime,
          s.endTime,
          s.isOff,
          db.symbolMasters
        );
        return {
          ...s,
          ...applied,
        };
      }),
    }));

    return NextResponse.json({
      result: {
        ...parsed,
        detectedPeople: enhancedPeople,
      },
    });
  } catch (err: any) {
    console.error("Gemini analyze error:", err);
    return NextResponse.json(
      {
        error: `画像の解析中にエラーが発生しました: ${err.message || "不明なエラー"}`,
      },
      { status: 500 }
    );
  }
}
