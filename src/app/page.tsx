"use client";

import React, { useEffect, useMemo, useState } from "react";
import { signIn, signOut, useSession } from "next-auth/react";
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  KeyRound,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  AppDatabase,
  ExtractedPersonShift,
  ExtractedScheduleResult,
  FamilyMember,
  ShiftEntry,
  ShiftSymbolMaster,
} from "@/types/shift";
import { applyBlankDayRule, resolveMemberBlankFlags } from "@/lib/holidays";

type TabType = "calendar" | "upload" | "symbols" | "family";

export default function HomePage() {
  const { data: session } = useSession();

  const [db, setDb] = useState<AppDatabase | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>("calendar");

  // カレンダー年月 (YYYY-MM)
  const [currentYearMonth, setCurrentYearMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  // メンバーフィルター（null = 全員表示）
  const [selectedMemberFilter, setSelectedMemberFilter] = useState<string | null>(null);
  // 日付クリック時の詳細・手動追加モーダル
  const [selectedDateModal, setSelectedDateModal] = useState<string | null>(null);

  // Googleログイン切り替えモーダル
  const [showAuthModal, setShowAuthModal] = useState(false);

  // APIキー設定モーダル
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [geminiApiKey, setGeminiApiKey] = useState("");

  // 画像アップロード＆AI抽出ステート（勤務表と担当表の2スロット）
  const [dailyImage, setDailyImage] = useState<string | null>(null);
  const [dailyMimeType, setDailyMimeType] = useState<string>("image/png");
  const [weeklyImage, setWeeklyImage] = useState<string | null>(null);
  const [weeklyMimeType, setWeeklyMimeType] = useState<string>("image/png");
  const [targetPersonHint, setTargetPersonHint] = useState<string>("");
  const [analyzingKind, setAnalyzingKind] = useState<"daily" | "weekly" | null>(
    null
  );
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // AIまたはサンプルから抽出された結果
  const [extractedResult, setExtractedResult] =
    useState<ExtractedScheduleResult | null>(null);
  // 抽出されたスタッフ一覧のうち、現在選択しているスタッフ名
  const [selectedExtractedPersonName, setSelectedExtractedPersonName] =
    useState<string>("");
  // 反映先となる家族メンバーID
  const [targetFamilyMemberId, setTargetFamilyMemberId] =
    useState<string>("member-1");
  // プレビュー・手動修正用のシフト配列
  const [editableShifts, setEditableShifts] = useState<ExtractedPersonShift[]>(
    []
  );
  const [savingShifts, setSavingShifts] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // 手動シフト追加フォーム用
  const [manualMemberId, setManualMemberId] = useState<string>("member-1");
  const [manualLabel, setManualLabel] = useState<string>("日勤");
  const [manualStartTime, setManualStartTime] = useState<string>("08:30");
  const [manualEndTime, setManualEndTime] = useState<string>("17:30");
  const [manualIsOff, setManualIsOff] = useState<boolean>(false);

  // 家族メンバー追加・編集フォーム
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberEmail, setNewMemberEmail] = useState("");
  const [newMemberRole, setNewMemberRole] = useState("");
  const [newMemberTargetName, setNewMemberTargetName] = useState("");
  const [newMemberColor, setNewMemberColor] = useState("#2563eb");
  const [newFillWeekdayAsWork, setNewFillWeekdayAsWork] = useState(false);
  const [newWeekdayBlankType, setNewWeekdayBlankType] = useState<"work" | "off">("work");
  const [newFillHolidayAsOff, setNewFillHolidayAsOff] = useState(true);
  const [newHolidayBlankType, setNewHolidayBlankType] = useState<"off" | "work">("off");
  const [editingMember, setEditingMember] = useState<FamilyMember | null>(null);

  // アカウント別シフト一括編集モーダル
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [bulkEditMemberId, setBulkEditMemberId] = useState<string>("");
  const [bulkEditRows, setBulkEditRows] = useState<ShiftEntry[]>([]);
  const [savingBulkEdit, setSavingBulkEdit] = useState(false);

  useEffect(() => {
    const savedKey = localStorage.getItem("SHIFT_APP_GEMINI_KEY") || "";
    setGeminiApiKey(savedKey);
    fetchDb();
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

  async function fetchDb() {
    setLoading(true);
    try {
      const res = await fetch("/api/state");
      const data = await res.json();
      setDb(data);
      if (data.members?.length > 0) {
        setTargetFamilyMemberId(data.members[0].id);
        setManualMemberId(data.members[0].id);
        if (data.members[0].defaultTargetName) {
          setTargetPersonHint((prev) => prev || data.members[0].defaultTargetName);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  // 抽出された人物が切り替わったら名前が近い家族メンバーを自動選択
  useEffect(() => {
    if (!extractedResult || !selectedExtractedPersonName || !db) return;
    const matchedMember = db.members.find(
      (m) =>
        (m.defaultTargetName &&
          m.defaultTargetName.replace(/\s+/g, "") ===
          selectedExtractedPersonName.replace(/\s+/g, "")) ||
        m.name.includes(selectedExtractedPersonName)
    );
    if (matchedMember) {
      setTargetFamilyMemberId(matchedMember.id);
    }
  }, [selectedExtractedPersonName, extractedResult, db]);

  // 抽出人物または反映先メンバーが変わったら、そのメンバー固有の「未記載日ルール」を適用してプレビュー更新
  useEffect(() => {
    if (!extractedResult || !selectedExtractedPersonName) return;
    const personObj = extractedResult.detectedPeople.find(
      (p) => p.name === selectedExtractedPersonName
    );
    if (!personObj) return;
    const baseShifts = personObj.shifts.map((s) => ({ ...s }));
    if (!db) {
      setEditableShifts(baseShifts);
      return;
    }
    const targetMember = db.members.find((m) => m.id === targetFamilyMemberId);
    const ym =
      extractedResult.yearMonth && /^\d{4}-\d{2}$/.test(extractedResult.yearMonth)
        ? extractedResult.yearMonth
        : baseShifts[0]?.date?.slice(0, 7) || currentYearMonth;
    const completed = applyBlankDayRule(
      baseShifts,
      ym,
      targetMember,
      db.symbolMasters,
      extractedResult.workplaceTitle
    );
    setEditableShifts(completed);
  }, [
    selectedExtractedPersonName,
    extractedResult,
    targetFamilyMemberId,
    db,
    currentYearMonth,
  ]);

  // カレンダーの日付グリッド計算
  const calendarDays = useMemo(() => {
    const [year, month] = currentYearMonth.split("-").map(Number);
    const firstDayOfMonth = new Date(year, month - 1, 1);
    const lastDayOfMonth = new Date(year, month, 0);
    const startDayOfWeek = firstDayOfMonth.getDay(); // 0 (Sun) - 6 (Sat)
    const daysInMonth = lastDayOfMonth.getDate();

    const cells: { dateStr: string | null; dayNumber: number | null }[] = [];
    for (let i = 0; i < startDayOfWeek; i++) {
      cells.push({ dateStr: null, dayNumber: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${currentYearMonth}-${String(d).padStart(2, "0")}`;
      cells.push({ dateStr, dayNumber: d });
    }
    return cells;
  }, [currentYearMonth]);

  const changeMonth = (offset: number) => {
    const [year, month] = currentYearMonth.split("-").map(Number);
    const nextDate = new Date(year, month - 1 + offset, 1);
    setCurrentYearMonth(
      `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(
        2,
        "0"
      )}`
    );
  };

  // 画像ファイルの選択（勤務表 / 担当表）＋解析高速化のための自動リサイズ圧縮
  const handleFileUpload = (
    kind: "daily" | "weekly",
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const MAX_SIDE = 2400;
        let width = img.width;
        let height = img.height;
        if (width > MAX_SIDE || height > MAX_SIDE) {
          if (width >= height) {
            height = Math.round((height * MAX_SIDE) / width);
            width = MAX_SIDE;
          } else {
            width = Math.round((width * MAX_SIDE) / height);
            height = MAX_SIDE;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        let finalDataUrl = rawDataUrl;
        let finalMime = file.type || "image/png";
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          finalDataUrl = canvas.toDataURL("image/jpeg", 0.9);
          finalMime = "image/jpeg";
        }
        if (kind === "daily") {
          setDailyImage(finalDataUrl);
          setDailyMimeType(finalMime);
        } else {
          setWeeklyImage(finalDataUrl);
          setWeeklyMimeType(finalMime);
        }
        setExtractedResult(null);
        setAnalyzeError(null);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Gemini APIによる画像解析（勤務表 / 担当表）
  const handleAnalyzeWithGemini = async (kind: "daily" | "weekly") => {
    const imageBase64 = kind === "daily" ? dailyImage : weeklyImage;
    const mimeType = kind === "daily" ? dailyMimeType : weeklyMimeType;
    if (!imageBase64) return;

    setAnalyzingKind(kind);
    setAnalyzeError(null);
    try {
      const res = await fetch("/api/analyze-shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          yearMonth: currentYearMonth,
          customApiKey: geminiApiKey,
          targetPersonHint,
          scheduleKind: kind,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAnalyzeError(data.error || "解析に失敗しました");
        return;
      }
      const result: ExtractedScheduleResult = data.result;
      // 出典名を明確にして勤務表と担当表が同日共存できるようにする
      const normalizedTitle =
        result.workplaceTitle ||
        (kind === "weekly" ? "週ごとの担当表" : "勤務予定表");
      setExtractedResult({
        ...result,
        workplaceTitle: normalizedTitle,
      });
      if (result.detectedPeople && result.detectedPeople.length > 0) {
        const hintMatch = targetPersonHint
          ? result.detectedPeople.find((p) =>
            p.name
              .replace(/\s+/g, "")
              .includes(targetPersonHint.replace(/\s+/g, ""))
          )
          : null;
        setSelectedExtractedPersonName(
          hintMatch ? hintMatch.name : result.detectedPeople[0].name
        );
        showToast(
          `Gemini AIが${kind === "weekly" ? "担当表" : "勤務表"
          }から ${result.detectedPeople.length} 名のスタッフを検出しました！`
        );
      } else {
        setAnalyzeError("画像からスタッフ名やシフトを読み取れませんでした。");
      }
    } catch (err: any) {
      setAnalyzeError(err.message || "通信エラーが発生しました");
    } finally {
      setAnalyzingKind(null);
    }
  };

  // プレビュー画面のシフト行を編集
  const handleUpdateEditableShift = (
    idx: number,
    field: keyof ExtractedPersonShift,
    value: any
  ) => {
    setEditableShifts((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  };

  // 抽出したシフトを共通カレンダーに一括反映
  const handleReflectToCalendar = async () => {
    if (!db || !targetFamilyMemberId || editableShifts.length === 0) return;
    setSavingShifts(true);
    try {
      const payload = editableShifts.map((s) => ({
        memberId: targetFamilyMemberId,
        date: s.date,
        rawSymbol: s.rawText,
        label: s.normalizedLabel,
        startTime: s.isOff ? "" : s.startTime,
        endTime: s.isOff ? "" : s.endTime,
        isOff: s.isOff,
        sourceWorkplace: extractedResult?.workplaceTitle || "画像取り込み",
      }));

      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "saveShifts",
          shifts: payload,
        }),
      });
      const data = await res.json();
      if (data.db) {
        setDb(data.db);
        // 抽出した勤務表の年月（例: "2026-12"）にカレンダー表示を自動移動
        if (
          extractedResult?.yearMonth &&
          /^\d{4}-\d{2}$/.test(extractedResult.yearMonth)
        ) {
          setCurrentYearMonth(extractedResult.yearMonth);
        } else if (payload[0]?.date && /^\d{4}-\d{2}/.test(payload[0].date)) {
          setCurrentYearMonth(payload[0].date.slice(0, 7));
        }
        const memberName =
          data.db.members.find((m: FamilyMember) => m.id === targetFamilyMemberId)
            ?.name || "メンバー";
        showToast(
          `${memberName} のシフト（${payload.length}件）を家族共通カレンダーに反映しました！`
        );
        setActiveTab("calendar");
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSavingShifts(false);
    }
  };

  // 日付モーダルからの単発シフト追加
  const handleAddManualShift = async () => {
    if (!selectedDateModal || !manualMemberId) return;
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveShifts",
        shifts: [
          {
            memberId: manualMemberId,
            date: selectedDateModal,
            rawSymbol: manualLabel,
            label: manualLabel,
            startTime: manualIsOff ? "" : manualStartTime,
            endTime: manualIsOff ? "" : manualEndTime,
            isOff: manualIsOff,
            sourceWorkplace: "手動入力",
          },
        ],
      }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      showToast(`${selectedDateModal} のシフトを保存しました`);
    }
  };

  const handleDeleteShift = async (shiftId: string) => {
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteShift", shiftId }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      showToast("シフトを削除しました");
    }
  };

  // シフト記号マスタの更新・保存
  const handleSaveSymbolMasters = async (newMasters: ShiftSymbolMaster[]) => {
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveSymbols",
        symbolMasters: newMasters,
      }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      showToast("シフト記号マスタを保存しました");
    }
  };

  // 家族メンバー追加
  const handleAddFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim()) return;
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveMember",
        member: {
          id: `member-${Date.now()}`,
          name: newMemberName.trim(),
          email:
            newMemberEmail.trim() ||
            `${newMemberName.trim().toLowerCase()}@gmail.com`,
          roleLabel: newMemberRole.trim() || "職場・シフト",
          defaultTargetName: newMemberTargetName.trim() || newMemberName.trim(),
          fillWeekdayAsWork: newFillWeekdayAsWork,
          weekdayBlankType: newWeekdayBlankType,
          fillHolidayAsOff: newFillHolidayAsOff,
          holidayBlankType: newHolidayBlankType,
          color: newMemberColor,
        },
      }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      setNewMemberName("");
      setNewMemberEmail("");
      setNewMemberRole("");
      setNewMemberTargetName("");
      showToast("家族メンバーを追加しました！");
    }
  };

  // 家族メンバー編集保存
  const handleUpdateFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !editingMember.name.trim()) return;
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveMember",
        member: editingMember,
      }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      setEditingMember(null);
      showToast("アカウント情報を更新しました！");
    }
  };

  // 家族メンバー削除
  const handleDeleteFamilyMember = async (member: FamilyMember) => {
    if (!db || db.members.length <= 1) {
      showToast("最後の1人のアカウントは削除できません");
      return;
    }
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "deleteMember",
        memberId: member.id,
      }),
    });
    const data = await res.json();
    if (data.db) {
      setDb(data.db);
      if (targetFamilyMemberId === member.id && data.db.members[0]) {
        setTargetFamilyMemberId(data.db.members[0].id);
      }
      showToast(`${member.name} を削除しました`);
    }
  };

  // アカウント別シフト一括編集モーダルを開く / メンバー切り替え
  const loadBulkEditForMember = (memberId: string) => {
    setBulkEditMemberId(memberId);
    if (!db) return;
    const prefix = `${currentYearMonth}-`;
    const rows = db.shifts
      .filter((s) => s.memberId === memberId && s.date.startsWith(prefix))
      .map((s) => ({ ...s }))
      .sort((a, b) => a.date.localeCompare(b.date));
    setBulkEditRows(rows);
  };

  const openBulkEditModal = (initialMemberId?: string) => {
    if (!db || db.members.length === 0) return;
    const targetId = initialMemberId || selectedMemberFilter || db.members[0].id;
    loadBulkEditForMember(targetId);
    setShowBulkEditModal(true);
  };

  const handleSaveBulkEdit = async () => {
    if (!bulkEditMemberId) return;
    setSavingBulkEdit(true);
    try {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bulkUpdateMemberMonthShifts",
          memberId: bulkEditMemberId,
          yearMonth: currentYearMonth,
          shifts: bulkEditRows,
        }),
      });
      const data = await res.json();
      if (data.db) {
        setDb(data.db);
        setShowBulkEditModal(false);
        const memberName =
          data.db.members.find((m: FamilyMember) => m.id === bulkEditMemberId)
            ?.name || "アカウント";
        showToast(
          `${memberName} の ${currentYearMonth} シフト（${bulkEditRows.length}件）を一括更新しました！`
        );
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSavingBulkEdit(false);
    }
  };

  if (loading || !db) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-slate-600">
          <RefreshCw className="h-6 w-6 animate-spin text-blue-600" />
          <span className="font-medium">家族共有シフトアプリを読み込み中...</span>
        </div>
      </div>
    );
  }

  const currentLoggedUser = session?.user || {
    name: db.members[0]?.name || "パパ（健太）",
    email: db.members[0]?.email || "kenta.family@gmail.com",
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* トースト通知 */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-xl">
          <Check className="h-4 w-4 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* トップヘッダー */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <CalendarIcon className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-slate-900">
                  ファミシフト AI
                </h1>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200">
                  {db.familyName}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                異なる勤務表画像から任意の人のシフトを抽出し、家族全員で共有
              </p>
            </div>
          </div>

          {/* 右側アクション（Gemini API設定 & Googleアカウント切り替え） */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowApiKeyModal(true)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-600" />
              <span>Gemini API設定</span>
              {geminiApiKey && (
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
              )}
            </button>

            <button
              onClick={() => setShowAuthModal(true)}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">
                G
              </span>
              <span className="max-w-[130px] truncate">
                {currentLoggedUser.name}
              </span>
            </button>
          </div>
        </div>

        {/* ナビゲーションタブ */}
        <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pt-1">
          <button
            onClick={() => setActiveTab("calendar")}
            className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${activeTab === "calendar"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
          >
            <CalendarIcon className="h-4 w-4" />
            <span>家族共有カレンダー</span>
          </button>

          <button
            onClick={() => setActiveTab("upload")}
            className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${activeTab === "upload"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
          >
            <Camera className="h-4 w-4" />
            <span>勤務表画像からシフト取り込み</span>
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
              AI OCR
            </span>
          </button>

          <button
            onClick={() => setActiveTab("symbols")}
            className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${activeTab === "symbols"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
          >
            <Clock className="h-4 w-4" />
            <span>シフト記号・時間帯マスタ</span>
          </button>

          <button
            onClick={() => setActiveTab("family")}
            className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${activeTab === "family"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
          >
            <Users className="h-4 w-4" />
            <span>家族共有・Googleログイン管理</span>
          </button>
        </div>
      </header>

      {/* メインコンテンツ */}
      <main className="mx-auto max-w-6xl px-4 pt-6">
        {/* ======================== TAB 1: 家族共有カレンダー ======================== */}
        {activeTab === "calendar" && (
          <div className="space-y-5">
            {/* カレンダー上部バー: 年月切り替え + 家族メンバーフィルター + 画像アップロード誘導 */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => changeMonth(-1)}
                  className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"
                  title="前月"
                >
                  <ChevronLeft className="h-5 w-5 text-slate-700" />
                </button>
                <div className="min-w-[140px] text-center text-lg font-bold text-slate-900">
                  {currentYearMonth.split("-")[0]}年
                  {Number(currentYearMonth.split("-")[1])}月
                </div>
                <button
                  onClick={() => changeMonth(1)}
                  className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"
                  title="翌月"
                >
                  <ChevronRight className="h-5 w-5 text-slate-700" />
                </button>
              </div>

              {/* 家族メンバー色分けフィルター */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setSelectedMemberFilter(null)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${selectedMemberFilter === null
                      ? "bg-slate-900 text-white shadow-sm"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                >
                  家族全員 ({db.members.length}人)
                </button>
                {db.members.map((member) => {
                  const isSelected = selectedMemberFilter === member.id;
                  return (
                    <button
                      key={member.id}
                      onClick={() =>
                        setSelectedMemberFilter(isSelected ? null : member.id)
                      }
                      className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition"
                      style={{
                        borderColor: member.color,
                        backgroundColor: isSelected ? member.color : "#ffffff",
                        color: isSelected ? "#ffffff" : member.color,
                      }}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: isSelected ? "#ffffff" : member.color,
                        }}
                      />
                      <span>{member.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => openBulkEditModal()}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50"
                >
                  <Pencil className="h-3.5 w-3.5 text-blue-600" />
                  <span>アカウント別一括編集</span>
                </button>

                <button
                  onClick={() => setActiveTab("upload")}
                  className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"
                >
                  <Camera className="h-4 w-4" />
                  <span>勤務表の画像を読み込む</span>
                </button>
              </div>
            </div>

            {/* カレンダーグリッド */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {/* 曜日ヘッダー */}
              <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-bold text-slate-600">
                <div className="py-2.5 text-rose-600">日</div>
                <div className="py-2.5">月</div>
                <div className="py-2.5">火</div>
                <div className="py-2.5">水</div>
                <div className="py-2.5">木</div>
                <div className="py-2.5">金</div>
                <div className="py-2.5 text-blue-600">土</div>
              </div>

              {/* 日付セル */}
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-200">
                {calendarDays.map((cell, idx) => {
                  if (!cell.dateStr) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="min-h-[115px] bg-slate-50/50"
                      />
                    );
                  }

                  const dayOfWeek = idx % 7;
                  const dayShifts = db.shifts.filter(
                    (s) =>
                      s.date === cell.dateStr &&
                      (!selectedMemberFilter ||
                        s.memberId === selectedMemberFilter)
                  );

                  return (
                    <div
                      key={cell.dateStr}
                      onClick={() => setSelectedDateModal(cell.dateStr)}
                      className="group relative min-h-[115px] cursor-pointer p-1.5 transition hover:bg-blue-50/40"
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${dayOfWeek === 0
                              ? "text-rose-600"
                              : dayOfWeek === 6
                                ? "text-blue-600"
                                : "text-slate-700"
                            }`}
                        >
                          {cell.dayNumber}
                        </span>
                        <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 group-hover:inline">
                          +編集
                        </span>
                      </div>

                      <div className="space-y-1">
                        {dayShifts.map((shift) => {
                          const member = db.members.find(
                            (m) => m.id === shift.memberId
                          );
                          if (!member) return null;

                          return (
                            <div
                              key={shift.id}
                              className="flex flex-col rounded-md border px-1.5 py-1 text-[11px] leading-tight shadow-2xs"
                              style={{
                                borderColor: shift.isOff
                                  ? "#cbd5e1"
                                  : `${member.color}40`,
                                backgroundColor: shift.isOff
                                  ? "#f8fafc"
                                  : `${member.color}12`,
                              }}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span
                                  className="truncate font-bold"
                                  style={{ color: member.color }}
                                >
                                  {member.name.split("（")[0]}
                                </span>
                                <span
                                  className={`rounded px-1 py-0.2 font-semibold ${shift.isOff
                                      ? "bg-slate-200 text-slate-600"
                                      : "text-white"
                                    }`}
                                  style={
                                    shift.isOff
                                      ? undefined
                                      : { backgroundColor: member.color }
                                  }
                                >
                                  {shift.label}
                                </span>
                              </div>
                              {!shift.isOff &&
                                (shift.startTime || shift.endTime) && (
                                  <div className="mt-0.5 text-[10px] font-medium text-slate-600">
                                    {shift.startTime}〜{shift.endTime}
                                  </div>
                                )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ======================== TAB 2: 勤務表画像からシフト取り込み ======================== */}
        {activeTab === "upload" && (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* 左カラム: 勤務表（日別）＆担当表（週別）の2スロットアップロード */}
            <div className="space-y-5 lg:col-span-5">
              {/* 共通：抽出したい人物名ヒント */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <label className="block text-xs font-bold text-slate-700">
                  抽出したい人の名前（任意・空欄でも全員自動検出）
                </label>
                <input
                  type="text"
                  value={targetPersonHint}
                  onChange={(e) => setTargetPersonHint(e.target.value)}
                  placeholder="例: 阿部"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* カードA: 勤務表（日別シフト） */}
              <div className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <CalendarDays className="h-5 w-5 text-blue-600" />
                    <span>1A. 勤務表（日別シフト）をアップ</span>
                  </h2>
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">
                    当直・早番・日勤など
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  カレンダー型・マトリクス型・時間帯記載などの日別勤務予定表をアップロードします。
                </p>

                <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/40 p-4 text-center transition hover:bg-blue-50">
                  <Camera className="h-6 w-6 text-blue-600" />
                  <span className="mt-1.5 text-xs font-semibold text-blue-700">
                    勤務表の画像を選択（PNG / JPG）
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleFileUpload("daily", e)}
                    className="hidden"
                  />
                </label>

                {dailyImage && (
                  <div className="mt-3 space-y-2.5">
                    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                      <img
                        src={dailyImage}
                        alt="アップロードされた勤務表"
                        className="max-h-48 w-full object-contain"
                      />
                      <button
                        onClick={() => setDailyImage(null)}
                        className="absolute right-2 top-2 rounded-full bg-slate-900/70 p-1 text-white hover:bg-slate-900"
                        title="画像をクリア"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      onClick={() => handleAnalyzeWithGemini("daily")}
                      disabled={analyzingKind !== null}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:from-blue-700 hover:to-indigo-700 disabled:opacity-50"
                    >
                      {analyzingKind === "daily" ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          <span>勤務表をAI解析中...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          <span>この勤務表をGemini AIで解析する</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* カードB: 担当表（週ごとの業務担当） */}
              <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
                    <span>1B. 担当表（週ごとの担当）をアップ</span>
                  </h2>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    保守・HBO・カテ等
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  週ごとの業務担当表をアップロードします。上の勤務表と同じ日にも消えずに両方表示できます。
                </p>

                <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 p-4 text-center transition hover:bg-emerald-50">
                  <Upload className="h-6 w-6 text-emerald-600" />
                  <span className="mt-1.5 text-xs font-semibold text-emerald-700">
                    週ごとの担当表の画像を選択（PNG / JPG）
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleFileUpload("weekly", e)}
                    className="hidden"
                  />
                </label>

                {weeklyImage && (
                  <div className="mt-3 space-y-2.5">
                    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                      <img
                        src={weeklyImage}
                        alt="アップロードされた担当表"
                        className="max-h-48 w-full object-contain"
                      />
                      <button
                        onClick={() => setWeeklyImage(null)}
                        className="absolute right-2 top-2 rounded-full bg-slate-900/70 p-1 text-white hover:bg-slate-900"
                        title="画像をクリア"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      onClick={() => handleAnalyzeWithGemini("weekly")}
                      disabled={analyzingKind !== null}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50"
                    >
                      {analyzingKind === "weekly" ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          <span>担当表をAI解析中...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          <span>この担当表をGemini AIで解析する</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {analyzeError && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-semibold">{analyzeError}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      onClick={() => setShowApiKeyModal(true)}
                      className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
                    >
                      Gemini APIキーを設定する
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 右カラム: 任意の人の選択・シフトプレビュー編集・カレンダー反映 */}
            <div className="lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <UserCheck className="h-5 w-5 text-blue-600" />
                  <span>
                    2. 勤務表から「誰のシフトか」を選んで共通カレンダーに反映
                  </span>
                </h2>

                {!extractedResult ? (
                  <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 py-16 text-center">
                    <Users className="h-10 w-10 text-slate-400" />
                    <p className="mt-3 text-sm font-semibold text-slate-700">
                      左側から勤務表の画像をアップロードしてAI解析を実行してください
                    </p>
                    <p className="mt-1 max-w-md text-xs text-slate-500">
                      表の中に複数人のスタッフが載っていても、AIが全員の名前をリストアップし、タップ1つで任意の人のシフトだけを抜き出せます。
                    </p>
                  </div>
                ) : (
                  <div className="mt-4 space-y-5">
                    {/* 勤務表タイトル情報 */}
                    <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-200">
                      <div className="text-xs font-semibold text-slate-500">
                        読み取った勤務表
                      </div>
                      <div className="text-sm font-bold text-slate-900">
                        {extractedResult.workplaceTitle}
                      </div>
                      {extractedResult.notes && (
                        <div className="mt-1 text-xs text-slate-600">
                          検出ルール: {extractedResult.notes}
                        </div>
                      )}
                    </div>

                    {/* STEP A: 画像から検出されたスタッフ一覧（任意の人のシフトを選択） */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700">
                        ① 勤務表の画像から検出された人（タップして抽出対象を選択）
                      </label>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {extractedResult.detectedPeople.map((person) => {
                          const active =
                            person.name === selectedExtractedPersonName;
                          return (
                            <button
                              key={person.name}
                              onClick={() =>
                                setSelectedExtractedPersonName(person.name)
                              }
                              className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${active
                                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                }`}
                            >
                              <span>{person.name}</span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] ${active
                                    ? "bg-blue-500 text-white"
                                    : "bg-slate-100 text-slate-600"
                                  }`}
                              >
                                {person.shifts.length}日分
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* STEP B: どの家族メンバーのカレンダーに反映するか */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700">
                        ② 反映先の家族メンバー（共通カレンダーでの表示先）
                      </label>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {db.members.map((member) => {
                          const active = member.id === targetFamilyMemberId;
                          return (
                            <button
                              key={member.id}
                              onClick={() => setTargetFamilyMemberId(member.id)}
                              className="flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition"
                              style={{
                                borderColor: active ? member.color : "#e2e8f0",
                                backgroundColor: active
                                  ? member.color
                                  : "#ffffff",
                                color: active ? "#ffffff" : "#334155",
                              }}
                            >
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{
                                  backgroundColor: active
                                    ? "#ffffff"
                                    : member.color,
                                }}
                              />
                              <span>{member.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* STEP C: 抽出したシフト一覧のプレビュー＆手動修正テーブル */}
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-700">
                          ③ 「{selectedExtractedPersonName}」の抽出シフト確認・微調整（
                          {editableShifts.length}日分）
                        </label>
                        <span className="text-[11px] text-slate-500">
                          ※反映前にラベルや時間を自由に手直しできます
                        </span>
                      </div>

                      <div className="mt-2 max-h-[340px] overflow-y-auto rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-slate-100 text-slate-700">
                            <tr>
                              <th className="px-3 py-2">日付</th>
                              <th className="px-2 py-2">元表記</th>
                              <th className="px-2 py-2">表示ラベル</th>
                              <th className="px-2 py-2">種別</th>
                              <th className="px-2 py-2">開始</th>
                              <th className="px-2 py-2">終了</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {editableShifts.map((s, idx) => (
                              <tr key={`${s.date}-${idx}`} className="hover:bg-slate-50">
                                <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">
                                  {s.date}
                                </td>
                                <td className="px-2 py-2">
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                                    {s.rawText}
                                  </span>
                                </td>
                                <td className="px-2 py-2">
                                  <input
                                    type="text"
                                    value={s.normalizedLabel}
                                    onChange={(e) =>
                                      handleUpdateEditableShift(
                                        idx,
                                        "normalizedLabel",
                                        e.target.value
                                      )
                                    }
                                    className="w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                                  />
                                </td>
                                <td className="px-2 py-2">
                                  <select
                                    value={s.isOff ? "off" : "work"}
                                    onChange={(e) =>
                                      handleUpdateEditableShift(
                                        idx,
                                        "isOff",
                                        e.target.value === "off"
                                      )
                                    }
                                    className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                                  >
                                    <option value="work">出勤</option>
                                    <option value="off">休日</option>
                                  </select>
                                </td>
                                <td className="px-2 py-2">
                                  {!s.isOff && (
                                    <input
                                      type="time"
                                      value={s.startTime}
                                      onChange={(e) =>
                                        handleUpdateEditableShift(
                                          idx,
                                          "startTime",
                                          e.target.value
                                        )
                                      }
                                      className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                                    />
                                  )}
                                </td>
                                <td className="px-2 py-2">
                                  {!s.isOff && (
                                    <input
                                      type="time"
                                      value={s.endTime}
                                      onChange={(e) =>
                                        handleUpdateEditableShift(
                                          idx,
                                          "endTime",
                                          e.target.value
                                        )
                                      }
                                      className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                                    />
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* カレンダー反映ボタン */}
                    <button
                      onClick={handleReflectToCalendar}
                      disabled={savingShifts}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-sm font-bold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="h-5 w-5" />
                      <span>
                        このシフト（{editableShifts.length}
                        日分）を共通カレンダーに反映する
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ======================== TAB 3: シフト記号・時間帯マスタ ======================== */}
        {activeTab === "symbols" && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  シフト記号・時間帯マスタ設定
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  勤務表の画像に「早」「日」「夜」「A」「公」などの記号だけが書かれている場合、このマスタの時間帯に自動変換してカレンダーへ反映します。
                </p>
              </div>
              <button
                onClick={() => {
                  const next: ShiftSymbolMaster[] = [
                    ...db.symbolMasters,
                    {
                      id: `sym-${Date.now()}`,
                      symbol: "新",
                      label: "新規シフト",
                      startTime: "09:00",
                      endTime: "18:00",
                      isOff: false,
                      badgeColor: "#2563eb",
                    },
                  ];
                  handleSaveSymbolMasters(next);
                }}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                <span>新しいシフト記号を追加</span>
              </button>
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">勤務表の記号</th>
                    <th className="px-3 py-2.5">カレンダー表示名</th>
                    <th className="px-3 py-2.5">出勤 / 休日</th>
                    <th className="px-3 py-2.5">開始時刻</th>
                    <th className="px-3 py-2.5">終了時刻</th>
                    <th className="px-3 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {db.symbolMasters.map((sym, idx) => (
                    <tr key={sym.id}>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={sym.symbol}
                          onChange={(e) => {
                            const copy = [...db.symbolMasters];
                            copy[idx] = { ...sym, symbol: e.target.value };
                            setDb({ ...db, symbolMasters: copy });
                          }}
                          className="w-20 rounded border border-slate-300 px-2 py-1 font-bold"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={sym.label}
                          onChange={(e) => {
                            const copy = [...db.symbolMasters];
                            copy[idx] = { ...sym, label: e.target.value };
                            setDb({ ...db, symbolMasters: copy });
                          }}
                          className="w-36 rounded border border-slate-300 px-2 py-1"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <select
                          value={sym.isOff ? "off" : "work"}
                          onChange={(e) => {
                            const copy = [...db.symbolMasters];
                            copy[idx] = {
                              ...sym,
                              isOff: e.target.value === "off",
                            };
                            setDb({ ...db, symbolMasters: copy });
                          }}
                          className="rounded border border-slate-300 px-2 py-1"
                        >
                          <option value="work">出勤</option>
                          <option value="off">休日・休暇</option>
                        </select>
                      </td>
                      <td className="px-3 py-2.5">
                        {!sym.isOff && (
                          <input
                            type="time"
                            value={sym.startTime}
                            onChange={(e) => {
                              const copy = [...db.symbolMasters];
                              copy[idx] = { ...sym, startTime: e.target.value };
                              setDb({ ...db, symbolMasters: copy });
                            }}
                            className="rounded border border-slate-300 px-2 py-1"
                          />
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {!sym.isOff && (
                          <input
                            type="time"
                            value={sym.endTime}
                            onChange={(e) => {
                              const copy = [...db.symbolMasters];
                              copy[idx] = { ...sym, endTime: e.target.value };
                              setDb({ ...db, symbolMasters: copy });
                            }}
                            className="rounded border border-slate-300 px-2 py-1"
                          />
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          onClick={() => {
                            const next = db.symbolMasters.filter(
                              (item) => item.id !== sym.id
                            );
                            handleSaveSymbolMasters(next);
                          }}
                          className="rounded p-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                onClick={() => handleSaveSymbolMasters(db.symbolMasters)}
                className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
              >
                <Check className="h-4 w-4" />
                <span>変更を保存する</span>
              </button>
            </div>
          </div>
        )}

        {/* ======================== TAB 4: 家族共有・Googleログイン管理 ======================== */}
        {activeTab === "family" && (
          <div className="grid gap-6 md:grid-cols-12">
            {/* 左側: 家族メンバー一覧と追加 */}
            <div className="space-y-5 md:col-span-7">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-base font-bold text-slate-900">
                  家族メンバーとGoogleアカウント連携
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  各自が自分のGoogleアカウントでログインし、共通のシフトカレンダーを閲覧・更新できます。
                </p>

                <div className="mt-4 space-y-3">
                  {db.members.map((member) => (
                    <div
                      key={member.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold text-white"
                          style={{ backgroundColor: member.color }}
                        >
                          {member.name.slice(0, 1)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {member.name}
                            </span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                              {member.roleLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Google: {member.email} / 勤務表上の氏名:{" "}
                            <strong className="text-slate-700">
                              {member.defaultTargetName || "未設定"}
                            </strong>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                            <span>作成条件:</span>
                            {(() => {
                              const flags = resolveMemberBlankFlags(member);
                              if (!flags.fillWeekdayAsWork && !flags.fillHolidayAsOff) {
                                return (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                                    補完なし
                                  </span>
                                );
                              }
                              return (
                                <>
                                  {flags.fillWeekdayAsWork && (
                                    <span className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700">
                                      平日未記載={flags.weekdayBlankType === "off" ? "休日" : "日勤"}
                                    </span>
                                  )}
                                  {flags.fillHolidayAsOff && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                                      土日祝未記載={flags.holidayBlankType === "work" ? "日勤" : "休日"}
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            const flags = resolveMemberBlankFlags(member);
                            setEditingMember({
                              ...member,
                              fillWeekdayAsWork: flags.fillWeekdayAsWork,
                              weekdayBlankType: flags.weekdayBlankType,
                              fillHolidayAsOff: flags.fillHolidayAsOff,
                              holidayBlankType: flags.holidayBlankType,
                            });
                          }}
                          className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          title="アカウントを編集"
                        >
                          <Pencil className="h-3.5 w-3.5 text-blue-600" />
                          <span>編集</span>
                        </button>
                        {db.members.length > 1 && (
                          <button
                            onClick={() => handleDeleteFamilyMember(member)}
                            className="flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                            title="アカウントを削除"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* メンバー追加フォーム */}
                <form
                  onSubmit={handleAddFamilyMember}
                  className="mt-6 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="text-xs font-bold text-slate-800">
                    ＋ 新しい家族メンバーを追加
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        表示名（例: 長男（翔太））
                      </label>
                      <input
                        type="text"
                        required
                        value={newMemberName}
                        onChange={(e) => setNewMemberName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        勤務表に書かれている本名（例: 佐藤 翔太）
                      </label>
                      <input
                        type="text"
                        value={newMemberTargetName}
                        onChange={(e) => setNewMemberTargetName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Googleメールアドレス
                      </label>
                      <input
                        type="email"
                        value={newMemberEmail}
                        onChange={(e) => setNewMemberEmail(e.target.value)}
                        placeholder="example@gmail.com"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        職場・役割メモ＆テーマ色
                      </label>
                      <div className="mt-1 flex gap-2">
                        <input
                          type="text"
                          value={newMemberRole}
                          onChange={(e) => setNewMemberRole(e.target.value)}
                          placeholder="例: コンビニバイト"
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="color"
                          value={newMemberColor}
                          onChange={(e) => setNewMemberColor(e.target.value)}
                          className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white"
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        未記載日の取り扱い
                      </label>
                      <div className="mt-1.5 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={newFillWeekdayAsWork}
                              onChange={(e) =>
                                setNewFillWeekdayAsWork(e.target.checked)
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                            <span>平日</span>
                          </label>
                          <select
                            disabled={!newFillWeekdayAsWork}
                            value={newWeekdayBlankType}
                            onChange={(e) =>
                              setNewWeekdayBlankType(e.target.value as "work" | "off")
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-40"
                          >
                            <option value="work">日勤として登録</option>
                            <option value="off">休日として登録</option>
                          </select>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={newFillHolidayAsOff}
                              onChange={(e) =>
                                setNewFillHolidayAsOff(e.target.checked)
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                            <span>土日祝日</span>
                          </label>
                          <select
                            disabled={!newFillHolidayAsOff}
                            value={newHolidayBlankType}
                            onChange={(e) =>
                              setNewHolidayBlankType(e.target.value as "off" | "work")
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-40"
                          >
                            <option value="off">休日として登録</option>
                            <option value="work">日勤として登録</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    メンバーを登録する
                  </button>
                </form>
              </div>
            </div>

            {/* 右側: 家族招待コード & 本番Google OAuth設定ガイド */}
            <div className="space-y-5 md:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Share2 className="h-5 w-5 text-blue-600" />
                  <span>家族招待コード・URL共有</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  家族に以下の招待コードを共有すると、同じファミリーカレンダーに参加できます。
                </p>

                <div className="mt-4 flex items-center justify-between rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
                  <div>
                    <div className="text-[10px] font-semibold text-blue-600">
                      ファミリー招待コード
                    </div>
                    <div className="font-mono text-base font-bold text-blue-950">
                      {db.inviteCode}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(db.inviteCode);
                      showToast("招待コードをコピーしました");
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    コピー
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h3 className="text-sm font-bold text-slate-900">
                  Googleログイン（本番OAuth / ローカルモック両対応）
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  現在はローカルですぐに家族全員分の動作を試せるよう、ワンクリックの
                  <strong>「Googleアカウント（ローカル家族デモ）」</strong>
                  が有効になっています。
                </p>
                <div className="mt-3 rounded-xl bg-slate-900 p-3 font-mono text-[11px] text-slate-200">
                  <div># .env.local に設定するだけで本番Google認証に自動切替</div>
                  <div className="text-emerald-400">
                    GEMINI_API_KEY=&quot;AIzaSy...&quot;
                  </div>
                  <div className="text-sky-400">
                    GOOGLE_CLIENT_ID=&quot;xxx.apps.googleusercontent.com&quot;
                  </div>
                  <div className="text-sky-400">
                    GOOGLE_CLIENT_SECRET=&quot;GOCSPX-...&quot;
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ======================== モーダル1: 日付クリック時のシフト詳細＆手動追加 ======================== */}
      {selectedDateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {selectedDateModal} の家族シフト
              </h3>
              <button
                onClick={() => setSelectedDateModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* 登録済みシフト一覧 */}
            <div className="mt-3 space-y-2">
              {db.shifts.filter((s) => s.date === selectedDateModal).length ===
                0 ? (
                <p className="py-4 text-center text-xs text-slate-400">
                  この日のシフトはまだ登録されていません
                </p>
              ) : (
                db.shifts
                  .filter((s) => s.date === selectedDateModal)
                  .map((shift) => {
                    const member = db.members.find(
                      (m) => m.id === shift.memberId
                    );
                    return (
                      <div
                        key={shift.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200 p-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{
                                backgroundColor: member?.color || "#3b82f6",
                              }}
                            />
                            <span className="text-xs font-bold text-slate-900">
                              {member?.name}
                            </span>
                            <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700">
                              {shift.label}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {shift.isOff
                              ? "休日・お休み"
                              : `時間: ${shift.startTime} 〜 ${shift.endTime}`}{" "}
                            （{shift.sourceWorkplace || "手動"}）
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteShift(shift.id)}
                          className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                          title="削除"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })
              )}
            </div>

            {/* 手動追加・上書きフォーム */}
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="text-xs font-bold text-slate-800">
                ＋ この日にシフトを追加・変更
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-600">
                    メンバー
                  </label>
                  <select
                    value={manualMemberId}
                    onChange={(e) => setManualMemberId(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    {db.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">
                    シフト名（日勤・早番・休み等）
                  </label>
                  <input
                    type="text"
                    value={manualLabel}
                    onChange={(e) => setManualLabel(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">
                    開始時刻
                  </label>
                  <input
                    type="time"
                    disabled={manualIsOff}
                    value={manualStartTime}
                    onChange={(e) => setManualStartTime(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600">
                    終了時刻
                  </label>
                  <input
                    type="time"
                    disabled={manualIsOff}
                    value={manualEndTime}
                    onChange={(e) => setManualEndTime(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={manualIsOff}
                    onChange={(e) => setManualIsOff(e.target.checked)}
                  />
                  <span>休日・公休として登録</span>
                </label>
                <button
                  onClick={handleAddManualShift}
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                >
                  保存する
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================== モーダル2: Gemini APIキー設定 ======================== */}
      {showApiKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Gemini APIキー設定
              </h3>
              <button
                onClick={() => setShowApiKeyModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-600">
              Google AI Studio で取得した無料の{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono">
                GEMINI_API_KEY
              </code>{" "}
              を入力すると、お手持ちのあらゆる勤務表写真・スクリーンショットを
              Gemini 3.8 Flash で実画像OCR解析できます。
            </p>
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              placeholder="AIzaSy..."
              className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setShowApiKeyModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
              >
                キャンセル
              </button>
              <button
                onClick={() => {
                  const trimmed = geminiApiKey.trim();
                  setGeminiApiKey(trimmed);
                  localStorage.setItem("SHIFT_APP_GEMINI_KEY", trimmed);
                  setShowApiKeyModal(false);
                  showToast("Gemini APIキーをブラウザに保存しました");
                }}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                保存する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================== モーダル3: Googleアカウント切り替え ======================== */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Googleアカウントで家族ログイン
              </h3>
              <button
                onClick={() => setShowAuthModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
              現在のログイン中:{" "}
              <strong>
                {currentLoggedUser.name} ({currentLoggedUser.email})
              </strong>
            </div>

            <div className="mt-4 space-y-2">
              <div className="text-xs font-bold text-slate-600">
                家族のGoogleアカウントをワンクリックで切り替え（ローカル動作確認用）
              </div>
              {db.members.map((member) => (
                <button
                  key={member.id}
                  onClick={() => {
                    signIn("family-mock-google", {
                      memberId: member.id,
                      redirect: false,
                    }).then(() => {
                      setShowAuthModal(false);
                      showToast(`${member.name} としてログインしました`);
                    });
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white"
                      style={{ backgroundColor: member.color }}
                    >
                      G
                    </span>
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        {member.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {member.email}
                      </div>
                    </div>
                  </div>
                  <LogIn className="h-4 w-4 text-slate-400" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ======================== モーダル4: 家族アカウント編集 ======================== */}
      {editingMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                アカウント情報の編集
              </h3>
              <button
                onClick={() => setEditingMember(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateFamilyMember} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  表示名
                </label>
                <input
                  type="text"
                  required
                  value={editingMember.name}
                  onChange={(e) =>
                    setEditingMember({ ...editingMember, name: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  勤務表・担当表に書かれている氏名
                </label>
                <input
                  type="text"
                  value={editingMember.defaultTargetName || ""}
                  onChange={(e) =>
                    setEditingMember({
                      ...editingMember,
                      defaultTargetName: e.target.value,
                    })
                  }
                  placeholder="例: 阿部"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Googleメールアドレス
                </label>
                <input
                  type="email"
                  value={editingMember.email}
                  onChange={(e) =>
                    setEditingMember({
                      ...editingMember,
                      email: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    職場・役割メモ
                  </label>
                  <input
                    type="text"
                    value={editingMember.roleLabel}
                    onChange={(e) =>
                      setEditingMember({
                        ...editingMember,
                        roleLabel: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    テーマ色
                  </label>
                  <input
                    type="color"
                    value={editingMember.color}
                    onChange={(e) =>
                      setEditingMember({
                        ...editingMember,
                        color: e.target.value,
                      })
                    }
                    className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  未記載日の取り扱い
                </label>
                <div className="mt-1.5 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(editingMember.fillWeekdayAsWork)}
                        onChange={(e) =>
                          setEditingMember({
                            ...editingMember,
                            fillWeekdayAsWork: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>平日</span>
                    </label>
                    <select
                      disabled={!editingMember.fillWeekdayAsWork}
                      value={editingMember.weekdayBlankType || "work"}
                      onChange={(e) =>
                        setEditingMember({
                          ...editingMember,
                          weekdayBlankType: e.target.value as "work" | "off",
                        })
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs disabled:opacity-40"
                    >
                      <option value="work">日勤として登録</option>
                      <option value="off">休日として登録</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(editingMember.fillHolidayAsOff)}
                        onChange={(e) =>
                          setEditingMember({
                            ...editingMember,
                            fillHolidayAsOff: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>土日祝日</span>
                    </label>
                    <select
                      disabled={!editingMember.fillHolidayAsOff}
                      value={editingMember.holidayBlankType || "off"}
                      onChange={(e) =>
                        setEditingMember({
                          ...editingMember,
                          holidayBlankType: e.target.value as "off" | "work",
                        })
                      }
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs disabled:opacity-40"
                    >
                      <option value="off">休日として登録</option>
                      <option value="work">日勤として登録</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
                >
                  変更を保存する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================== モーダル5: アカウント別シフト一括編集 ======================== */}
      {showBulkEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  アカウント別シフト一括編集（{currentYearMonth}）
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  アカウントを選んで、この月のカレンダーに反映されたシフトをまとめて修正・削除できます。
                </p>
              </div>
              <button
                onClick={() => setShowBulkEditModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* アカウント切り替えバー */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {db.members.map((m) => {
                  const active = m.id === bulkEditMemberId;
                  return (
                    <button
                      key={m.id}
                      onClick={() => loadBulkEditForMember(m.id)}
                      className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition"
                      style={{
                        borderColor: active ? m.color : "#cbd5e1",
                        backgroundColor: active ? m.color : "#ffffff",
                        color: active ? "#ffffff" : "#334155",
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: active ? "#ffffff" : m.color,
                        }}
                      />
                      <span>{m.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const defaultDate = `${currentYearMonth}-01`;
                    setBulkEditRows((prev) => [
                      ...prev,
                      {
                        id: `shift-${Date.now()}-${Math.random()
                          .toString(36)
                          .slice(2, 6)}`,
                        memberId: bulkEditMemberId,
                        date: defaultDate,
                        rawSymbol: "手動",
                        label: "日勤",
                        startTime: "08:30",
                        endTime: "17:30",
                        isOff: false,
                        sourceWorkplace: "手動入力",
                        updatedAt: new Date().toISOString(),
                      },
                    ]);
                  }}
                  className="flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>行を追加</span>
                </button>
                {bulkEditRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBulkEditRows([])}
                    className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    この月を全クリア
                  </button>
                )}
              </div>
            </div>

            {/* テーブル本体 */}
            <div className="flex-1 overflow-y-auto p-5">
              {bulkEditRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 py-12 text-center text-xs text-slate-500">
                  このアカウントの {currentYearMonth} のシフトは登録されていません。
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2">日付</th>
                        <th className="px-2 py-2">シフト名</th>
                        <th className="px-2 py-2">区分</th>
                        <th className="px-2 py-2">開始</th>
                        <th className="px-2 py-2">終了</th>
                        <th className="px-2 py-2">出典</th>
                        <th className="px-2 py-2 text-right">削除</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {bulkEditRows.map((row, idx) => (
                        <tr key={row.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2">
                            <input
                              type="date"
                              value={row.date}
                              onChange={(e) => {
                                const next = [...bulkEditRows];
                                next[idx] = { ...next[idx], date: e.target.value };
                                setBulkEditRows(next);
                              }}
                              className="rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={row.label}
                              onChange={(e) => {
                                const next = [...bulkEditRows];
                                next[idx] = { ...next[idx], label: e.target.value };
                                setBulkEditRows(next);
                              }}
                              className="w-28 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={row.isOff ? "off" : "work"}
                              onChange={(e) => {
                                const isOff = e.target.value === "off";
                                const next = [...bulkEditRows];
                                next[idx] = {
                                  ...next[idx],
                                  isOff,
                                  startTime: isOff ? "" : next[idx].startTime || "08:30",
                                  endTime: isOff ? "" : next[idx].endTime || "17:30",
                                };
                                setBulkEditRows(next);
                              }}
                              className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                            >
                              <option value="work">出勤</option>
                              <option value="off">休日</option>
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            {!row.isOff && (
                              <input
                                type="time"
                                value={row.startTime}
                                onChange={(e) => {
                                  const next = [...bulkEditRows];
                                  next[idx] = {
                                    ...next[idx],
                                    startTime: e.target.value,
                                  };
                                  setBulkEditRows(next);
                                }}
                                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                              />
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {!row.isOff && (
                              <input
                                type="time"
                                value={row.endTime}
                                onChange={(e) => {
                                  const next = [...bulkEditRows];
                                  next[idx] = {
                                    ...next[idx],
                                    endTime: e.target.value,
                                  };
                                  setBulkEditRows(next);
                                }}
                                className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                              />
                            )}
                          </td>
                          <td className="px-2 py-2 text-[11px] text-slate-500">
                            {row.sourceWorkplace || "手動"}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setBulkEditRows((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="rounded p-1 text-rose-600 hover:bg-rose-50"
                              title="この行を削除"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* フッター */}
            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5">
              <span className="text-xs text-slate-500">
                現在の件数: <strong>{bulkEditRows.length}件</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkEditModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={savingBulkEdit}
                  onClick={handleSaveBulkEdit}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>変更を一括保存する</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
