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
  Period,
  QuoteGroup,
  RolePreset,
  Settings,
  Travel,
} from "./types";
import { STAGE_DEFAULT, caseStatus, deriveStatus, fmtDate, missingInvoice, money, nowStamp, param, uid } from "./utils";
import { BILLING_LABEL, QUOTE_GROUP_LABEL, absorbPeriods, billOf as billOfPure, billsOf, contractTotalOf, groupOf, integratedOf, membersOf, mergePeriods, splitPeriods, type Bill, type GroupDateKey } from "./quote";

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

// 報價組異動的快照：這個報價組（異動前不存在時為 undefined）與相關案件的分期；復原只還原這些，不動其他組
type QuoteSnap = { id: string; group?: QuoteGroup; periods: Record<string, Period[]> };
const snapOf = (s: State, id: string, caseIds: string[]): QuoteSnap => ({
  id,
  group: s.quoteGroups.find((g) => g.id === id),
  periods: Object.fromEntries(s.cases.filter((c) => caseIds.includes(c.id)).map((c) => [c.id, c.periods])),
});
const restoreSnap = (s: State, { id, group, periods }: QuoteSnap): State => ({
  ...s,
  quoteGroups: !group ? s.quoteGroups.filter((g) => g.id !== id) : s.quoteGroups.some((g) => g.id === id) ? s.quoteGroups.map((g) => (g.id === id ? group : g)) : [...s.quoteGroups, group],
  cases: s.cases.map((c) => (periods[c.id] ? { ...c, periods: periods[c.id] } : c)),
});

