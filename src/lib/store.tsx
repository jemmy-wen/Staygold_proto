import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PRESETS, effectivePerms } from "./perms";
import { computeNotifications, isRecipient } from "./rules";
import {
  auditSeed,
  casesSeed,
  customersSeed,
  eventsSeed,
  membersSeed,
  notifHistorySeed,
  payablesSeed,
  quoteGroupsSeed,
  relationsSeed,
  settingsSeed,
  threadsSeed,
  travelSeed,
} from "./seed";
import type {
  AuditEntry,
  CalEvent,
  Case,
  CaseGroup,
  CaseLayout,
  CaseStatus,
  Customer,
  CustomerRelation,
  SavedView,
  EmailThread,
  Member,
  Notif,
  NotifHit,
  Payable,
  QuoteGroup,
  RolePreset,
  Settings,
  Travel,
} from "./types";
import { STAGE_DEFAULT, caseStatus, deriveStatus, fmtDate, nowStamp, param, uid } from "./utils";
import { MAIN_LABEL, QUOTE_GROUP_LABEL, contractTotalOf, groupOf, missingInvoiceOf, roleOf, type GroupDateKey } from "./quote";

// 從總覽帶入案件列表的條件：ids 為總覽已算好的案件，label 顯示在篩選列
export type CaseFilter = { status?: CaseStatus[]; view?: string; ids?: string[]; label?: string; layout?: CaseLayout; group?: CaseGroup };

export type Route =
  | { page: "dashboard" }
  | { page: "cases"; filter?: CaseFilter }
  | { page: "case"; id: string; tab?: string }
  | { page: "customers" }
  | { page: "customer"; id: string; tab?: string }
  | { page: "travel" }
  | { page: "finance"; tab?: string }
  | { page: "notifications" }
  | { page: "profile" }
  | { page: "audit" }
  | { page: "gmail"; threadId?: string }
  | { page: "settings"; tab?: "members" | "notify" | "items" | "workspace"; memberId?: string };

// denied：Google 驗證成功但不是有效成員；setup：部署時指定的擁有者第一次登入
export type Screen = "login" | "invite" | "onboarding" | "denied" | "setup" | "app";

type Guard = { count: number; save: () => void; discard: () => void };

type Toast = { id: string; text: string; tone: "success" | "info" | "warn"; action?: { label: string; run: () => void } };

type State = {
  members: Member[];
  customers: Customer[];
  cases: Case[];
  events: CalEvent[];
  threads: EmailThread[];
  travel: Travel[];
  payables: Payable[];
  relations: CustomerRelation[];
  views: SavedView[];
  audit: AuditEntry[];
  settings: Settings;
  quoteGroups: QuoteGroup[];
};

// 報價組異動的快照：只含報價組與受影響案件的分期、開票內容與審核進度，復原時整批還原
type QuoteSnap = { groups: QuoteGroup[]; cases: Record<string, Pick<Case, "periods" | "invoiceItem" | "invoiceNote" | "review">> };
const snapOf = (s: State, ids: string[]): QuoteSnap => ({
  groups: s.quoteGroups,
  cases: Object.fromEntries(s.cases.filter((c) => ids.includes(c.id)).map((c) => [c.id, { periods: c.periods, invoiceItem: c.invoiceItem, invoiceNote: c.invoiceNote, review: c.review }])),
});
const restoreSnap = (s: State, snap: QuoteSnap): State => ({
  ...s,
  quoteGroups: snap.groups,
  cases: s.cases.map((c) => (snap.cases[c.id] ? { ...c, ...snap.cases[c.id] } : c)),
});

// 換主案件：舊主案件的分期、品名、發票備註搬到新主案件（含已開立）；新主案件原有的分期接在後面並重排期數，期別 id 撞號時重產
const moveMain = (s: State, g: QuoteGroup, to: string): State => {
  const from = s.cases.find((c) => c.id === g.mainCaseId);
  const target = s.cases.find((c) => c.id === to);
  if (!from || !target || from.id === to) return s;
  const used = new Set(from.periods.map((p) => p.id));
  const periods = [...from.periods, ...target.periods.map((p) => (used.has(p.id) ? { ...p, id: uid("p") } : p))].map((p, i) => ({ ...p, n: i + 1 }));
  return {
    ...s,
    quoteGroups: s.quoteGroups.map((x) => (x.id === g.id ? { ...x, mainCaseId: to } : x)),
    cases: s.cases.map((c) =>
      c.id === to
        ? { ...c, periods, invoiceItem: from.invoiceItem, invoiceNote: from.invoiceNote }
        : c.id === from.id
          ? { ...c, periods: [], invoiceItem: target.invoiceItem, invoiceNote: target.invoiceNote }
          : c,
    ),
  };
};

