"use client";

import React, { useEffect, useRef, useState } from "react";
import { Scissors, RotateCcw, Sparkles, RefreshCw } from "lucide-react";
import { saveOcrPreset, subscribeOcrPreset } from "@/lib/firestoreDb";

interface CropRanges {
  headerTop: number; // 0-100 (%)
  headerBottom: number; // 0-100 (%)
  rowTop: number; // 0-100 (%)
  rowBottom: number; // 0-100 (%)
}

const DEFAULT_RANGES: CropRanges = {
  headerTop: 1.5,
  headerBottom: 7.5,
  rowTop: 40.0,
  rowBottom: 45.0,
};

interface MatrixCropEditorProps {
  imageDataUrl: string;
  targetPersonKey?: string;
  customApiKey?: string;
  enabled: boolean;
  splitPanels?: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onStitchedChange: (stitchedDataUrl: string | null) => void;
}

export default function MatrixCropEditor({
  imageDataUrl,
  targetPersonKey,
  customApiKey,
  enabled,
  splitPanels = true,
  onToggleEnabled,
  onStitchedChange,
}: MatrixCropEditorProps) {
  const [ranges, setRanges] = useState<CropRanges>(DEFAULT_RANGES);
  const [stitchedPreview, setStitchedPreview] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const dragStartPctRef = useRef<number | null>(null);
  const draggingBandRef = useRef<"header" | "row" | null>(null);
  const dragEdgeModeRef = useRef<"top" | "bottom" | "move" | null>(null);
  const grabOffsetPctRef = useRef<number | null>(null);
  const imgContainerRef = useRef<HTMLDivElement | null>(null);
  const skipNextRemoteSaveRef = useRef<boolean>(true);

  const downscaleForDetect = (dataUrl: string, maxSide = 800): Promise<string> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (!w || !h || (w <= maxSide && h <= maxSide)) {
          resolve(dataUrl);
          return;
        }
        if (w >= h) {
          h = Math.round((h * maxSide) / w);
          w = maxSide;
        } else {
          w = Math.round((w * maxSide) / h);
          h = maxSide;
        }
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  const handleAutoDetectRows = async () => {
    if (!imageDataUrl) return;
    setDetecting(true);
    setDetectError(null);
    try {
      // 行位置のY座標検出だけなので長辺800pxに軽量化して高速化
      const lightImage = await downscaleForDetect(imageDataUrl, 800);
      const apiUrl = new URL(
        "/api/analyze-shift",
        window.location.origin
      ).toString();
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "detectMatrixRows",
          imageBase64: lightImage,
          mimeType: "image/jpeg",
          customApiKey,
          targetPersonHint: targetPersonKey,
        }),
      });
      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        setDetectError(`自動検出の応答エラー（HTTP ${res.status}）`);
        return;
      }
      if (!res.ok || !data.ranges) {
        setDetectError(data.error || "自動検出に失敗しました");
        return;
      }
      setRanges(data.ranges);
      skipNextRemoteSaveRef.current = false;
    } catch {
      setDetectError("自動検出中に通信エラーが発生しました");
    } finally {
      setDetecting(false);
    }
  };

  // Cloud Firestore (ocr_presets) から切り出しY座標プリセットをリアルタイム購読
  useEffect(() => {
    skipNextRemoteSaveRef.current = true;
    const unsubscribe = subscribeOcrPreset(targetPersonKey, (remoteRanges) => {
      if (remoteRanges) {
        skipNextRemoteSaveRef.current = true;
        setRanges({
          headerTop: remoteRanges.headerTop,
          headerBottom: remoteRanges.headerBottom,
          rowTop: remoteRanges.rowTop,
          rowBottom: remoteRanges.rowBottom,
        });
      }
    });
    return () => unsubscribe();
  }, [targetPersonKey]);

  // Y座標が変わったら Cloud Firestore (ocr_presets) へデバウンス保存
  useEffect(() => {
    if (skipNextRemoteSaveRef.current) {
      skipNextRemoteSaveRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      saveOcrPreset(targetPersonKey, ranges).catch((err) => {
        console.error("Failed to save ocr_presets:", err);
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [ranges, targetPersonKey]);

  // Canvasで「①日付ヘッダー行」＋「②対象者行」を上下に結合した画像を生成
  useEffect(() => {
    if (!enabled || !imageDataUrl) {
      setStitchedPreview(null);
      onStitchedChange(null);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return;

      const hTop = Math.round((Math.min(ranges.headerTop, ranges.headerBottom) / 100) * h);
      const hBot = Math.round((Math.max(ranges.headerTop, ranges.headerBottom) / 100) * h);
      const rTop = Math.round((Math.min(ranges.rowTop, ranges.rowBottom) / 100) * h);
      const rBot = Math.round((Math.max(ranges.rowTop, ranges.rowBottom) / 100) * h);

      const hHeight = Math.max(12, hBot - hTop);
      const rHeight = Math.max(12, rBot - rTop);
      const dividerHeight = 3;
      const stripH = hHeight + dividerHeight + rHeight;

      // まず1本の横長ストリップ（ヘッダー＋赤線＋対象者行）を作成
      const stripCanvas = document.createElement("canvas");
      stripCanvas.width = w;
      stripCanvas.height = stripH;
      const stripCtx = stripCanvas.getContext("2d");
      if (!stripCtx) return;

      stripCtx.fillStyle = "#ffffff";
      stripCtx.fillRect(0, 0, w, stripH);
      stripCtx.drawImage(img, 0, hTop, w, hHeight, 0, 0, w, hHeight);
      stripCtx.fillStyle = "#ef4444";
      stripCtx.fillRect(0, hHeight, w, dividerHeight);
      stripCtx.drawImage(
        img,
        0,
        rTop,
        w,
        rHeight,
        0,
        hHeight + dividerHeight,
        w,
        rHeight
      );

      // 1B（週ごとの担当表など列数が少ない表）は列の途中で切れないよう1本ストリップのまま出力
      if (!splitPanels) {
        const stitched = stripCanvas.toDataURL("image/jpeg", 0.94);
        setStitchedPreview(stitched);
        onStitchedChange(stitched);
        return;
      }

      // 31〜34列の超横長画像だとAIの視覚エンコーダで1列が潰れて列ズレしやすいため、
      // 前半（0〜56%）と後半（47〜100%）の2段に拡大分割して縦に積む（約2倍の解像度＆1段17列でズレ防止）
      const p1Start = 0;
      const p1Width = Math.round(w * 0.56);
      const p2Start = Math.round(w * 0.47);
      const p2Width = w - p2Start;
      const panelGap = 14;
      const outW = Math.max(p1Width, p2Width);
      const outH = stripH * 2 + panelGap;

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);

      // 上段ブロック（前半: 氏名＋1日〜中旬）
      ctx.drawImage(stripCanvas, p1Start, 0, p1Width, stripH, 0, 0, p1Width, stripH);

      // パネル区切り帯（青）
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(0, stripH, outW, panelGap);

      // 下段ブロック（後半: 中旬〜月末・翌月）
      ctx.drawImage(
        stripCanvas,
        p2Start,
        0,
        p2Width,
        stripH,
        0,
        stripH + panelGap,
        p2Width,
        stripH
      );

      const stitched = canvas.toDataURL("image/jpeg", 0.94);
      setStitchedPreview(stitched);
      onStitchedChange(stitched);
    };
    img.src = imageDataUrl;

    return () => {
      cancelled = true;
    };
  }, [enabled, imageDataUrl, ranges, splitPanels, onStitchedChange]);

  const getPctFromClientY = (clientY: number): number => {
    const el = imgContainerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    const pct = ((clientY - rect.top) / rect.height) * 100;
    return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
  };

  const moveBandByTopWithFixedHeight = (
    prev: CropRanges,
    band: "header" | "row",
    desiredTopPct: number
  ): CropRanges => {
    const curTop = band === "header" ? prev.headerTop : prev.rowTop;
    const curBot = band === "header" ? prev.headerBottom : prev.rowBottom;
    const height = Math.max(1.2, Math.abs(curBot - curTop));
    const newTop =
      Math.round(Math.max(0, Math.min(100 - height, desiredTopPct)) * 10) / 10;
    const newBot = Math.round((newTop + height) * 10) / 10;
    return band === "header"
      ? { ...prev, headerTop: newTop, headerBottom: newBot }
      : { ...prev, rowTop: newTop, rowBottom: newBot };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pct = getPctFromClientY(e.clientY);
    dragStartPctRef.current = pct;

    // 上の枠（①日付行）または下の枠（②対象者行）のどちらをタップしたかを判定（スマホ操作用に±2.0%の余裕）
    const outerTol = 2.0;
    const hTop = Math.min(ranges.headerTop, ranges.headerBottom);
    const hBot = Math.max(ranges.headerTop, ranges.headerBottom);
    const rTop = Math.min(ranges.rowTop, ranges.rowBottom);
    const rBot = Math.max(ranges.rowTop, ranges.rowBottom);
    const inHeader = pct >= hTop - outerTol && pct <= hBot + outerTol;
    const inRow = pct >= rTop - outerTol && pct <= rBot + outerTol;

    let targetBand: "header" | "row" | null = null;
    if (inHeader && inRow) {
      const hCenter = (hTop + hBot) / 2;
      const rCenter = (rTop + rBot) / 2;
      targetBand =
        Math.abs(pct - hCenter) <= Math.abs(pct - rCenter) ? "header" : "row";
    } else if (inHeader) {
      targetBand = "header";
    } else if (inRow) {
      targetBand = "row";
    }

    if (targetBand) {
      const bandTop = targetBand === "header" ? hTop : rTop;
      const bandBot = targetBand === "header" ? hBot : rBot;
      const bandHeight = Math.max(1.2, bandBot - bandTop);
      const innerEdgeTol = Math.min(1.6, bandHeight * 0.34);

      let edgeMode: "top" | "bottom" | "move";
      if (pct <= bandTop + innerEdgeTol) {
        edgeMode = "top";
      } else if (pct >= bandBot - innerEdgeTol) {
        edgeMode = "bottom";
      } else {
        edgeMode = "move";
      }

      draggingBandRef.current = targetBand;
      dragEdgeModeRef.current = edgeMode;
      grabOffsetPctRef.current = edgeMode === "move" ? pct - bandTop : null;
      setIsDragging(true);
      return;
    }

    // 枠外をタップした場合は何もしない（誤移動防止）
    draggingBandRef.current = null;
    dragEdgeModeRef.current = null;
    grabOffsetPctRef.current = null;
    setIsDragging(false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !draggingBandRef.current || !dragEdgeModeRef.current) return;
    const band = draggingBandRef.current;
    const edgeMode = dragEdgeModeRef.current;
    const currentPct = Math.round(getPctFromClientY(e.clientY) * 10) / 10;

    if (edgeMode === "top") {
      setRanges((prev) => {
        const curBot = band === "header" ? prev.headerBottom : prev.rowBottom;
        const clampedTop = Math.round(Math.max(0, Math.min(curBot - 1.2, currentPct)) * 10) / 10;
        return band === "header"
          ? { ...prev, headerTop: clampedTop }
          : { ...prev, rowTop: clampedTop };
      });
      return;
    }

    if (edgeMode === "bottom") {
      setRanges((prev) => {
        const curTop = band === "header" ? prev.headerTop : prev.rowTop;
        const clampedBot = Math.round(Math.min(100, Math.max(curTop + 1.2, currentPct)) * 10) / 10;
        return band === "header"
          ? { ...prev, headerBottom: clampedBot }
          : { ...prev, rowBottom: clampedBot };
      });
      return;
    }

    // "move": 枠の中央を掴んだ場合は高さ固定で上下移動
    const offset = grabOffsetPctRef.current ?? 0;
    setRanges((prev) =>
      moveBandByTopWithFixedHeight(prev, band, currentPct - offset)
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setIsDragging(false);
    dragStartPctRef.current = null;
    draggingBandRef.current = null;
    dragEdgeModeRef.current = null;
    grabOffsetPctRef.current = null;
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-indigo-900">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
          />
          <Scissors className="h-3.5 w-3.5 text-indigo-600" />
          <span>マトリクス行切り出しモード（行ズレ防止）</span>
        </label>
        {enabled && (
          <button
            type="button"
            onClick={() => setRanges(DEFAULT_RANGES)}
            className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50"
          >
            <RotateCcw className="h-3 w-3" />
            初期位置
          </button>
        )}
      </div>

      {!enabled ? (
        <p className="text-[11px] text-slate-600">
          横長マトリクス表で行ズレ・列ズレが起きる場合にONにしてください（OFFの場合は画像全体から自動抽出します）。
        </p>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-indigo-800">
              まずは下のボタンで自動位置合わせ（手動ドラッグ・スライダー微調整も可）。
            </p>
            <button
              type="button"
              onClick={handleAutoDetectRows}
              disabled={detecting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
            >
              {detecting ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>AIで日付行・対象者行を自動検出中...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>✨ AIで日付行・対象者行を自動位置合わせ</span>
                </>
              )}
            </button>
          </div>
          {detectError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
              {detectError}
            </div>
          )}

          <div className="grid grid-cols-2 items-start gap-3">
            {/* 左：ドラッグ可能な元画像＋2つの帯オーバーレイ */}
            <div
              ref={imgContainerRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="relative cursor-ns-resize select-none overflow-hidden rounded-lg border border-slate-300 bg-slate-900 touch-none"
            >
              <img
                src={imageDataUrl}
                alt="切り出し指定用の勤務表"
                draggable={false}
                className="block w-full h-auto pointer-events-none"
              />
              {/* ① 日付ヘッダー行（青枠） */}
              <div
                className="pointer-events-none absolute left-0 right-0 border-y-2 border-blue-500 bg-blue-500/20"
                style={{
                  top: `${Math.min(ranges.headerTop, ranges.headerBottom)}%`,
                  height: `${Math.max(
                    1,
                    Math.abs(ranges.headerBottom - ranges.headerTop)
                  )}%`,
                }}
              >
                <div className="absolute -top-1 left-1/2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-blue-600 shadow-xs" />
                <span className="inline-block rounded-br bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  ① 日付行
                </span>
                <div className="absolute -bottom-1 left-1/2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-blue-600 shadow-xs" />
              </div>
              {/* ② 対象スタッフ行（赤枠） */}
              <div
                className="pointer-events-none absolute left-0 right-0 border-y-2 border-rose-500 bg-rose-500/25"
                style={{
                  top: `${Math.min(ranges.rowTop, ranges.rowBottom)}%`,
                  height: `${Math.max(
                    1,
                    Math.abs(ranges.rowBottom - ranges.rowTop)
                  )}%`,
                }}
              >
                <div className="absolute -top-1 left-1/2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-rose-600 shadow-xs" />
                <span className="inline-block rounded-br bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  ② 対象者行
                </span>
                <div className="absolute -bottom-1 left-1/2 h-1.5 w-10 -translate-x-1/2 rounded-full bg-rose-600 shadow-xs" />
              </div>
            </div>

            {/* 右：結合プレビュー ＋ 微調整スライダー */}
            <div className="space-y-2.5 sticky top-4">
              {stitchedPreview && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-emerald-700">
                    ✨ AIへ送信する結合プレビュー（日付行＋対象者行のみ）
                  </div>
                  <div className="overflow-x-auto rounded-lg border-2 border-emerald-400 bg-white p-1">
                    <img
                      src={stitchedPreview}
                      alt="結合プレビュー"
                      className="w-full h-auto"
                    />
                  </div>
                </div>
              )}

              {/* 微調整スライダー */}
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-[10px] sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="font-bold text-blue-700">
                    ① 日付行 ({ranges.headerTop.toFixed(1)}% 〜{" "}
                    {ranges.headerBottom.toFixed(1)}%)
                  </div>
                  <label className="flex items-center gap-1.5">
                    <span className="w-6 text-slate-500">位置</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(
                        0,
                        100 - Math.max(1, ranges.headerBottom - ranges.headerTop)
                      )}
                      step={0.2}
                      value={ranges.headerTop}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setRanges((p) => {
                          const h = Math.max(1, p.headerBottom - p.headerTop);
                          const top = Math.max(0, Math.min(100 - h, v));
                          return {
                            ...p,
                            headerTop: Math.round(top * 10) / 10,
                            headerBottom: Math.round((top + h) * 10) / 10,
                          };
                        });
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="w-6 text-slate-500">高さ</span>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={0.2}
                      value={Math.max(1, ranges.headerBottom - ranges.headerTop)}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setRanges((p) => ({
                          ...p,
                          headerBottom:
                            Math.round(Math.min(100, p.headerTop + h) * 10) / 10,
                        }));
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <div className="font-bold text-rose-700">
                    ② 対象者行 ({ranges.rowTop.toFixed(1)}% 〜{" "}
                    {ranges.rowBottom.toFixed(1)}%)
                  </div>
                  <label className="flex items-center gap-1.5">
                    <span className="w-6 text-slate-500">位置</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(
                        0,
                        100 - Math.max(1, ranges.rowBottom - ranges.rowTop)
                      )}
                      step={0.2}
                      value={ranges.rowTop}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setRanges((p) => {
                          const h = Math.max(1, p.rowBottom - p.rowTop);
                          const top = Math.max(0, Math.min(100 - h, v));
                          return {
                            ...p,
                            rowTop: Math.round(top * 10) / 10,
                            rowBottom: Math.round((top + h) * 10) / 10,
                          };
                        });
                      }}
                      className="w-full accent-rose-600"
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="w-6 text-slate-500">高さ</span>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={0.2}
                      value={Math.max(1, ranges.rowBottom - ranges.rowTop)}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setRanges((p) => ({
                          ...p,
                          rowBottom:
                            Math.round(Math.min(100, p.rowTop + h) * 10) / 10,
                        }));
                      }}
                      className="w-full accent-rose-600"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