// 寫入報價組，並依請款方式搬移分期：合併時分期只在組上，個別時只在各案件，同一筆錢不會記兩次
const putQuote = (s: State, g: QuoteGroup): State => {
  const old = s.quoteGroups.find((x) => x.id === g.id);
  const was = old?.billing === "merged";
  const now = g.billing === "merged";
  const members = membersOf(g, s.cases);
  let next = g;
  let moved: Record<string, Period[]> = {};
  if (now) {
    const added = was ? members.filter((c) => !old.caseIds.includes(c.id)) : members;
    next = { ...g, periods: was ? (added.length ? absorbPeriods(old, added, g.total) : old.periods) : mergePeriods(members, g.total) };
    moved = Object.fromEntries(added.map((c) => [c.id, []]));
  } else if (was) {
    const kept = { ...g, caseIds: g.caseIds.filter((id) => old.caseIds.includes(id)), periods: old.periods };
    moved = splitPeriods(kept, s.cases);
    next = { ...g, periods: [] };
  }
  return {
    ...s,
    quoteGroups: old ? s.quoteGroups.map((x) => (x.id === g.id ? next : x)) : [...s.quoteGroups, next],
    cases: s.cases.map((c) => (moved[c.id] ? { ...c, periods: moved[c.id] } : c)),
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
  const totalOf = useCallback((c: Case) => contractTotalOf(c, state.quoteGroups, state.cases), [state.quoteGroups, state.cases]);
  const billOf = useCallback((c: Case) => billOfPure(c, state.quoteGroups, state.cases), [state.quoteGroups, state.cases]);
  const bills = useMemo(() => billsOf(state.cases, state.quoteGroups, state.cases), [state.cases, state.quoteGroups]);
  const billCustomer = useCallback((b: Bill) => state.customers.find((x) => x.id === b.customerId)!, [state.customers]);
  // 合併請款的報價組看整組的分期：任一期申請過就不再提醒
  const missingInvoiceFn = useCallback((c: Case) => missingInvoice({ ...c, periods: billOf(c).periods }, statusOf(c)), [statusOf, billOf]);
  // 可管理報價組、可代為寫入日期：有登記權限，且案件在自己的檢視範圍內
  const canEditCase = useCallback((id: string) => perms.casesEdit && visibleCases.some((c) => c.id === id), [perms.casesEdit, visibleCases]);

  // 報價組異動：先存快照再寫入；toast 附「復原」，復原整批還原並記一筆異動紀錄
  const quoteChange = (groupId: string, caseIds: string[], fn: (s: State) => State, msg: string, logEntry: Omit<AuditEntry, "id" | "time" | "actor">, tone: Toast["tone"] = "success") => {
    let snap: QuoteSnap | null = null;
    setState((s) => {
      snap = snapOf(s, groupId, caseIds);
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
    // 請款單位的分期與開票內容：合併請款寫到報價組，其餘寫到案件
    updateBill: (b: Pick<Bill, "key" | "g" | "c">, fn: (x: Pick<Bill, "periods" | "invoiceItem" | "invoiceNote">) => Partial<Pick<Bill, "periods" | "invoiceItem" | "invoiceNote">>) =>
      setState((s) => (b.g ? { ...s, quoteGroups: s.quoteGroups.map((g) => (g.id === b.key ? { ...g, ...fn(g) } : g)) } : { ...s, cases: s.cases.map((c) => (c.id === b.key ? { ...c, ...fn(c) } : c)) })),
    updateCase: (id: string, fn: (c: Case) => Case) =>
      setState((s) => ({ ...s, cases: s.cases.map((c) => (c.id === id ? fn(c) : c)) })),
    // 建立報價組：自訂名稱、勾選成員、填優惠後合計；整合後報價預設依原本報價比例分攤，可在視窗內改
    // 已屬於其他報價組的案件不加入（一筆案件只屬於一個報價組）
    createQuote: (g: Pick<QuoteGroup, "name" | "caseIds" | "total" | "alloc" | "note" | "quoteFile" | "billing" | "billTo">) => {
      const id = uid("qg");
      const caseIds = g.caseIds.filter((cid) => !groupOf(state.quoteGroups, cid));
      if (!caseIds.length) return;
      quoteChange(
        id,
        caseIds,
        (s) => putQuote(s, { ...g, id, caseIds, periods: [], invoiceItem: `${g.name} 輔導服務費`, invoiceNote: "", createdAt: nowStamp().slice(0, 10), createdBy: userId }),
        `已建立${QUOTE_GROUP_LABEL}「${g.name}」，共 ${caseIds.length} 筆案件`,
        { module: "案件", caseId: caseIds[0], refId: id, target: QUOTE_GROUP_LABEL, action: "建立報價組", after: `${g.name}：${caseIds.join("、")}・${BILLING_LABEL[g.billing]}` },
      );
      return id;
    },
    // 編輯報價組：名稱、成員、合計、分攤、備註、報價單連結一次存（異動紀錄保留每次變更）
    updateQuote: (groupId: string, patch: Partial<Pick<QuoteGroup, "name" | "caseIds" | "total" | "alloc" | "note" | "quoteFile" | "billing" | "billTo">>, what: string, before?: string, after?: string) => {
      const g = state.quoteGroups.find((x) => x.id === groupId);
      if (!g) return;
      const caseIds = patch.caseIds?.filter((cid) => g.caseIds.includes(cid) || !groupOf(state.quoteGroups, cid));
      quoteChange(
        groupId,
        caseIds ?? g.caseIds,
        (s) => {
          const cur = s.quoteGroups.find((x) => x.id === groupId);
          return cur ? putQuote(s, { ...cur, ...patch, ...(caseIds ? { caseIds } : {}) }) : s;
        },
        `已更新${QUOTE_GROUP_LABEL}「${patch.name ?? g.name}」${what === "報價組" ? "" : `的${what}`}`,
        { module: "案件", caseId: g.caseIds[0], refId: g.id, target: QUOTE_GROUP_LABEL, action: `修改${what}`, before: before || "—", after: after || "清除" },
      );
    },
    // 移出報價組：報價單是唯一依據，金額不能直接扣掉，要由使用者填新的優惠後合計、分攤與新版報價單
    // 移出後剩不到 2 筆時不能用這個動作，要走解散
    leaveQuote: (caseId: string, next: { total: number; alloc: Record<string, number>; quoteFile: QuoteGroup["quoteFile"]; reason: string }) => {
      const g = groupOf(state.quoteGroups, caseId);
      if (!g) return;
      const rest = g.caseIds.filter((id) => id !== caseId);
      if (rest.length < 2) return;
      // 合併請款：只屬於這個案件的期別跟著案件走；整組合開的發票不可分割，留在報價組
      quoteChange(
        g.id,
        [caseId],
        (s) => ({
          ...s,
          quoteGroups: s.quoteGroups.map((x) =>
            x.id === g.id
              ? { ...x, caseIds: rest, total: next.total, alloc: next.alloc, quoteFile: next.quoteFile, billTo: rest.some((id) => s.cases.find((c) => c.id === id)?.customerId === x.billTo) ? x.billTo : undefined, periods: x.periods.filter((p) => p.onlyCase !== caseId).map((p, i) => ({ ...p, n: i + 1 })) }
              : x,
          ),
          cases: s.cases.map((c) => (c.id === caseId && g.billing === "merged" ? { ...c, periods: g.periods.filter((p) => p.onlyCase === caseId).map((p, i) => ({ ...p, n: i + 1, onlyCase: undefined })) } : c)),
        }),
        `已將 ${caseLabel(caseId)} 移出「${g.name}」，合計依新報價單改為 ${money(next.total)}`,
        { module: "案件", caseId, refId: g.id, target: QUOTE_GROUP_LABEL, action: "移出報價組", before: `${g.name}・${money(g.total)}`, after: `${money(next.total)}・${next.quoteFile?.name ?? ""}・原因：${next.reason}` },
      );
    },
    // 解散報價組：成員案件都保留，合約總額改回各自的原本報價；必須寫原因
    removeQuote: (groupId: string, reason: string) => {
      const g = state.quoteGroups.find((x) => x.id === groupId);
      if (!g) return;
      quoteChange(
        groupId,
        g.caseIds,
        // 合併請款的分期先拆回各案件，再移除報價組
        (s) => {
          const cur = s.quoteGroups.find((x) => x.id === groupId);
          const t = cur ? putQuote(s, { ...cur, billing: "separate" }) : s;
          return { ...t, quoteGroups: t.quoteGroups.filter((x) => x.id !== groupId) };
        },
        `已解散${QUOTE_GROUP_LABEL}「${g.name}」，${g.caseIds.length} 筆案件改回各自的原本報價`,
        { module: "案件", caseId: g.caseIds[0], refId: g.id, target: QUOTE_GROUP_LABEL, action: "解散報價組", before: `${g.name}・${money(g.total)}`, after: `原因：${reason}` },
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
    totalOf,
    billOf,
    bills,
    billCustomer,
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