const initialState = (): State => ({
  members: structuredClone(membersSeed),
  customers: structuredClone(customersSeed),
  cases: structuredClone(casesSeed),
  events: structuredClone(eventsSeed),
  threads: structuredClone(threadsSeed),
  travel: structuredClone(travelSeed),
  payables: structuredClone(payablesSeed),
  relations: structuredClone(relationsSeed),
  views: [],
  audit: structuredClone(auditSeed),
  settings: structuredClone(settingsSeed),
  quoteGroups: structuredClone(quoteGroupsSeed),
});

function hitsOf(s: State) {
  return computeNotifications(s);
}

function initialNotifs(s: State): Record<string, Notif> {
  const map: Record<string, Notif> = {};
  for (const n of notifHistorySeed) map[n.key] = n;
  const hits = hitsOf(s);
  hits.forEach((h, i) => {
    // 讓示範資料有「已讀但未處理」與「未讀」兩種
    const read = h.type === "差旅費填報提醒" || h.type === "收款逾期" || i % 4 === 3;
    map[h.key] = { ...h, status: read ? "已讀" : "未讀", createdAt: `2026/10/${String(29 - (i % 5)).padStart(2, "0")} 0${8 + (i % 2)}:${String(10 + i).slice(-2)}` };
  });
  return map;
}

// 手動改狀態要寫入的欄位。改回續證期代表要續證，一併取消「本次不續證」，案件才不會停在結案回不去
const statusPatch = (c: Case, status: CaseStatus, settings: Settings) => {
  const renewing = status === "續證期";
  const derived = deriveStatus(renewing ? { ...c, noRenew: false } : c, settings);
  return { ...(renewing ? { noRenew: false } : {}), ...(status === derived ? { manualStatus: undefined, manualBasis: undefined } : { manualStatus: status, manualBasis: derived }) };
};

const STAGE_KEY = "stage-colors";
const loadStageColors = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(STAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
};

