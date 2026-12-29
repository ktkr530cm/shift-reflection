"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  getFirebaseAuth,
  handleGoogleRedirectResult,
  isEmailAllowed,
  isFirebaseConfigured,
  signInWithGoogle,
  signOutFirebase,
} from "@/lib/firebase";
import {
  batchUpsertShifts,
  bulkReplaceMemberMonthShifts,
  deleteFamilyMemberAndShifts,
  deleteShiftDoc,
  saveFamilyMemberDoc,
  saveGeminiApiKeyToFirestore,
  saveShiftMastersBatch,
  seedDefaultMastersIfEmpty,
  seedDefaultMembersIfEmpty,
  subscribeFamilyMembers,
  subscribeGeminiApiKey,
  subscribeShiftMasters,
  subscribeShifts,
} from "@/lib/firestoreDb";
import { DEFAULT_MEMBERS, DEFAULT_SYMBOLS } from "@/lib/defaultData";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  KeyRound,
  LayoutGrid,
  List,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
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
import {
  applyBlankDayRule,
  getJapaneseHolidayName,
  resolveMemberBlankFlags,
} from "@/lib/holidays";
import MatrixCropEditor from "@/components/MatrixCropEditor";

type TabType = "calendar" | "upload" | "symbols" | "family";

export default function HomePage() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accessDeniedEmail, setAccessDeniedEmail] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const [membersState, setMembersState] = useState<FamilyMember[]>(DEFAULT_MEMBERS);
  const [symbolMastersState, setSymbolMastersState] = useState<ShiftSymbolMaster[]>(DEFAULT_SYMBOLS);
  const [shiftsState, setShiftsState] = useState<ShiftEntry[]>([]);
  const [rawShiftDocs, setRawShiftDocs] = useState<Array<Record<string, unknown> & { id: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>("calendar");

  // カレンダー年月 (YYYY-MM)
  const [currentYearMonth, setCurrentYearMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  // メンバーフィルター（null = 全員表示）
  const [selectedMemberFilter, setSelectedMemberFilter] = useState<string | null>(null);
  // カレンダー表示モード（grid = 7列カレンダー / list = スマホ向け縦リスト）
  const [calendarViewMode, setCalendarViewMode] = useState<"grid" | "list">("grid");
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
  const [matrixCropEnabled, setMatrixCropEnabled] = useState<boolean>(false);
  const [stitchedDailyImage, setStitchedDailyImage] = useState<string | null>(
    null
  );
  const [weeklyImage, setWeeklyImage] = useState<string | null>(null);
  const [weeklyMimeType, setWeeklyMimeType] = useState<string>("image/png");
  const [weeklyMatrixCropEnabled, setWeeklyMatrixCropEnabled] =
    useState<boolean>(false);
  const [stitchedWeeklyImage, setStitchedWeeklyImage] = useState<string | null>(
    null
  );
  const [targetPersonHint, setTargetPersonHint] = useState<string>("");
  const [analyzingKind, setAnalyzingKind] = useState<"daily" | "weekly" | null>(
    null
  );
  const [ocrSpeedMode, setOcrSpeedMode] = useState<"fast" | "accurate">("fast");
  const ocrCacheRef = useRef<
    Map<string, { result: ExtractedScheduleResult; model?: string }>
  >(new Map());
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
  const [manualNote, setManualNote] = useState<string>("");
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
  const [showAddMemberForm, setShowAddMemberForm] = useState(false);

  // アカウント別シフト一括編集モーダル
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [bulkEditMemberId, setBulkEditMemberId] = useState<string>("");
  const [bulkEditRows, setBulkEditRows] = useState<ShiftEntry[]>([]);
  const [savingBulkEdit, setSavingBulkEdit] = useState(false);

  // 引っ張って更新（Pull to Refresh）用ステート
  const pullStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // 統合年月ピッカーモーダル用ステート
  const [showYearMonthPicker, setShowYearMonthPicker] = useState(false);
  const selectedYearRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (showYearMonthPicker && selectedYearRef.current) {
      selectedYearRef.current.scrollIntoView({ block: "center" });
    }
  }, [showYearMonthPicker]);

  useEffect(() => {
    const savedKey = localStorage.getItem("SHIFT_APP_GEMINI_KEY") || "";
    setGeminiApiKey(savedKey);
  }, []);

  // Firebase Authentication 状態の監視とホワイトリストガード
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthLoading(false);
      setLoading(false);
      return;
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthLoading(false);
      setLoading(false);
      return;
    }

    handleGoogleRedirectResult();

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!isEmailAllowed(user.email)) {
          const rejected = user.email || "不明なアカウント";
          await signOutFirebase();
          setFirebaseUser(null);
          setAccessDeniedEmail(rejected);
          setAuthLoading(false);
          setLoading(false);
          return;
        }
        setAccessDeniedEmail(null);
        setAuthError(null);
        setFirebaseUser(user);
        setAuthLoading(false);
      } else {
        setFirebaseUser(null);
        setAuthLoading(false);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // 認証済みユーザーの Cloud Firestore リアルタイム購読 (onSnapshot)
  useEffect(() => {
    if (!firebaseUser) return;

    setLoading(true);
    let initialLoaded = { shifts: false, masters: false, members: false };
    const markLoaded = (key: keyof typeof initialLoaded) => {
      initialLoaded[key] = true;
      if (initialLoaded.shifts && initialLoaded.masters && initialLoaded.members) {
        setLoading(false);
      }
    };

    // 初回起動時にマスタ・家族メンバーが空なら初期データを自動登録
    seedDefaultMastersIfEmpty().catch((err) =>
      console.error("Failed to seed shift_masters:", err)
    );
    seedDefaultMembersIfEmpty(firebaseUser.email, firebaseUser.displayName).catch(
      (err) => console.error("Failed to seed family_members:", err)
    );

    const unsubShifts = subscribeShifts(
      (shifts, rawDocs) => {
        setShiftsState(shifts);
        setRawShiftDocs(rawDocs);
        markLoaded("shifts");
      },
      (err) => {
        console.error("shifts onSnapshot error:", err);
        markLoaded("shifts");
      }
    );

    const unsubMasters = subscribeShiftMasters(
      (masters) => {
        if (masters.length > 0) {
          setSymbolMastersState(masters);
        }
        markLoaded("masters");
      },
      (err) => {
        console.error("shift_masters onSnapshot error:", err);
        markLoaded("masters");
      }
    );

    const unsubMembers = subscribeFamilyMembers(
      (members) => {
        if (members.length > 0) {
          setMembersState(members);
          setTargetFamilyMemberId((prev) =>
            members.some((m) => m.id === prev) ? prev : members[0].id
          );
          setManualMemberId((prev) =>
            members.some((m) => m.id === prev) ? prev : members[0].id
          );
          if (members[0].defaultTargetName) {
            setTargetPersonHint((prev) => prev || members[0].defaultTargetName || "");
          }
        }
        markLoaded("members");
      },
      (err) => {
        console.error("family_members onSnapshot error:", err);
        markLoaded("members");
      }
    );

    const unsubGeminiKey = subscribeGeminiApiKey((remoteKey) => {
      if (remoteKey) {
        setGeminiApiKey((prev) => prev || remoteKey);
        localStorage.setItem("SHIFT_APP_GEMINI_KEY", remoteKey);
      }
    });

    return () => {
      unsubShifts();
      unsubMasters();
      unsubMembers();
      unsubGeminiKey();
    };
  }, [firebaseUser]);

  // Firestore の各コレクションを AppDatabase 形式に統合
  const db: AppDatabase | null = useMemo(() => {
    if (!firebaseUser) return null;
    const rawMap = new Map(rawShiftDocs.map((d) => [d.id, d]));
    const resolvedShifts: ShiftEntry[] = shiftsState.map((s) => {
      if (s.memberId && membersState.some((m) => m.id === s.memberId)) {
        return s;
      }
      const raw = rawMap.get(s.id);
      const memberName = raw?.member_name ? String(raw.member_name) : "";
      const matched = membersState.find((m) => m.name === memberName);
      return {
        ...s,
        memberId: matched?.id || s.memberId || membersState[0]?.id || "",
      };
    });

    return {
      familyName: "阿部家",
      inviteCode: "ABE-FAMILY-2026",
      members: membersState,
      symbolMasters: symbolMastersState,
      shifts: resolvedShifts,
    };
  }, [firebaseUser, membersState, symbolMastersState, shiftsState, rawShiftDocs]);

  const handleGoogleLogin = async () => {
    setAuthBusy(true);
    setAuthError(null);
    setAccessDeniedEmail(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg =
        (err as { message?: string })?.message ||
        "Googleログインに失敗しました。";
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleLogout = async () => {
    setAuthBusy(true);
    try {
      await signOutFirebase();
      setShowAuthModal(false);
      showToast("ログアウトしました");
    } catch (err) {
      console.error(err);
    } finally {
      setAuthBusy(false);
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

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
      extractedResult.workplaceTitle,
      undefined,
      extractedResult.nextMonthEndDay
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
    // 末尾の空きセルを7の倍数になるまで補完し、グリッドの最終行の罫線を揃える
    while (cells.length % 7 !== 0) {
      cells.push({ dateStr: null, dayNumber: null });
    }
    return cells;
  }, [currentYearMonth]);

  const yearMonthOptions = useMemo(() => {
    const baseYear = new Date().getFullYear();
    const list: { value: string; label: string }[] = [];
    for (let y = baseYear - 1; y <= baseYear + 1; y++) {
      for (let m = 1; m <= 12; m++) {
        const val = `${y}-${String(m).padStart(2, "0")}`;
        list.push({ value: val, label: `${y}年${m}月` });
      }
    }
    if (!list.some((o) => o.value === currentYearMonth)) {
      const [cy, cm] = currentYearMonth.split("-").map(Number);
      list.push({ value: currentYearMonth, label: `${cy}年${cm}月` });
      list.sort((a, b) => a.value.localeCompare(b.value));
    }
    return list;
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

  // 画像の前処理：細かいシフト表の文字・列境界を保ちつつ長辺2048px以下に縮小し、JPEG(品質0.9)のBase64へ変換
  const preprocessImageForApi = (
    file: File,
    maxSide = 2048,
    quality = 0.9
  ): Promise<{ dataUrl: string; mimeType: string }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
      reader.onload = () => {
        const rawDataUrl = reader.result as string;
        const img = new Image();
        img.onerror = () => reject(new Error("画像のデコードに失敗しました"));
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            resolve({
              dataUrl: canvas.toDataURL("image/jpeg", quality),
              mimeType: "image/jpeg",
            });
          } else {
            resolve({
              dataUrl: rawDataUrl,
              mimeType: file.type || "image/jpeg",
            });
          }
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  };

  // 画像ファイルの選択（勤務表 / 担当表）＋解析高速化のための自動リサイズ圧縮
  const handleFileUpload = async (
    kind: "daily" | "weekly",
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl, mimeType } = await preprocessImageForApi(file, 2048, 0.9);
      if (kind === "daily") {
        setDailyImage(dataUrl);
        setDailyMimeType(mimeType);
      } else {
        setWeeklyImage(dataUrl);
        setWeeklyMimeType(mimeType);
      }
      setExtractedResult(null);
      setAnalyzeError(null);
    } catch (err) {
      console.error(err);
      setAnalyzeError("画像の前処理に失敗しました。別の画像でお試しください。");
    }
  };

  // 抽出データの自動バリデーション（1. 日数・欠落日チェック / 2. シフト記号マスタ照合）
  const shiftValidation = useMemo(() => {
    const missingDates: string[] = [];
    const unknownIndexSet = new Set<number>();
    let targetMonth = "";
    let expectedDays = 0;
    let extraDays = 0;
    let nextMonthDays = 0;

    if (!extractedResult || editableShifts.length === 0) {
      return {
        missingDates,
        unknownIndexSet,
        targetMonth,
        expectedDays,
        extraDays,
        nextMonthDays,
        isWeekly: false,
      };
    }

    const isWeekly = Boolean(
      extractedResult.workplaceTitle?.includes("担当表")
    );
    const ym =
      extractedResult.yearMonth && /^\d{4}-\d{2}$/.test(extractedResult.yearMonth)
        ? extractedResult.yearMonth
        : editableShifts[0]?.date?.slice(0, 7) || "";
    targetMonth = ym;

    if (!isWeekly && /^\d{4}-\d{2}$/.test(ym)) {
      const [y, m] = ym.split("-").map(Number);
      expectedDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const presentDates = new Set(editableShifts.map((s) => s.date));
      for (let d = 1; d <= expectedDays; d++) {
        const ds = `${ym}-${String(d).padStart(2, "0")}`;
        if (!presentDates.has(ds)) {
          missingDates.push(ds);
        }
      }
      extraDays = editableShifts.filter((s) => !s.date.startsWith(ym)).length;
      nextMonthDays = editableShifts.filter(
        (s) => s.date.slice(0, 7) > ym
      ).length;
    }

    const masters = db?.symbolMasters || [];
    const isKnownBuiltIn = (txt: string) =>
      !txt ||
      txt.startsWith("未記載(") ||
      txt.startsWith("週:") ||
      txt === "当直明け(自動)" ||
      txt === "休み" ||
      txt === "休日" ||
      txt === "休み希望" ||
      txt === "明け" ||
      /^\d{1,2}(:\d{2})?\s*[-〜~]\s*\d{1,2}(:\d{2})?$/.test(txt);

    editableShifts.forEach((s, idx) => {
      const raw = (s.rawText || "").trim();
      const label = (s.normalizedLabel || "").trim();
      if (isKnownBuiltIn(raw) || isKnownBuiltIn(label)) return;
      const rawBase = raw.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim();
      const labelBase = label.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim();
      const matched = masters.some(
        (m) =>
          m.symbol === raw ||
          m.label === raw ||
          m.symbol === label ||
          m.label === label ||
          m.symbol === rawBase ||
          m.label === rawBase ||
          m.symbol === labelBase ||
          m.label === labelBase
      );
      if (!matched) {
        unknownIndexSet.add(idx);
      }
    });

    return {
      missingDates,
      unknownIndexSet,
      targetMonth,
      expectedDays,
      extraDays,
      nextMonthDays,
      isWeekly,
    };
  }, [editableShifts, extractedResult, db]);

  // 高速モード時の追加軽量リサイズ（アップロード転送量とAI入力トークンを削減）
  const downscaleDataUrlForFastMode = (
    dataUrl: string,
    maxSide = 1440,
    quality = 0.82
  ): Promise<string> =>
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
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  // 画像キャッシュ用の高速フィンガープリント生成（同一画像の再解析を0秒化＆無料枠節約）
  const buildOcrCacheKey = (
    img: string,
    kind: string,
    useCropped: boolean
  ) => {
    const len = img.length;
    const head = img.slice(0, 96);
    const mid = img.slice(Math.floor(len / 2), Math.floor(len / 2) + 96);
    const tail = img.slice(Math.max(0, len - 96));
    return `${kind}|${useCropped}|${ocrSpeedMode}|${currentYearMonth}|${targetPersonHint.trim()}|${len}|${head}|${mid}|${tail}`;
  };

  // Gemini APIによる画像解析（勤務表 / 担当表）
  const handleAnalyzeWithGemini = async (kind: "daily" | "weekly") => {
    const useCropped =
      kind === "daily"
        ? matrixCropEnabled && Boolean(stitchedDailyImage)
        : weeklyMatrixCropEnabled && Boolean(stitchedWeeklyImage);
    const rawImageBase64 =
      kind === "daily"
        ? useCropped
          ? stitchedDailyImage
          : dailyImage
        : useCropped
          ? stitchedWeeklyImage
          : weeklyImage;
    const mimeType = useCropped
      ? "image/jpeg"
      : kind === "daily"
        ? dailyMimeType
        : weeklyMimeType;
    if (!rawImageBase64) return;

    const startedAt = performance.now();
    setAnalyzingKind(kind);
    setAnalyzeError(null);
    let currentStep = "初期化";
    try {
      const cacheKey = buildOcrCacheKey(rawImageBase64, kind, useCropped);
      const cached = ocrCacheRef.current.get(cacheKey);
      let result: ExtractedScheduleResult;
      let usedModel = "";
      let fromCache = false;

      if (cached) {
        result = cached.result;
        usedModel = cached.model || "cache";
        fromCache = true;
      } else {
        currentStep = "画像圧縮";
        let imageBase64 =
          ocrSpeedMode === "fast" && !useCropped
            ? await downscaleDataUrlForFastMode(rawImageBase64, 1440, 0.82)
            : rawImageBase64;
        // Vercel Serverless Functions のリクエスト上限(4.5MB)を超えないよう自動圧縮
        if (imageBase64.length > 3_500_000) {
          imageBase64 = await downscaleDataUrlForFastMode(
            imageBase64,
            1440,
            0.78
          );
        }
        currentStep = "API送信";
        const apiUrl = new URL(
          "/api/analyze-shift",
          window.location.origin
        ).toString();
        const res = await fetch(apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64,
            mimeType: ocrSpeedMode === "fast" ? "image/jpeg" : mimeType,
            yearMonth: currentYearMonth,
            customApiKey: geminiApiKey,
            targetPersonHint,
            scheduleKind: kind,
            isMatrixCropped: useCropped,
            speedMode: ocrSpeedMode,
            symbolMasters: db?.symbolMasters || DEFAULT_SYMBOLS,
          }),
        });
        currentStep = `応答読込(HTTP ${res.status})`;
        const rawText = await res.text();
        let data: any = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          if (res.status === 413) {
            setAnalyzeError(
              "画像サイズが大きすぎます（413）。切り出しモードを使うか、もう少し小さい画像でお試しください。"
            );
          } else {
            setAnalyzeError(
              `サーバーから不正な応答が返りました（HTTP ${res.status}）: ${rawText.slice(0, 120)}`
            );
          }
          return;
        }
        if (!res.ok || data.error) {
          setAnalyzeError(data.error || `解析に失敗しました（HTTP ${res.status}）`);
          return;
        }
        currentStep = "結果反映";
        result = data.result;
        usedModel = data.meta?.model || "";
        if (result?.detectedPeople?.length > 0) {
          ocrCacheRef.current.set(cacheKey, { result, model: usedModel });
        }
      }

      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      const timingNote = fromCache
        ? "キャッシュ即時"
        : `${elapsedSec}秒${usedModel ? ` / ${usedModel}` : ""}`;
      // 出典名を明確にして勤務表と担当表が同日共存できるようにする
      const normalizedTitle =
        result.workplaceTitle ||
        (kind === "weekly" ? "週ごとの担当表" : "勤務予定表");

      if (result.detectedPeople && result.detectedPeople.length > 0) {
        const hintMatch = targetPersonHint
          ? result.detectedPeople.find((p) =>
            p.name
              .replace(/\s+/g, "")
              .includes(targetPersonHint.replace(/\s+/g, ""))
          )
          : null;
        const selectedPerson = hintMatch || result.detectedPeople[0];

        // 1A（勤務表）の解析結果が既にプレビューにある状態で 1B（担当表）を解析した場合は、
        // 該当する担当を「出勤日の右側（note）」へそのまま統合（休日は除外）
        if (
          kind === "weekly" &&
          extractedResult &&
          !extractedResult.workplaceTitle?.includes("担当表") &&
          editableShifts.length > 0
        ) {
          const dutyByDate = new Map<string, string>();
          for (const s of selectedPerson.shifts) {
            const duty = (s.normalizedLabel || s.rawText || "")
              .replace(/^週:/, "")
              .trim();
            if (!duty || s.isOff || duty === "休み" || duty === "休日") continue;
            const prev = dutyByDate.get(s.date);
            dutyByDate.set(
              s.date,
              prev && !prev.includes(duty) ? `${prev}・${duty}` : duty
            );
          }

          let mergedCount = 0;
          const mergedRows = editableShifts.map((row) => {
            if (row.isOff) return row; // 休日には反映しない
            const duty = dutyByDate.get(row.date);
            if (!duty) return row;
            mergedCount += 1;
            const nextNote = row.note
              ? row.note.includes(duty)
                ? row.note
                : `${row.note}・${duty}`
              : duty;
            return { ...row, note: nextNote };
          });

          if (mergedCount > 0) {
            setEditableShifts(mergedRows);
            showToast(
              `担当表の業務（${mergedCount}件）を出勤日の右側備考に統合しました（休日は除外）！`
            );
            return;
          }
        }

        setExtractedResult({
          ...result,
          workplaceTitle: normalizedTitle,
        });
        setSelectedExtractedPersonName(selectedPerson.name);
        showToast(
          `Gemini AIが${kind === "weekly" ? "担当表" : "勤務表"
          }から ${result.detectedPeople.length} 名を検出しました（${timingNote}）`
        );
      } else {
        setAnalyzeError("画像からスタッフ名やシフトを読み取れませんでした。");
      }
    } catch (err: any) {
      setAnalyzeError(
        `[${currentStep}] ${err?.message || "通信エラーが発生しました"}`
      );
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
      const targetMember = db.members.find((m) => m.id === targetFamilyMemberId);
      const memberName = targetMember?.name || "メンバー";
      const isWeeklyDuty = Boolean(
        extractedResult?.workplaceTitle?.includes("担当表")
      );

      let payload;
      if (isWeeklyDuty) {
        // 1B（担当表）を単独反映する場合: 既存の出勤日シフトの note（枠内右側）へ統合し、休日はスキップ
        const existingByDate = new Map(
          db.shifts
            .filter((s) => s.memberId === targetFamilyMemberId)
            .map((s) => [s.date, s])
        );
        payload = editableShifts.flatMap((s) => {
          const duty = (s.note || s.normalizedLabel || s.rawText || "")
            .replace(/^週:/, "")
            .trim();
          if (!duty || s.isOff || duty === "休み" || duty === "休日") return [];
          const existing = existingByDate.get(s.date);
          if (existing?.isOff) return []; // 休日には反映しない
          if (existing) {
            const mergedNote = existing.note
              ? existing.note.includes(duty)
                ? existing.note
                : `${existing.note}・${duty}`
              : duty;
            return [
              {
                memberId: targetFamilyMemberId,
                memberName,
                date: s.date,
                rawSymbol: existing.rawSymbol,
                label: existing.label,
                startTime: existing.startTime,
                endTime: existing.endTime,
                isOff: false,
                note: mergedNote,
                sourceWorkplace: existing.sourceWorkplace || "勤務予定表",
              },
            ];
          }
          return [
            {
              memberId: targetFamilyMemberId,
              memberName,
              date: s.date,
              rawSymbol: "日勤",
              label: "日勤",
              startTime: "",
              endTime: "",
              isOff: false,
              note: duty,
              sourceWorkplace: extractedResult?.workplaceTitle || "週ごとの担当表",
            },
          ];
        });
      } else {
        payload = editableShifts.map((s) => ({
          memberId: targetFamilyMemberId,
          memberName,
          date: s.date,
          rawSymbol: s.rawText,
          label: s.normalizedLabel,
          startTime: s.isOff ? "" : s.startTime,
          endTime: s.isOff ? "" : s.endTime,
          isOff: s.isOff,
          ...(s.note ? { note: s.note } : {}),
          sourceWorkplace: extractedResult?.workplaceTitle || "画像取り込み",
        }));
      }

      if (payload.length === 0) {
        showToast("出勤日に該当する担当データがありませんでした（休日は除外）");
        return;
      }

      await batchUpsertShifts(payload);

      // 抽出した勤務表の年月（例: "2026-12"）にカレンダー表示を自動移動
      if (
        extractedResult?.yearMonth &&
        /^\d{4}-\d{2}$/.test(extractedResult.yearMonth)
      ) {
        setCurrentYearMonth(extractedResult.yearMonth);
      } else if (payload[0]?.date && /^\d{4}-\d{2}/.test(payload[0].date)) {
        setCurrentYearMonth(payload[0].date.slice(0, 7));
      }
      const baseYm =
        extractedResult?.yearMonth &&
          /^\d{4}-\d{2}$/.test(extractedResult.yearMonth)
          ? extractedResult.yearMonth
          : payload[0]?.date?.slice(0, 7) || "";
      const nextMonths = Array.from(
        new Set(
          payload
            .map((p) => p.date.slice(0, 7))
            .filter((ym) => baseYm && ym > baseYm)
        )
      );
      const nextMonthNote =
        nextMonths.length > 0
          ? `（翌月 ${nextMonths.join("・")} 分もカレンダーに反映）`
          : "";
      showToast(
        `${memberName} のシフト（${payload.length}件）を家族共通カレンダーに反映しました！${nextMonthNote}`
      );
      setActiveTab("calendar");
    } catch (e) {
      console.error(e);
      showToast("シフトの保存に失敗しました");
    } finally {
      setSavingShifts(false);
    }
  };

  // 日付・アカウント枠クリックで編集モーダルを開く（対象シフトの内容をフォームへ反映）
  const openShiftEditModal = (dateStr: string, shift?: ShiftEntry) => {
    if (shift) {
      setManualMemberId(shift.memberId);
      setManualLabel(shift.label);
      setManualNote(shift.note || "");
      setManualIsOff(shift.isOff);
    } else {
      setManualNote("");
    }
    setSelectedDateModal(dateStr);
  };

  // 日付モーダルからの単発シフト追加
  const handleAddManualShift = async () => {
    if (!selectedDateModal || !manualMemberId || !db) return;
    const targetMember = db.members.find((m) => m.id === manualMemberId);
    try {
      await batchUpsertShifts([
        {
          memberId: manualMemberId,
          memberName: targetMember?.name || "メンバー",
          date: selectedDateModal,
          rawSymbol: manualLabel,
          label: manualLabel,
          startTime: "",
          endTime: "",
          isOff: manualIsOff,
          ...(manualNote.trim() ? { note: manualNote.trim() } : {}),
          sourceWorkplace: "手動入力",
        },
      ]);
      showToast(`${selectedDateModal} のシフトを保存しました`);
    } catch (e) {
      console.error(e);
      showToast("シフトの保存に失敗しました");
    }
  };

  const handleDeleteShift = async (shiftId: string) => {
    try {
      await deleteShiftDoc(shiftId);
      showToast("シフトを削除しました");
    } catch (e) {
      console.error(e);
      showToast("シフトの削除に失敗しました");
    }
  };

  // シフト記号マスタの更新・保存
  const handleSaveSymbolMasters = async (newMasters: ShiftSymbolMaster[]) => {
    try {
      const existingIds = (db?.symbolMasters || []).map((m) => m.id);
      await saveShiftMastersBatch(newMasters, existingIds);
      showToast("シフト記号マスタを保存しました");
    } catch (e) {
      console.error(e);
      showToast("シフト記号マスタの保存に失敗しました");
    }
  };

  // 家族メンバー追加
  const handleAddFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim()) return;
    try {
      await saveFamilyMemberDoc({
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
      });
      setNewMemberName("");
      setNewMemberEmail("");
      setNewMemberRole("");
      setNewMemberTargetName("");
      setShowAddMemberForm(false);
      showToast("家族メンバーを追加しました！");
    } catch (err) {
      console.error(err);
      showToast("家族メンバーの追加に失敗しました");
    }
  };

  // 家族メンバー編集保存
  const handleUpdateFamilyMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !editingMember.name.trim()) return;
    try {
      await saveFamilyMemberDoc(editingMember);
      setEditingMember(null);
      showToast("アカウント情報を更新しました！");
    } catch (err) {
      console.error(err);
      showToast("アカウント情報の更新に失敗しました");
    }
  };

  // 家族メンバー削除
  const handleDeleteFamilyMember = async (member: FamilyMember) => {
    if (!db || db.members.length <= 1) {
      showToast("最後の1人のアカウントは削除できません");
      return;
    }
    try {
      const memberShiftIds = db.shifts
        .filter((s) => s.memberId === member.id)
        .map((s) => s.id);
      await deleteFamilyMemberAndShifts(member.id, memberShiftIds);
      if (targetFamilyMemberId === member.id) {
        const nextMember = db.members.find((m) => m.id !== member.id);
        if (nextMember) setTargetFamilyMemberId(nextMember.id);
      }
      showToast(`${member.name} を削除しました`);
    } catch (err) {
      console.error(err);
      showToast("削除に失敗しました");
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
    if (!bulkEditMemberId || !db) return;
    setSavingBulkEdit(true);
    try {
      const targetMember = db.members.find((m) => m.id === bulkEditMemberId);
      const memberName = targetMember?.name || "アカウント";
      const prefix = `${currentYearMonth}-`;
      const existingMemberMonthShiftIds = db.shifts
        .filter((s) => s.memberId === bulkEditMemberId && s.date.startsWith(prefix))
        .map((s) => s.id);

      await bulkReplaceMemberMonthShifts(
        bulkEditMemberId,
        memberName,
        currentYearMonth,
        existingMemberMonthShiftIds,
        bulkEditRows
      );

      setShowBulkEditModal(false);
      showToast(
        `${memberName} の ${currentYearMonth} シフト（${bulkEditRows.length}件）を一括更新しました！`
      );
    } catch (e) {
      console.error(e);
      showToast("一括更新に失敗しました");
    } finally {
      setSavingBulkEdit(false);
    }
  };

  const isFixedMobileCalendar =
    activeTab === "calendar" && calendarViewMode === "grid";

  const handlePullRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setTimeout(() => {
      showToast("リアルタイム同期中です（最新データ）");
      setIsRefreshing(false);
      setPullDistance(0);
    }, 300);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    // モーダル表示中やリストを下にスクロール済みの場合は反応させない
    if (
      selectedDateModal ||
      showAuthModal ||
      showApiKeyModal ||
      showBulkEditModal ||
      editingMember
    ) {
      pullStartYRef.current = null;
      return;
    }
    if (window.scrollY <= 2) {
      pullStartYRef.current = e.touches[0].clientY;
    } else {
      pullStartYRef.current = null;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (pullStartYRef.current === null || isRefreshing) return;
    const deltaY = e.touches[0].clientY - pullStartYRef.current;
    if (deltaY > 0 && window.scrollY <= 2) {
      setPullDistance(Math.min(84, deltaY * 0.45));
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    if (pullDistance >= 50) {
      handlePullRefresh();
    } else {
      setPullDistance(0);
    }
  };

  useEffect(() => {
    const updateBodyLock = () => {
      if (isFixedMobileCalendar && window.innerWidth < 768) {
        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
        document.body.style.overscrollBehavior = "none";
      } else {
        document.documentElement.style.overflow = "";
        document.body.style.overflow = "";
        document.body.style.overscrollBehavior = "";
      }
    };
    updateBodyLock();
    window.addEventListener("resize", updateBodyLock);
    return () => {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      document.body.style.overscrollBehavior = "";
      window.removeEventListener("resize", updateBodyLock);
    };
  }, [isFixedMobileCalendar]);

  if (!isFirebaseConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2.5 text-amber-700">
            <AlertTriangle className="h-6 w-6 shrink-0" />
            <h1 className="text-base font-bold">Firebase 設定が必要です</h1>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            環境変数（<code className="rounded bg-slate-100 px-1 py-0.5">NEXT_PUBLIC_FIREBASE_*</code> または{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5">VITE_FIREBASE_*</code>）が設定されていません。
            <code className="rounded bg-slate-100 px-1 py-0.5">.env.local</code> または Vercel の Environment Variables を設定してください。
          </p>
        </div>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-blue-50 to-slate-50 p-4">
        <img
          src="/icon-192.png"
          alt="ファミシフト AI"
          className="h-20 w-20 rounded-2xl shadow-md"
        />
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900">
          ファミシフト AI
        </h1>
      </div>
    );
  }

  if (accessDeniedEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-lg">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">
            アクセスが許可されていません
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            ログインしたアカウント（<strong>{accessDeniedEmail}</strong>）は、
            この家族共有カレンダーの利用許可リストに含まれていないため自動的にサインアウトしました。
          </p>
          <p className="mt-2 text-[11px] text-slate-500">
            許可された夫婦どちらかのGoogleアカウントでログインしてください。
          </p>
          <button
            onClick={handleGoogleLogin}
            disabled={authBusy}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {authBusy ? "ログイン画面を開いています..." : "別のGoogleアカウントでログイン"}
          </button>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-blue-50 to-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-lg">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
            <CalendarDays className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            ファミシフト AI
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            夫婦でリアルタイムにシフトを共有・管理できる家族専用カレンダーです。
            許可されたGoogleアカウントでログインしてください。
          </p>
          {authError && (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-left text-xs text-rose-700">
              {authError}
            </div>
          )}
          <button
            onClick={handleGoogleLogin}
            disabled={authBusy}
            className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {authBusy ? "Googleでログイン中..." : "Googleアカウントでログイン"}
          </button>
        </div>
      </div>
    );
  }

  if (loading || !db) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-blue-50 to-slate-50 p-4">
        <img
          src="/icon-192.png"
          alt="ファミシフト AI"
          className="h-20 w-20 rounded-2xl shadow-md"
        />
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900">
          ファミシフト AI
        </h1>
      </div>
    );
  }

  const matchedMemberByEmail = db.members.find(
    (m) => m.email?.toLowerCase() === firebaseUser.email?.toLowerCase()
  );
  const currentLoggedUser = {
    name:
      matchedMemberByEmail?.name ||
      firebaseUser.displayName ||
      db.members[0]?.name ||
      "ユーザー",
    email: firebaseUser.email || db.members[0]?.email || "",
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={
        isFixedMobileCalendar
          ? "fixed inset-0 z-10 flex flex-col overflow-hidden overscroll-none bg-slate-50 pb-[64px] md:static md:inset-auto md:z-auto md:block md:h-auto md:min-h-screen md:overflow-visible md:pb-16"
          : "min-h-screen bg-slate-50 pb-24 md:pb-16"
      }
    >
      {/* 引っ張って更新インジケーター（右回り矢印が円を描いて回転） */}
      {(pullDistance > 8 || isRefreshing) && (
        <div
          className="pointer-events-none fixed left-0 right-0 top-3 z-50 flex justify-center transition-all"
          style={{
            transform: `translateY(${isRefreshing ? 6 : Math.min(28, pullDistance * 0.4)
              }px)`,
            opacity: isRefreshing ? 1 : Math.min(1, pullDistance / 35),
          }}
        >
          <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 shadow-lg">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-blue-600">
              <RotateCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                style={
                  isRefreshing
                    ? undefined
                    : { transform: `rotate(${pullDistance * 6}deg)` }
                }
              />
            </span>
            <span className="text-xs font-bold text-slate-700">
              {isRefreshing
                ? "更新中..."
                : pullDistance >= 50
                  ? "離して更新"
                  : "引っ張って更新"}
            </span>
          </div>
        </div>
      )}
      {/* トースト通知 */}
      {toastMessage && (
        <div className="fixed bottom-20 left-4 right-4 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-xs sm:text-sm font-medium text-white shadow-xl md:bottom-5 md:left-auto md:right-5">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* モバイル用上部ログインアカウント表示（右上） */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-end px-2.5 pt-1.5 md:hidden">
        <button
          type="button"
          onClick={() => setShowAuthModal(true)}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[9px] font-bold text-white">
            G
          </span>
          <span className="max-w-[110px] truncate">{currentLoggedUser.name}</span>
        </button>
      </div>

      {/* PC用上部ナビゲーションタブ（スマホでは下部固定ナビを表示） */}
      <div className="mx-auto hidden max-w-6xl items-center justify-between gap-2 border-b border-slate-200 px-4 pt-2 md:flex">
        <div className="flex gap-1 overflow-x-auto">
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

        <button
          onClick={() => openBulkEditModal()}
          className="flex items-center gap-2 border-b-2 border-transparent px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:text-blue-600"
        >
          <Pencil className="h-4 w-4" />
          <span>一括編集</span>
        </button>
        </div>

        {/* 右上：ログイン中アカウント */}
        <button
          type="button"
          onClick={() => setShowAuthModal(true)}
          className="mb-1 flex shrink-0 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50"
          title={currentLoggedUser.email}
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">
            G
          </span>
          <span className="max-w-[140px] truncate font-bold text-slate-900">
            {currentLoggedUser.name}
          </span>
        </button>
      </div>

      {/* メインコンテンツ */}
      <main
        className={
          isFixedMobileCalendar
            ? "mx-auto flex w-full max-w-6xl flex-1 min-h-0 flex-col px-2.5 pt-2 sm:px-4 sm:pt-5 md:block md:flex-none"
            : "mx-auto max-w-6xl px-2.5 pt-2.5 sm:px-4 sm:pt-5"
        }
      >
        {/* ======================== TAB 1: 家族共有カレンダー ======================== */}
        {activeTab === "calendar" && (
          <div
            className={
              isFixedMobileCalendar
                ? "flex flex-1 min-h-0 flex-col gap-2 sm:gap-4 md:block md:space-y-5"
                : "space-y-4 sm:space-y-5"
            }
          >
            {/* カレンダー上部バー（外枠なし）: 西暦・月コンボボックス + 表示切替 + 家族メンバーフィルター */}
            <div className="flex shrink-0 flex-col gap-2 px-0.5 sm:gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center justify-between gap-2">
                {/* 統合年月コンボボックス + 先月 / 当月 / 翌月ボタン */}
                <div className="flex items-center gap-1 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const [y, m] = currentYearMonth.split("-").map(Number);
                      const dt = new Date(Date.UTC(y, m - 2, 1));
                      setCurrentYearMonth(
                        `${dt.getUTCFullYear()}-${String(
                          dt.getUTCMonth() + 1
                        ).padStart(2, "0")}`
                      );
                    }}
                    title="先月へ"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 shadow-2xs hover:bg-slate-50 sm:h-9 sm:w-9"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowYearMonthPicker((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 shadow-2xs hover:bg-slate-50 sm:gap-1.5 sm:px-3.5 sm:text-base"
                    >
                      <span>
                        {currentYearMonth.split("-")[0]}年{" "}
                        {Number(currentYearMonth.split("-")[1])}月
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-slate-500 transition-transform ${showYearMonthPicker ? "rotate-180" : ""
                          }`}
                      />
                    </button>

                  {showYearMonthPicker && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setShowYearMonthPicker(false)}
                      />
                      <div className="absolute left-0 top-11 z-50 w-[calc(100vw-24px)] max-w-sm overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl sm:top-12 sm:w-84">
                        <div className="grid grid-cols-2 divide-x divide-slate-200">
                          {/* 左列：西暦リスト（前後100年・スクロール可能） */}
                          <div className="h-[480px] overflow-y-auto py-1.5 sm:h-[500px]">
                            {Array.from({ length: 201 }, (_, idx) => {
                              const y = new Date().getFullYear() - 100 + idx;
                              const yStr = String(y);
                              const active =
                                currentYearMonth.split("-")[0] === yStr;
                              return (
                                <button
                                  key={yStr}
                                  ref={active ? selectedYearRef : undefined}
                                  type="button"
                                  onClick={() => {
                                    const m = currentYearMonth.split("-")[1];
                                    setCurrentYearMonth(`${yStr}-${m}`);
                                  }}
                                  className={`flex w-full items-center justify-between px-4 py-2 text-left text-xl font-extrabold transition ${active
                                    ? "bg-blue-50 text-blue-700"
                                    : "text-slate-700 hover:bg-slate-50"
                                    }`}
                                >
                                  <span>{y}年</span>
                                  {active && (
                                    <Check className="h-5 w-5 text-blue-600" />
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {/* 右列：月リスト（1〜12月を常に全表示） */}
                          <div className="flex h-[480px] flex-col justify-between py-1.5 sm:h-[500px]">
                            {Array.from({ length: 12 }, (_, i) => {
                              const mStr = String(i + 1).padStart(2, "0");
                              const active =
                                currentYearMonth.split("-")[1] === mStr;
                              return (
                                <button
                                  key={mStr}
                                  type="button"
                                  onClick={() => {
                                    const y = currentYearMonth.split("-")[0];
                                    setCurrentYearMonth(`${y}-${mStr}`);
                                  }}
                                  className={`flex w-full items-center justify-between px-4 py-1 text-left text-xl font-extrabold transition ${active
                                    ? "bg-blue-50 text-blue-700"
                                    : "text-slate-700 hover:bg-slate-50"
                                    }`}
                                >
                                  <span>{i + 1}月</span>
                                  {active && (
                                    <Check className="h-5 w-5 text-blue-600" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              const now = new Date();
                              const y = String(now.getFullYear());
                              const m = String(now.getMonth() + 1).padStart(
                                2,
                                "0"
                              );
                              setCurrentYearMonth(`${y}-${m}`);
                              setShowYearMonthPicker(false);
                            }}
                            className="rounded-lg px-3 py-1.5 text-sm font-bold text-blue-600 hover:bg-blue-50"
                          >
                            今月へ
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowYearMonthPicker(false)}
                            className="rounded-lg bg-slate-900 px-4 py-1.5 text-sm font-bold text-white hover:bg-slate-800"
                          >
                            完了
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const [y, m] = currentYearMonth.split("-").map(Number);
                      const dt = new Date(Date.UTC(y, m, 1));
                      setCurrentYearMonth(
                        `${dt.getUTCFullYear()}-${String(
                          dt.getUTCMonth() + 1
                        ).padStart(2, "0")}`
                      );
                    }}
                    title="翌月へ"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 shadow-2xs hover:bg-slate-50 sm:h-9 sm:w-9"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setCurrentYearMonth(
                        `${now.getFullYear()}-${String(
                          now.getMonth() + 1
                        ).padStart(2, "0")}`
                      );
                    }}
                    className="inline-flex h-8 items-center rounded-xl border border-blue-200 bg-blue-50 px-2.5 text-xs font-bold text-blue-700 shadow-2xs hover:bg-blue-100 sm:h-9 sm:px-3"
                  >
                    当月
                  </button>
                </div>

                {/* カレンダー / リスト 表示切り替え */}
                <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
                  <button
                    onClick={() => setCalendarViewMode("grid")}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${calendarViewMode === "grid"
                      ? "bg-white text-blue-600 shadow-2xs"
                      : "text-slate-600"
                      }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>月間</span>
                  </button>
                  <button
                    onClick={() => setCalendarViewMode("list")}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${calendarViewMode === "list"
                      ? "bg-white text-blue-600 shadow-2xs"
                      : "text-slate-600"
                      }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    <span>リスト</span>
                  </button>
                </div>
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
            </div>

            {calendarViewMode === "grid" ? (
              /* カレンダーグリッド（スマホでは画面内に固定表示して上下スクロール不要に） */
              <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {/* 曜日ヘッダー */}
                <div className="grid shrink-0 grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] font-bold text-slate-600 sm:text-xs">
                  <div className="py-1.5 text-rose-600 sm:py-2.5">日</div>
                  <div className="py-1.5 sm:py-2.5">月</div>
                  <div className="py-1.5 sm:py-2.5">火</div>
                  <div className="py-1.5 sm:py-2.5">水</div>
                  <div className="py-1.5 sm:py-2.5">木</div>
                  <div className="py-1.5 sm:py-2.5">金</div>
                  <div className="py-1.5 text-blue-600 sm:py-2.5">土</div>
                </div>

                {/* 日付セル（auto-rows-fr でスマホ画面内にピッタリ収める） */}
                <div className="grid flex-1 min-h-0 grid-cols-7 auto-rows-fr divide-x divide-y divide-slate-200">
                  {calendarDays.map((cell, idx) => {
                    if (!cell.dateStr) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          className="min-h-0 bg-slate-50/50 sm:min-h-[115px]"
                        />
                      );
                    }

                    const dayOfWeek = idx % 7;
                    const holidayName = getJapaneseHolidayName(cell.dateStr);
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
                        className={`group relative min-h-0 overflow-hidden cursor-pointer p-0.5 transition hover:bg-blue-50/40 sm:min-h-[115px] sm:p-1.5 ${
                          holidayName ? "bg-rose-50/30" : ""
                        }`}
                      >
                        <div className="mb-0.5 flex items-center justify-between gap-0.5 sm:mb-1">
                          <div className="flex min-w-0 items-center gap-0.5 sm:gap-1">
                            <span
                              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold sm:h-6 sm:w-6 sm:text-xs ${dayOfWeek === 0 || holidayName
                                ? "text-rose-600"
                                : dayOfWeek === 6
                                  ? "text-blue-600"
                                  : "text-slate-700"
                                }`}
                            >
                              {cell.dayNumber}
                            </span>
                            {holidayName && (
                              <span
                                className="truncate text-[8px] font-semibold text-rose-600 sm:text-[10px]"
                                title={holidayName}
                              >
                                {holidayName}
                              </span>
                            )}
                          </div>
                          <span className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 group-hover:inline">
                            +編集
                          </span>
                        </div>

                        <div className="space-y-0.5 sm:space-y-1">
                          {dayShifts.map((shift) => {
                            const member = db.members.find(
                              (m) => m.id === shift.memberId
                            );
                            if (!member) return null;

                            const displayBadge = shift.isOff
                              ? "休"
                              : shift.label === "日勤"
                                ? ""
                                : shift.label;
                            const displayNote =
                              shift.note ||
                              (shift.isOff &&
                              shift.label &&
                              !/^(休|休み|休日|公|公休)$/.test(shift.label.trim())
                                ? shift.label
                                : "");

                            return (
                              <div
                                key={shift.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (cell.dateStr) {
                                    openShiftEditModal(cell.dateStr, shift);
                                  }
                                }}
                                className="flex flex-col rounded-r border-l-[3px] pl-1 pr-0.5 py-0.5 text-[9px] leading-tight transition hover:bg-slate-100/80 sm:pl-1.5 sm:pr-1 sm:py-0.5 sm:text-[11px]"
                                style={{
                                  borderLeftColor: member.color,
                                }}
                              >
                                <div className="flex min-h-[14px] min-w-0 items-center gap-1 sm:min-h-[18px]">
                                  <span
                                    className="hidden shrink-0 truncate font-bold sm:inline"
                                    style={{ color: member.color }}
                                  >
                                    {member.name.split("（")[0]}
                                  </span>
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full sm:hidden"
                                    style={{ backgroundColor: member.color }}
                                  />
                                  {displayBadge && (
                                    <span
                                      className={`truncate rounded px-1 text-center font-semibold ${shift.isOff
                                        ? "bg-red-600 text-white"
                                        : "bg-slate-200 text-black"
                                        }`}
                                    >
                                      {displayBadge}
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="mt-0.5 h-[11px] truncate text-[8px] leading-tight text-slate-600 sm:h-[13px] sm:text-[9px]"
                                  title={displayNote || undefined}
                                >
                                  {displayNote || "\u00A0"}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* スマホ向け縦リスト表示（アジェンダビュー） */
              <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                {calendarDays
                  .filter((c) => c.dateStr !== null)
                  .map((cell) => {
                    const dateStr = cell.dateStr!;
                    const [y, m, d] = dateStr.split("-").map(Number);
                    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
                    const dowNames = ["日", "月", "火", "水", "木", "金", "土"];
                    const holidayName = getJapaneseHolidayName(dateStr);
                    const dayShifts = db.shifts.filter(
                      (s) =>
                        s.date === dateStr &&
                        (!selectedMemberFilter ||
                          s.memberId === selectedMemberFilter)
                    );

                    return (
                      <div
                        key={dateStr}
                        onClick={() => setSelectedDateModal(dateStr)}
                        className={`flex cursor-pointer items-start gap-3 p-3 transition hover:bg-blue-50/40 ${
                          holidayName ? "bg-rose-50/30" : ""
                        }`}
                      >
                        <div className="flex w-12 shrink-0 flex-col items-center rounded-xl bg-slate-50 py-1.5">
                          <span
                            className={`text-sm font-bold ${dow === 0 || holidayName
                              ? "text-rose-600"
                              : dow === 6
                                ? "text-blue-600"
                                : "text-slate-800"
                              }`}
                          >
                            {d}日
                          </span>
                          <span
                            className={`text-[10px] font-bold ${dow === 0 || holidayName
                              ? "text-rose-500"
                              : dow === 6
                                ? "text-blue-500"
                                : "text-slate-500"
                              }`}
                          >
                            ({dowNames[dow]})
                          </span>
                          {holidayName && (
                            <span className="mt-0.5 max-w-full truncate px-0.5 text-[9px] font-semibold text-rose-600">
                              {holidayName}
                            </span>
                          )}
                        </div>

                        <div className="flex-1 space-y-1.5">
                          {dayShifts.length === 0 ? (
                            <div className="py-2 text-xs text-slate-400">
                              予定なし（タップして追加）
                            </div>
                          ) : (
                            dayShifts.map((shift) => {
                              const member = db.members.find(
                                (mb) => mb.id === shift.memberId
                              );
                              if (!member) return null;
                              const displayBadge = shift.isOff
                                ? "休"
                                : shift.label === "日勤"
                                  ? ""
                                  : shift.label;
                              const displayNote =
                                shift.note ||
                                (shift.isOff &&
                                shift.label &&
                                !/^(休|休み|休日|公|公休)$/.test(shift.label.trim())
                                  ? shift.label
                                  : "");
                              return (
                                <div
                                  key={shift.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (cell.dateStr) {
                                      openShiftEditModal(cell.dateStr, shift);
                                    }
                                  }}
                                  className="flex cursor-pointer flex-col gap-1 rounded-r-lg border-l-4 bg-slate-50/60 px-2.5 py-1.5 transition hover:bg-slate-100"
                                  style={{
                                    borderLeftColor: member.color,
                                  }}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                                        style={{ backgroundColor: member.color }}
                                      />
                                      <span
                                        className="truncate text-xs font-bold"
                                        style={{ color: member.color }}
                                      >
                                        {member.name}
                                      </span>
                                      {displayBadge && (
                                        <span
                                          className={`shrink-0 rounded px-2 py-0.5 text-xs font-bold ${shift.isOff
                                            ? "bg-red-600 text-white"
                                            : "bg-slate-200 text-black"
                                            }`}
                                        >
                                          {displayBadge}
                                        </span>
                                      )}
                                    </div>
                                    <div className="shrink-0 text-right text-[11px] font-medium text-slate-600">
                                      {shift.isOff ? "休日" : "出勤"}
                                    </div>
                                  </div>
                                  {displayNote && (
                                    <div className="pl-4 text-[10px] leading-tight text-slate-600">
                                      {displayNote}
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 2: 勤務表画像からシフト取り込み ======================== */}
        {activeTab === "upload" && (
          <div className="space-y-6">
            {/* 共通：抽出したい人物名ヒント */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-bold text-slate-700">
                  抽出したい人の名前（任意・空欄でも全員自動検出）
                </label>
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setOcrSpeedMode("fast")}
                    className={`rounded-md px-2.5 py-1 transition ${
                      ocrSpeedMode === "fast"
                        ? "bg-blue-600 text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    ⚡ 高速（数秒）
                  </button>
                  <button
                    type="button"
                    onClick={() => setOcrSpeedMode("accurate")}
                    className={`rounded-md px-2.5 py-1 transition ${
                      ocrSpeedMode === "accurate"
                        ? "bg-indigo-600 text-white shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    🎯 高精度
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={targetPersonHint}
                onChange={(e) => setTargetPersonHint(e.target.value)}
                placeholder="例: 阿部 / 阿部 千恵"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
              {db && db.members.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {db.members.map((m) => {
                    const target = m.defaultTargetName || m.name;
                    const isActive = targetPersonHint.trim() === target.trim();
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTargetPersonHint(target)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${isActive
                          ? "border-blue-500 bg-blue-50 text-blue-700"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        {m.name}（{target}）
                      </button>
                    );
                  })}
                  {targetPersonHint && (
                    <button
                      type="button"
                      onClick={() => setTargetPersonHint("")}
                      className="rounded-full border border-slate-200 px-2.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100"
                    >
                      全員抽出
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 行1: 1A（勤務表）＋ 右隣にマトリクス切り出し画面 */}
            <div className="grid items-start gap-4 md:grid-cols-12">
              <div
                className={`rounded-2xl border border-blue-200 bg-white p-5 shadow-sm ${
                  dailyImage ? "md:col-span-4" : "md:col-span-12"
                }`}
              >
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
                        onClick={() => {
                          setDailyImage(null);
                          setStitchedDailyImage(null);
                        }}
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
                          <span>
                            {matrixCropEnabled
                              ? "結合画像をAI解析中..."
                              : "勤務表をAI解析中..."}
                          </span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          <span>
                            {matrixCropEnabled
                              ? "切り出し結合画像をGemini AIで解析する"
                              : "この勤務表をGemini AIで解析する"}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {dailyImage && (
                <div className="md:col-span-8">
                  <MatrixCropEditor
                    imageDataUrl={dailyImage}
                    targetPersonKey={targetPersonHint}
                    customApiKey={geminiApiKey}
                    enabled={matrixCropEnabled}
                    onToggleEnabled={setMatrixCropEnabled}
                    onStitchedChange={setStitchedDailyImage}
                  />
                </div>
              )}
            </div>

            {/* 行2: 1B（担当表）＋ 右隣にマトリクス切り出し画面 */}
            <div className="grid items-start gap-4 md:grid-cols-12">
              <div
                className={`rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm ${
                  weeklyImage ? "md:col-span-4" : "md:col-span-12"
                }`}
              >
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
                  週ごとの業務担当表をアップロードします。解析した担当は出勤日のアカウント枠右側へ自動統合されます（休日は除外）。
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
                        onClick={() => {
                          setWeeklyImage(null);
                          setStitchedWeeklyImage(null);
                        }}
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
                          <span>
                            {weeklyMatrixCropEnabled
                              ? "担当表の結合画像をAI解析中..."
                              : "担当表をAI解析中..."}
                          </span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          <span>
                            {weeklyMatrixCropEnabled
                              ? "担当表の切り出し結合画像をGemini AIで解析する"
                              : "この担当表をGemini AIで解析する"}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {weeklyImage && (
                <div className="md:col-span-8">
                  <MatrixCropEditor
                    imageDataUrl={weeklyImage}
                    targetPersonKey={`${targetPersonHint || "default"}_weekly`}
                    customApiKey={geminiApiKey}
                    enabled={weeklyMatrixCropEnabled}
                    splitPanels={false}
                    onToggleEnabled={setWeeklyMatrixCropEnabled}
                    onStitchedChange={setStitchedWeeklyImage}
                  />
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

            {/* 下段: 任意の人の選択・シフトプレビュー編集・カレンダー反映 */}
            <div>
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

                      {/* 自動バリデーション結果（日数チェック ＋ マスタ照合） */}
                      {!shiftValidation.isWeekly &&
                        shiftValidation.expectedDays > 0 && (
                          <div className="mt-2 space-y-1.5">
                            {shiftValidation.missingDates.length > 0 ? (
                              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                <div>
                                  <span className="font-bold">
                                    日数チェック警告（列ズレの可能性）:
                                  </span>{" "}
                                  {shiftValidation.targetMonth} は全
                                  {shiftValidation.expectedDays}日分ですが、
                                  {shiftValidation.missingDates.length}
                                  日分が欠落しています（
                                  {shiftValidation.missingDates
                                    .slice(0, 6)
                                    .map((d) => d.slice(5))
                                    .join(", ")}
                                  {shiftValidation.missingDates.length > 6
                                    ? ` ほか${shiftValidation.missingDates.length - 6
                                    }日`
                                    : ""}
                                  ）。
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800">
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                <span>
                                  日数チェックOK: {shiftValidation.targetMonth}{" "}
                                  の全{shiftValidation.expectedDays}日分
                                  {shiftValidation.extraDays > 0
                                    ? `＋前後月${shiftValidation.extraDays}日分`
                                    : ""}
                                  が欠けずに揃っています
                                </span>
                              </div>
                            )}

                            {shiftValidation.unknownIndexSet.size > 0 && (
                              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                                <span>
                                  <span className="font-bold">
                                    要確認（マスタ未登録記号）:
                                  </span>{" "}
                                  {shiftValidation.unknownIndexSet.size}
                                  件のシフト記号がマスタに見つかりませんでした。黄色ハイライト行をご確認ください。
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                      <div className="mt-2 max-h-[340px] overflow-y-auto rounded-xl border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-slate-100 text-slate-700">
                            <tr>
                              <th className="px-3 py-2">日付</th>
                              <th className="px-2 py-2">元表記</th>
                              <th className="px-2 py-2">表示ラベル</th>
                              <th className="px-2 py-2">種別</th>
                              <th className="px-2 py-2">備考・担当（右側表示）</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {editableShifts.map((s, idx) => {
                              const needsReview =
                                shiftValidation.unknownIndexSet.has(idx);
                              return (
                                <tr
                                  key={`${s.date}-${idx}`}
                                  className={
                                    needsReview
                                      ? "bg-amber-50/80 hover:bg-amber-100/70"
                                      : "hover:bg-slate-50"
                                  }
                                >
                                  <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">
                                    <div className="flex items-center gap-1">
                                      <span>
                                        {s.date}
                                        {s.dayOfWeek ? ` (${s.dayOfWeek})` : ""}
                                      </span>
                                      {shiftValidation.targetMonth &&
                                        s.date.slice(0, 7) >
                                        shiftValidation.targetMonth && (
                                          <span className="rounded bg-indigo-100 px-1 py-0.5 text-[9px] font-bold text-indigo-700">
                                            翌月
                                          </span>
                                        )}
                                    </div>
                                  </td>
                                  <td className="px-2 py-2">
                                    <div className="flex flex-col items-start gap-0.5">
                                      <div className="flex items-center gap-1">
                                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                                          {s.rawText}
                                        </span>
                                        {needsReview && (
                                          <span className="rounded bg-amber-200 px-1 py-0.5 text-[9px] font-bold text-amber-900">
                                            要確認
                                          </span>
                                        )}
                                      </div>
                                      {s.note && (
                                        <span className="text-[10px] text-slate-500">
                                          備考: {s.note}
                                        </span>
                                      )}
                                    </div>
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
                                    <input
                                      type="text"
                                      value={s.note || ""}
                                      onChange={(e) =>
                                        handleUpdateEditableShift(
                                          idx,
                                          "note",
                                          e.target.value
                                        )
                                      }
                                      placeholder="例: 下伊那 / 保守"
                                      className="w-32 rounded border border-slate-300 px-2 py-1 text-xs"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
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
                        日分
                        {shiftValidation.nextMonthDays > 0
                          ? `・翌月${shiftValidation.nextMonthDays}日分含む`
                          : ""}
                        ）を共通カレンダーに反映する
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
                      startTime: "",
                      endTime: "",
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
                            setSymbolMastersState(copy);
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
                            setSymbolMastersState(copy);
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
                            setSymbolMastersState(copy);
                          }}
                          className="rounded border border-slate-300 px-2 py-1"
                        >
                          <option value="work">出勤</option>
                          <option value="off">休日・休暇</option>
                        </select>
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

        {/* ======================== TAB 4: アカウント（ログインアカウント・連携アカウントのみ） ======================== */}
        {activeTab === "family" && (
          <div className="mx-auto max-w-3xl space-y-5">
            {/* ログイン中アカウント */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">
                ログインアカウント
              </h2>
              <div className="mt-3">
                <button
                  onClick={() => setShowAuthModal(true)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-3 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                      G
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-900">
                        {currentLoggedUser.name}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {currentLoggedUser.email}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-blue-600 border border-slate-200">
                    切替
                  </span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900">
                連携アカウント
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

                {/* メンバー追加ボタン / 折りたたみフォーム */}
                {!showAddMemberForm ? (
                  <button
                    type="button"
                    onClick={() => setShowAddMemberForm(true)}
                    className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 py-2.5 text-xs font-bold text-blue-700 transition hover:bg-blue-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>新しい家族メンバーを追加</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleAddFamilyMember}
                    className="mt-6 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-slate-800">
                        ＋ 新しい家族メンバーを追加
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowAddMemberForm(false)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/60"
                        title="閉じる"
                      >
                        <X className="h-4 w-4" />
                      </button>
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
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
                    >
                      メンバーを登録する
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddMemberForm(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      キャンセル
                    </button>
                  </div>
                </form>
                )}
              </div>
          </div>
        )}
      </main>

      {/* ======================== モーダル1: 日付クリック時のシフト詳細＆手動追加 ======================== */}
      {selectedDateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <span>{selectedDateModal} の家族シフト</span>
                {getJapaneseHolidayName(selectedDateModal) && (
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700">
                    {getJapaneseHolidayName(selectedDateModal)}
                  </span>
                )}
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
                    const isSelectedForEdit = manualMemberId === shift.memberId;
                    return (
                      <div
                        key={shift.id}
                        onClick={() => openShiftEditModal(selectedDateModal, shift)}
                        className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 transition ${
                          isSelectedForEdit
                            ? "border-blue-500 bg-blue-50/50"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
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
                              {shift.isOff ? "休" : shift.label}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            {shift.isOff ? "休日・お休み" : "出勤"}（
                            {shift.sourceWorkplace || "手動"}）
                          </div>
                          {shift.note && (
                            <div className="mt-1 text-[11px] font-medium text-amber-800">
                              備考: {shift.note}
                            </div>
                          )}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              window.confirm(
                                `${member?.name || "このアカウント"} の ${selectedDateModal} のシフトを削除しますか？`
                              )
                            ) {
                              handleDeleteShift(shift.id);
                            }
                          }}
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
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-600">
                    備考・担当（枠内右側に表示・任意）
                  </label>
                  <input
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    placeholder="例: 下伊那 / 保守 / PC会議"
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
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedDateModal(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    キャンセル
                  </button>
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
                onClick={async () => {
                  const trimmed = geminiApiKey.trim();
                  setGeminiApiKey(trimmed);
                  localStorage.setItem("SHIFT_APP_GEMINI_KEY", trimmed);
                  try {
                    await saveGeminiApiKeyToFirestore(trimmed);
                  } catch {
                    // ignore if rule not yet published
                  }
                  setShowApiKeyModal(false);
                  showToast("Gemini APIキーを保存・同期しました");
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

            <div className="mt-4 space-y-2.5">
              <button
                onClick={async () => {
                  setShowAuthModal(false);
                  await handleGoogleLogin();
                }}
                disabled={authBusy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                別のGoogleアカウントでログイン / 切り替え
              </button>
              <button
                onClick={handleGoogleLogout}
                disabled={authBusy}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                <LogOut className="h-4 w-4" />
                ログアウト
              </button>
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
        <div className="fixed inset-0 bottom-[62px] z-30 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 md:bottom-0 md:z-50">
          <div className="flex max-h-full w-full max-w-4xl flex-col rounded-2xl bg-white shadow-xl md:max-h-[90vh]">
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

            {/* リスト本体（横スクロールなし・出典折り返しなし） */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              {bulkEditRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 py-12 text-center text-xs text-slate-500">
                  このアカウントの {currentYearMonth} のシフトは登録されていません。
                </div>
              ) : (
                <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {bulkEditRows.map((row, idx) => (
                    <div
                      key={row.id}
                      className="flex flex-col gap-1.5 p-2.5 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-3 sm:py-2"
                    >
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <input
                          type="date"
                          value={row.date}
                          onChange={(e) => {
                            const next = [...bulkEditRows];
                            next[idx] = { ...next[idx], date: e.target.value };
                            setBulkEditRows(next);
                          }}
                          className="min-w-0 flex-1 rounded border border-slate-300 px-1.5 py-1 text-xs sm:w-32 sm:flex-none sm:px-2"
                        />
                        <input
                          type="text"
                          value={row.label}
                          onChange={(e) => {
                            const next = [...bulkEditRows];
                            next[idx] = { ...next[idx], label: e.target.value };
                            setBulkEditRows(next);
                          }}
                          placeholder="シフト名"
                          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs sm:w-24"
                        />
                        <select
                          value={row.isOff ? "off" : "work"}
                          onChange={(e) => {
                            const isOff = e.target.value === "off";
                            const next = [...bulkEditRows];
                            next[idx] = {
                              ...next[idx],
                              isOff,
                              startTime: "",
                              endTime: "",
                            };
                            setBulkEditRows(next);
                          }}
                          className="shrink-0 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
                        >
                          <option value="work">出勤</option>
                          <option value="off">休日</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setBulkEditRows((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="shrink-0 rounded p-1 text-rose-600 hover:bg-rose-50 sm:hidden"
                          title="この行を削除"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="flex flex-1 items-center gap-1.5 sm:gap-2">
                        <input
                          type="text"
                          value={row.note || ""}
                          onChange={(e) => {
                            const next = [...bulkEditRows];
                            next[idx] = {
                              ...next[idx],
                              note: e.target.value,
                            };
                            setBulkEditRows(next);
                          }}
                          placeholder="備考・担当"
                          className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <span
                          className="shrink-0 whitespace-nowrap rounded bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-600"
                          title={row.sourceWorkplace || "手動"}
                        >
                          {row.sourceWorkplace || "手動"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setBulkEditRows((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="hidden shrink-0 rounded p-1 text-rose-600 hover:bg-rose-50 sm:inline-flex"
                          title="この行を削除"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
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

      {/* ======================== スマホ用下部固定ボトムナビゲーション ======================== */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid w-full max-w-full grid-cols-5 items-end overflow-hidden border-t border-slate-200 bg-white/95 px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
        <button
          onClick={() => {
            setShowBulkEditModal(false);
            setActiveTab("calendar");
          }}
          className={`flex min-w-0 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[10px] font-bold tracking-tight ${!showBulkEditModal && activeTab === "calendar" ? "text-blue-600" : "text-slate-500"
            }`}
        >
          <CalendarIcon className="h-5 w-5 shrink-0" />
          <span className="w-full truncate text-center">カレンダー</span>
        </button>

        <button
          onClick={() => openBulkEditModal()}
          className={`flex min-w-0 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[10px] font-bold tracking-tight ${showBulkEditModal ? "text-blue-600" : "text-slate-500"
            }`}
        >
          <Pencil className="h-5 w-5 shrink-0" />
          <span className="w-full truncate text-center">一括編集</span>
        </button>

        {/* 中央：画像取り込みメインボタン */}
        <button
          onClick={() => {
            setShowBulkEditModal(false);
            setActiveTab("upload");
          }}
          className="flex min-w-0 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-[10px] font-bold tracking-tight"
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow-md transition ${activeTab === "upload"
              ? "bg-indigo-700 text-white ring-2 ring-indigo-300"
              : "bg-blue-600 text-white"
              }`}
          >
            <Camera className="h-4 w-4" />
          </span>
          <span
            className={`w-full truncate text-center ${activeTab === "upload" ? "text-indigo-700" : "text-blue-600"
              }`}
          >
            画像取込
          </span>
        </button>

        <button
          onClick={() => {
            setShowBulkEditModal(false);
            setActiveTab("symbols");
          }}
          className={`flex min-w-0 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[10px] font-bold tracking-tight ${!showBulkEditModal && activeTab === "symbols" ? "text-blue-600" : "text-slate-500"
            }`}
        >
          <Clock className="h-5 w-5 shrink-0" />
          <span className="w-full truncate text-center">記号</span>
        </button>

        <button
          onClick={() => {
            setShowBulkEditModal(false);
            setActiveTab("family");
          }}
          className={`flex min-w-0 w-full flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[10px] font-bold tracking-tight ${!showBulkEditModal && activeTab === "family" ? "text-blue-600" : "text-slate-500"
            }`}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">
            {currentLoggedUser.name?.slice(0, 1) || "G"}
          </span>
          <span className="w-full truncate text-center">
            {currentLoggedUser.name}
          </span>
        </button>
      </nav>
    </div>
  );
}