function useStoreValue() {
  const [stageColors, setStageColors] = useState<Record<string, string>>(loadStageColors);
  const [state, setState] = useState<State>(initialState);
  // toast 的按鈕可能在幾秒後才按，期間資料可能已變；需要讀最新資料的動作改讀這個 ref
  const latest = useRef(state);
  latest.current = state;
  const [screen, setScreen] = useState<Screen>(() => (param("screen") as Screen) ?? (param("as") ? "app" : "login"));
  const [userId, setUserId] = useState<string>(() => param("as") ?? "exec1");
  const [inviteId, setInviteId] = useState<string | null>(() => param("member"));
  const [deniedEmail, setDeniedEmail] = useState<string | null>(() => param("email"));
  const [route, setRoute] = useState<Route>(() => {
    const page = param("page");
    if (!page) return { page: "dashboard" };
    // 案件列表可由網址指定分組，例如 page=cases&group=quote
    if (page === "cases" && param("group") === "quote") return { page: "cases", filter: { group: "quote" } };
    return { page, id: param("id") ?? undefined, tab: param("tab") ?? undefined, threadId: param("thread") ?? undefined, memberId: param("memberId") ?? undefined } as Route;
  });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [notifMap, setNotifMap] = useState<Record<string, Notif>>(() => initialNotifs(state));
  // 未儲存變更：各頁面的編輯區各自登記暫存，右上角統一儲存；換頁、切換身分或登出前先詢問
  const [guards, setGuards] = useState<Record<string, Guard>>({});
  const guardsRef = useRef(guards);
  guardsRef.current = guards;
  const dirtyCount = Object.values(guards).reduce((n, g) => n + g.count, 0);
  const saveAll = () => Object.values(guardsRef.current).forEach((g) => g.save());
  const discardAll = () => Object.values(guardsRef.current).forEach((g) => g.discard());
  const [pendingLeave, setPendingLeave] = useState<{ run: () => void; count: number } | null>(null);
  const guarded = (run: () => void) => {
    const count = Object.values(guardsRef.current).reduce((n, g) => n + g.count, 0);
    if (count > 0) return setPendingLeave({ run, count });
    run();
  };

  const me = state.members.find((m) => m.id === userId) ?? state.members[0];
  const perms = useMemo(() => effectivePerms(me.perms), [me.perms]);

  const toast = useCallback((text: string, tone: Toast["tone"] = "success", action?: Toast["action"]) => {
    const id = uid("t");
    setToasts((t) => [...t, { id, text, tone, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 10000 : 3200);
  }, []);
  const dismissToast = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));

  const log = useCallback(
    (e: Omit<AuditEntry, "id" | "time" | "actor">) =>
      setState((s) => ({ ...s, audit: [{ ...e, id: uid("a"), time: nowStamp(), actor: userId }, ...s.audit] })),
    [userId],
  );

  // 通知狀態：觸發條件成立時產生（未讀），完成條件成立時自動轉為已完成
  const hits = useMemo(() => hitsOf(state), [state]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setNotifMap((prev) => {
      const next = { ...prev };
      const live = new Set(hits.map((h) => h.key));
      for (const h of hits) {
        const old = next[h.key];
        if (!old || old.status === "已完成") next[h.key] = { ...h, status: "未讀", createdAt: nowStamp() };
        else next[h.key] = { ...old, ...h };
      }
      for (const [k, n] of Object.entries(next))
        if (n.status !== "已完成" && !live.has(k)) next[k] = { ...n, status: "已完成", completedAt: nowStamp() };
      return next;
    });
  }, [hits]);

  const notifs = useMemo(
    () => Object.values(notifMap).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [notifMap],
  );
  const myNotifs = useMemo(() => notifs.filter((n) => isRecipient(n as NotifHit, me)), [notifs, me]);

  const visibleCases = useMemo(() => {
    if (!perms.cases) return [];
    if (perms.casesScope === "all") return state.cases;
    return state.cases.filter((c) => c.owner === me.id || c.coOwners.includes(me.id));
  }, [state.cases, perms, me.id]);

  const statusOf = useCallback((c: Case) => caseStatus(c, state.settings), [state.settings]);
  const customerOf = useCallback(
    (c: Case) => state.customers.find((x) => x.id === c.customerId)!,
    [state.customers],
  );
  const memberOf = useCallback((id?: string) => state.members.find((x) => x.id === id), [state.members]);
  // 報價組便利函式（比照 statusOf）
  const quoteOf = useCallback((c: Pick<Case, "id">) => groupOf(state.quoteGroups, c.id), [state.quoteGroups]);
  const quoteRole = useCallback((c: Pick<Case, "id">) => roleOf(state.quoteGroups, c.id), [state.quoteGroups]);
  const totalOf = useCallback((c: Case) => contractTotalOf(c, state.quoteGroups), [state.quoteGroups]);
  const missingInvoiceFn = useCallback((c: Case) => missingInvoiceOf(c, state.quoteGroups, state.cases, statusOf), [state.quoteGroups, state.cases, statusOf]);
  // 可管理報價組、可代為寫入日期：有登記權限，且案件在自己的檢視範圍內
  const canEditCase = useCallback((id: string) => perms.casesEdit && visibleCases.some((c) => c.id === id), [perms.casesEdit, visibleCases]);

  // 報價組異動：先存快照再寫入；toast 附「復原」，復原整批還原並記一筆異動紀錄
  const quoteChange = (ids: string[], fn: (s: State) => State, msg: string, logEntry: Omit<AuditEntry, "id" | "time" | "actor">, tone: Toast["tone"] = "success") => {
    let snap: QuoteSnap | null = null;
    setState((s) => {
      snap = snapOf(s, ids);
      return fn(s);
    });
    log(logEntry);
    toast(msg, tone, {
      label: "復原",
      run: () => {
        if (!snap) return;
        const back = snap;
        setState((s) => restoreSnap(s, back));
        log({ ...logEntry, action: `復原：${logEntry.action}`, before: logEntry.after, after: logEntry.before });
      },
    });
  };
  const caseLabel = (id: string) => {
    const c = state.cases.find((x) => x.id === id);
    // 同客戶不同廠區常是同一個驗證項目，加上廠區才分得出來
    return c ? (c.site ? `${c.item}（${c.site}）` : c.item) : id;
  };

  const actions = {
    go: (r: Route) =>
      guarded(() => {
        setRoute(r);
        document.querySelector("main")?.scrollTo({ top: 0 });
      }),
    guarded,
    registerGuard: (id: string, g: Guard | null) =>
      setGuards((all) => {
        if (!g || g.count === 0) {
          if (!(id in all)) return all;
          const { [id]: _, ...rest } = all;
          return rest;
        }
        return { ...all, [id]: g };
      }),
    saveAll,
    discardAll,
    resolveLeave: (mode: "save" | "discard" | "cancel") => {
      const p = pendingLeave;
      setPendingLeave(null);
      if (!p || mode === "cancel") return;
      if (mode === "save") saveAll();
      else discardAll();
      p.run();
    },
    toast,
    dismissToast,
    log,
    // 改狀態前試算：改了之後會新增哪些要寄 Email 的通知（供確認視窗列出）
    emailImpact: (id: string, status: CaseStatus) => {
      const c = state.cases.find((x) => x.id === id);
      if (!c) return [];
      const next = statusPatch(c, status, state.settings);
      const before = new Set(hitsOf(state).map((h) => h.key));
      return hitsOf({ ...state, cases: state.cases.map((x) => (x.id === id ? { ...x, ...next } : x)) }).filter((h) => h.email && h.caseId === id && !before.has(h.key));
    },
    // 手動改狀態：不需任何前置資料；改成與日期推得相同的狀態時，回到自動更新。改錯直接再改回來，異動紀錄保留每一次變更
    setStatus: (id: string, status: CaseStatus) => {
      const c = state.cases.find((x) => x.id === id);
      if (!c) return;
      const from = caseStatus(c, state.settings);
      if (from === status) return;
      const next = statusPatch(c, status, state.settings);
      setState((s) => ({ ...s, cases: s.cases.map((x) => (x.id === id ? { ...x, ...next } : x)) }));
      log({ module: "案件", caseId: id, target: "案件狀態", action: "變更狀態", before: from, after: status });
      toast(`已改為「${status}」`);
    },
    login: (id: string) => {
      setUserId(id);
      setScreen("app");
      setRoute({ page: "dashboard" });
    },
    logout: () => guarded(() => setScreen("login")),
    // 未受邀、邀請過期、停權、移除一律走同一個畫面，不透露是哪一種
    deny: (email: string) => {
      setDeniedEmail(email);
      setInviteId(null);
      setScreen("denied");
    },
    finishSetup: (workspaceName: string) => {
      setState((s) => ({
        ...s,
        settings: { ...s.settings, workspaceName },
        audit: [{ id: uid("a"), time: nowStamp(), actor: "exec1", module: "系統設定", target: "工作空間", action: "完成首次設定", after: workspaceName }, ...s.audit],
      }));
      setUserId("exec1");
      setScreen("app");
      setRoute({ page: "settings", tab: "members" });
      toast("設定完成，接著邀請同仁加入");
    },
    switchUser: (id: string) => guarded(() => {
      setUserId(id);
      setRoute({ page: "dashboard" });
      const m = state.members.find((x) => x.id === id);
      toast(`已切換為 ${m?.role}・${m?.title}`, "info");
    }),
    openInvite: (id: string) => {
      setInviteId(id);
      setScreen("invite");
    },
    startOnboarding: () => setScreen("onboarding"),
    finishOnboarding: (id: string, patch: Partial<Member>) => {
      setState((s) => ({
        ...s,
        members: s.members.map((m) => (m.id === id ? { ...m, ...patch, status: "active", joinedAt: "2026/10/29", lastActive: "剛剛" } : m)),
        audit: [{ id: uid("a"), time: nowStamp(), actor: id, module: "成員與權限", target: patch.name ?? id, action: "接受邀請並完成個人資料設定" }, ...s.audit],
      }));
      setUserId(id);
      setInviteId(null);
      setScreen("app");
      setRoute({ page: "dashboard" });
    },
    inviteMembers: (emails: string[], role: RolePreset) => {
      const created: Member[] = emails.map((email, i) => ({
        id: uid("m"),
        name: email.split("@")[0],
        email,
        title: role,
        role,
        status: "invited",
        invitedAt: "2026/10/29",
        invitedBy: userId,
        color: ["#3B6FB6", "#C2733D", "#7C5CBF", "#2F8F9D", "#B4536A", "#5E8C3A"][(state.members.length + i) % 6],
        perms: { ...PRESETS[role] },
      }));
      setState((s) => ({
        ...s,
        members: [...s.members, ...created],
        audit: [
          ...created.map((m) => ({ id: uid("a"), time: nowStamp(), actor: userId, module: "成員與權限" as const, target: m.email, action: "寄送邀請", after: role })),
          ...s.audit,
        ],
      }));
      return created;
    },
    updateMember: (id: string, fn: (m: Member) => Member) =>
      setState((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? fn(m) : m)) })),
    removeMember: (id: string) => setState((s) => ({ ...s, members: s.members.filter((m) => m.id !== id) })),
    updateCase: (id: string, fn: (c: Case) => Case) =>
      setState((s) => ({ ...s, cases: s.cases.map((c) => (c.id === id ? fn(c) : c)) })),
    // 加入報價組：對方沒有組就建組（對方當主案件，合計預設為對方目前的特惠價合計，承接「主案件填總額、其他填 0」的既有資料）；
    // 有組就加入。加入的案件審核進度改成和主案件相同。已在其他組的案件不處理（兩組合併不做）
    joinQuote: (caseId: string, withCaseId: string, msg?: string) => {
      if (caseId === withCaseId || groupOf(state.quoteGroups, caseId)?.caseIds.includes(withCaseId)) return;
      const existing = groupOf(state.quoteGroups, withCaseId);
      const gid = existing?.id ?? uid("qg");
      const mainId = existing?.mainCaseId ?? withCaseId;
      quoteChange(
        [caseId, withCaseId],
        (s) => {
          if (groupOf(s.quoteGroups, caseId)) return s;
          const main = s.cases.find((c) => c.id === mainId);
          const other = s.cases.find((c) => c.id === withCaseId);
          if (!main || !other) return s;
          const g = groupOf(s.quoteGroups, withCaseId);
          const quoteGroups = g
            ? s.quoteGroups.map((x) => (x.id === g.id ? { ...x, caseIds: [...x.caseIds, caseId] } : x))
            : [...s.quoteGroups, { id: gid, mainCaseId: withCaseId, caseIds: [withCaseId, caseId], total: contractTotalOf(other, s.quoteGroups), createdAt: nowStamp().slice(0, 10), createdBy: userId }];
          return { ...s, quoteGroups, cases: s.cases.map((c) => (c.id === caseId ? { ...c, review: main.review } : c)) };
        },
        msg ?? `已將 ${caseLabel(caseId)} 加入 ${caseLabel(mainId)} 的${QUOTE_GROUP_LABEL}`,
        { module: "案件", caseId: mainId, refId: gid, target: QUOTE_GROUP_LABEL, action: existing ? "加入報價組" : "建立報價組", after: existing ? caseId : `${withCaseId}＋${caseId}` },
      );
    },
    // 移出報價組：非主案件直接移出（審核進度保留）；主案件且還有其他成員時，先換主再移出，一次復原；最後一筆移出時刪除該組
    leaveQuote: (caseId: string, newMainId?: string) => {
      const g = groupOf(state.quoteGroups, caseId);
      if (!g) return;
      const isMain = g.mainCaseId === caseId;
      const rest = g.caseIds.filter((id) => id !== caseId);
      if (isMain && rest.length && !newMainId) return;
      const moved = isMain && newMainId ? state.cases.find((c) => c.id === caseId)?.periods.length ?? 0 : 0;
      const last = rest.length === 0;
      quoteChange(
        [caseId, ...(newMainId ? [newMainId] : [])],
        (s) => {
          const cur = s.quoteGroups.find((x) => x.id === g.id);
          if (!cur) return s;
          let next = isMain && newMainId ? moveMain(s, cur, newMainId) : s;
          next = { ...next, quoteGroups: last ? next.quoteGroups.filter((x) => x.id !== g.id) : next.quoteGroups.map((x) => (x.id === g.id ? { ...x, caseIds: x.caseIds.filter((id) => id !== caseId) } : x)) };
          return next;
        },
        last
          ? `已移出${QUOTE_GROUP_LABEL}，合約總額改回本案的特惠價`
          : isMain && newMainId
            ? `已改由 ${caseLabel(newMainId)} 當${MAIN_LABEL}並移出本案${moved ? `，${moved} 期分期已搬到新的${MAIN_LABEL}` : ""}`
            : `已將 ${caseLabel(caseId)} 移出${QUOTE_GROUP_LABEL}`,
        { module: "案件", caseId: newMainId ?? g.mainCaseId, refId: g.id, target: QUOTE_GROUP_LABEL, action: last ? "刪除報價組" : "移出報價組", before: caseId, after: newMainId ? `${MAIN_LABEL}改為 ${newMainId}` : undefined },
      );
    },
    // 設為主案件：分期、品名、發票備註一起搬到新主案件（含已開立），可復原
    setQuoteMain: (groupId: string, caseId: string) => {
      const g = state.quoteGroups.find((x) => x.id === groupId);
      if (!g || g.mainCaseId === caseId || !g.caseIds.includes(caseId)) return;
      const n = state.cases.find((c) => c.id === g.mainCaseId)?.periods.length ?? 0;
      quoteChange(
        [g.mainCaseId, caseId],
        (s) => {
          const cur = s.quoteGroups.find((x) => x.id === groupId);
          return cur ? moveMain(s, cur, caseId) : s;
        },
        `已將 ${caseLabel(caseId)} 設為${MAIN_LABEL}${n ? `，${n} 期分期已一併搬移` : ""}`,
        { module: "案件", caseId, refId: g.id, target: QUOTE_GROUP_LABEL, action: "變更主案件", before: g.mainCaseId, after: caseId },
      );
    },
    // 修改報價組：優惠後合計、報價單連結、備註（不存版本歷史，異動紀錄保留每次變更）
    updateQuote: (groupId: string, patch: Partial<Pick<QuoteGroup, "total" | "quoteFile" | "note">>, what: string, before?: string, after?: string) => {
      const g = state.quoteGroups.find((x) => x.id === groupId);
      if (!g) return;
      quoteChange(
        [],
        (s) => ({ ...s, quoteGroups: s.quoteGroups.map((x) => (x.id === groupId ? { ...x, ...patch } : x)) }),
        `已更新${what}`,
        { module: "案件", caseId: g.mainCaseId, refId: g.id, target: QUOTE_GROUP_LABEL, action: `修改${what}`, before: before || "—", after: after || "清除" },
      );
    },
    // 套用到同組：把企劃書送出日或回簽日寫到指定的同組案件（只寫空白、自己可編輯的案件）
    // date：使用者剛登記的日期（toast 按鈕晚按時，仍套用當時登記的那個日期）；只寫入按下當時仍空白的案件
    applyGroupDate: (fromCaseId: string, key: GroupDateKey, targetIds: string[], date: string) => {
      const cur = latest.current;
      const g = groupOf(cur.quoteGroups, fromCaseId);
      if (!date || !g) return;
      const label = key === "signed" ? "回簽日" : "企劃書送出日";
      const ids = targetIds.filter((id) => g.caseIds.includes(id) && !cur.cases.find((c) => c.id === id)?.milestones[key]);
      if (!ids.length) {
        toast(`同組案件的${label}都已登記，沒有需要套用的案件`, "info");
        return;
      }
      setState((s) => ({ ...s, cases: s.cases.map((c) => (ids.includes(c.id) && !c.milestones[key] ? { ...c, milestones: { ...c.milestones, [key]: date } } : c)) }));
      ids.forEach((id) => log({ module: "案件", caseId: id, target: "里程碑", action: `套用同組日期：${label}`, before: "—", after: fmtDate(date) }));
      toast(`已將${label} ${fmtDate(date)} 套用到同組 ${ids.length} 件`, "success", {
        label: "復原",
        run: () => {
          setState((s) => ({ ...s, cases: s.cases.map((c) => (ids.includes(c.id) && c.milestones[key] === date ? { ...c, milestones: { ...c.milestones, [key]: undefined } } : c)) }));
          ids.forEach((id) => log({ module: "案件", caseId: id, target: "里程碑", action: `復原：套用同組日期：${label}`, before: fmtDate(date), after: "—" }));
        },
      });
    },
    // 非主案件自己還有分期時，建議整批移到主案件（不卡流程，可復原）
    movePeriodsToMain: (caseId: string) => {
      const g = groupOf(state.quoteGroups, caseId);
      const c = state.cases.find((x) => x.id === caseId);
      if (!g || !c || g.mainCaseId === caseId || !c.periods.length) return;
      const n = c.periods.length;
      quoteChange(
        [caseId, g.mainCaseId],
        (s) => {
          const self = s.cases.find((x) => x.id === caseId);
          const main = s.cases.find((x) => x.id === g.mainCaseId);
          if (!self || !main) return s;
          const used = new Set(main.periods.map((p) => p.id));
          const periods = [...main.periods, ...self.periods.map((p) => (used.has(p.id) ? { ...p, id: uid("p") } : p))].map((p, i) => ({ ...p, n: i + 1 }));
          return { ...s, cases: s.cases.map((x) => (x.id === main.id ? { ...x, periods } : x.id === caseId ? { ...x, periods: [] } : x)) };
        },
        `已將 ${n} 期分期移到${MAIN_LABEL} ${g.mainCaseId}`,
        { module: "財務", caseId, refId: g.id, target: "分期請款", action: "分期移到主案件", after: `${n} 期 → ${g.mainCaseId}` },
      );
    },
    addCase: (c: Case, customer?: Customer) =>
      setState((s) => ({
        ...s,
        customers: customer && !s.customers.some((x) => x.id === customer.id) ? [...s.customers, customer] : s.customers,
        cases: [c, ...s.cases],
      })),
    updateCustomer: (id: string, fn: (c: Customer) => Customer) =>
      setState((s) => ({ ...s, customers: s.customers.map((c) => (c.id === id ? fn(c) : c)) })),
    addCustomer: (c: Customer) => setState((s) => ({ ...s, customers: [c, ...s.customers] })),
    saveView: (v: SavedView) => setState((s) => ({ ...s, views: [...s.views.filter((x) => x.id !== v.id), v] })),
    removeView: (id: string) => setState((s) => ({ ...s, views: s.views.filter((x) => x.id !== id) })),
    addRelation: (r: CustomerRelation) => setState((s) => ({ ...s, relations: [...s.relations, r] })),
    removeRelation: (id: string) => setState((s) => ({ ...s, relations: s.relations.filter((r) => r.id !== id) })),
    updateThread: (id: string, patch: Partial<EmailThread>) =>
      setState((s) => ({ ...s, threads: s.threads.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
    updateEvent: (id: string, patch: Partial<CalEvent>) =>
      setState((s) => ({ ...s, events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
    addTravel: (t: Travel) => setState((s) => ({ ...s, travel: [t, ...s.travel] })),
    stageColor: (stage: string) => stageColors[stage] ?? STAGE_DEFAULT[stage],
    setStageColor: (stage: string, color: string | null) => {
      const next = { ...stageColors };
      if (color) next[stage] = color;
      else delete next[stage];
      setStageColors(next);
      try {
        localStorage.setItem(STAGE_KEY, JSON.stringify(next));
      } catch {
        /* 無法寫入時只影響本次 */
      }
    },
    updateTravel: (id: string, patch: Partial<Travel>) =>
      setState((s) => ({ ...s, travel: s.travel.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
    addPayable: (p: Payable) => setState((s) => ({ ...s, payables: [p, ...s.payables] })),
    updatePayable: (id: string, patch: Partial<Payable>) =>
      setState((s) => ({ ...s, payables: s.payables.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
    updateSettings: (patch: Partial<Settings>) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
    markRead: (key: string) =>
      setNotifMap((m) => (m[key]?.status === "未讀" ? { ...m, [key]: { ...m[key], status: "已讀" } } : m)),
    markAllRead: () =>
      setNotifMap((m) => {
        const next = { ...m };
        for (const n of myNotifs) if (n.status === "未讀") next[n.key] = { ...n, status: "已讀" };
        return next;
      }),
    reset: () => {
      const s = initialState();
      setState(s);
      setNotifMap(initialNotifs(s));
      first.current = true;
      setRoute({ page: "dashboard" });
      toast("已重設資料", "info");
    },
  };

  return {
    ...state,
    screen,
    pendingLeave,
    dirtyCount,
    me,
    perms,
    route,
    inviteId,
    deniedEmail,
    toasts,
    notifs,
    myNotifs,
    visibleCases,
    statusOf,
    customerOf,
    memberOf,
    quoteOf,
    quoteRole,
    totalOf,
    missingInvoice: missingInvoiceFn,
    canEditCase,
    ...actions,
  };
}

export type Store = ReturnType<typeof useStoreValue>;
const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const value = useStoreValue();
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error("StoreProvider missing");
  return v;
}

// Prototype 測試用：依層級與職稱切換示範帳號
export const DEMO_ACCOUNTS = ["exec1", "partner", "admin1", "fin", "con1", "ext"];

export const displayName = (m?: Member) => (m ? (m.nickname ? `${m.nickname} ${m.name}` : m.name) : "—");
export const shortName = (m?: Member) => (m ? m.nickname ?? m.name : "—");
