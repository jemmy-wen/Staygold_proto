// 報價組：同一份報價單、客戶一次回簽的多筆案件（Stage 2 測試回饋，PRD v1.0 未定義）
// 依 PRD 3.1「一個案件 ＝ 一個客戶 × 一個輔導類別 × 一個稽核年度」，多項服務仍拆成多筆案件，
// 再以報價組互相連結：共用報價單、金額只算一次並歸主案件，分期與發票登記在主案件。
// 所有規則集中在這裡，畫面與通知只呼叫這些純函式。
import type { Case, CaseStatus, QuoteGroup } from "./types";
import { INVOICE_REMIND_FROM, STATUSES, contractTotal, missingInvoice, periodState, type InvoiceStatus, type PayStatus } from "./utils";

// 名稱待恆永確認（「報價組」或「主案件／關聯案件」），UI 文字一律從這裡取
export const QUOTE_GROUP_LABEL = "報價組";
export const MAIN_LABEL = "主案件";
export const MERGED_LABEL = "併入主案件";
export const NOT_MEMBER_MSG = "你不是這個案件的成員，只能看到驗證項目、負責人與狀態";

type StatusOf = (c: Case) => CaseStatus;

export const groupOf = (groups: QuoteGroup[], caseId: string) => groups.find((g) => g.caseIds.includes(caseId));

export const roleOf = (groups: QuoteGroup[], caseId: string): "main" | "member" | undefined => {
  const g = groupOf(groups, caseId);
  return g ? (g.mainCaseId === caseId ? "main" : "member") : undefined;
};

// 組內案件，主案件排第一，其餘依加入順序
export const membersOf = (g: QuoteGroup, cases: Case[]) => {
  const list = g.caseIds.map((id) => cases.find((c) => c.id === id)).filter((c): c is Case => !!c);
  return [...list.filter((c) => c.id === g.mainCaseId), ...list.filter((c) => c.id !== g.mainCaseId)];
};

// 合約總額（未稅）：主案件為組的優惠後合計；非主案件併入主案件，計 0；不在組內沿用本案特惠價
export const contractTotalOf = (c: Case, groups: QuoteGroup[]) => {
  const g = groupOf(groups, c.id);
  if (!g) return contractTotal(c);
  return g.mainCaseId === c.id ? g.total : 0;
};

// 帳務判斷用的狀態：組內（排除結案）最後面的狀態；全部結案時為 -1
export const billingStatusIndex = (g: QuoteGroup, cases: Case[], statusOf: StatusOf) =>
  Math.max(-1, ...membersOf(g, cases).map(statusOf).filter((st) => st !== "結案").map((st) => STATUSES.indexOf(st)));

// 決定「尚未申請發票」的那一筆：組內狀態最後面的案件（同狀態時主案件優先）
export const billingSourceOf = (g: QuoteGroup, cases: Case[], statusOf: StatusOf) => {
  const idx = billingStatusIndex(g, cases, statusOf);
  return membersOf(g, cases).find((c) => STATUSES.indexOf(statusOf(c)) === idx);
};

// 尚未申請發票：非主案件一律不提醒；主案件看同組最後面的狀態是否已到輔導中，且主案件沒有任何一期申請或開立
export const missingInvoiceOf = (c: Case, groups: QuoteGroup[], cases: Case[], statusOf: StatusOf) => {
  const g = groupOf(groups, c.id);
  if (!g) return missingInvoice(c, statusOf(c));
  if (g.mainCaseId !== c.id) return false;
  return billingStatusIndex(g, cases, statusOf) >= STATUSES.indexOf(INVOICE_REMIND_FROM) && !c.periods.some((p) => p.requestedAt || p.invoiceNo);
};

export type GroupDateKey = "proposalSent" | "signed";

// 組的日期：取主案件的值；主案件沒填時取成員中最早的
export const groupDate = (g: QuoteGroup, cases: Case[], key: GroupDateKey) => {
  const list = membersOf(g, cases);
  const main = list.find((c) => c.id === g.mainCaseId);
  if (main?.milestones[key]) return main.milestones[key];
  return list.map((c) => c.milestones[key]).filter((d): d is string => !!d).sort()[0];
};

// 候選日期：本案該日期空白、同組有人已填時，提供同組的日期讓人一鍵採用（不自動寫入）
export const dateCandidate = (c: Case, g: QuoteGroup | undefined, cases: Case[], key: GroupDateKey) => {
  if (!g || c.milestones[key]) return undefined;
  const others = membersOf(g, cases).filter((x) => x.id !== c.id && x.milestones[key]);
  if (!others.length) return undefined;
  const main = others.find((x) => x.id === g.mainCaseId);
  const from = main ?? [...others].sort((a, b) => (a.milestones[key] ?? "").localeCompare(b.milestones[key] ?? ""))[0];
  return { date: from.milestones[key]!, fromCaseId: from.id };
};

// 總覽去重：同一組算一件
export const unitKey = (c: Case, groups: QuoteGroup[]) => groupOf(groups, c.id)?.id ?? c.id;

// 主案件各期的發票與請款狀態摘要，給非主案件顯示整組進度
export type PeriodBrief = { n: number; pct: number; amount: number; invoice: InvoiceStatus; pay: PayStatus; invoiceDate?: string; paidDate?: string };
export const groupProgress = (g: QuoteGroup, cases: Case[], payDays: number): PeriodBrief[] => {
  const main = cases.find((c) => c.id === g.mainCaseId);
  return (main?.periods ?? []).map((p) => {
    const st = periodState(p, payDays);
    return { n: p.n, pct: p.pct, amount: p.amount, invoice: st.invoice, pay: st.pay, invoiceDate: p.invoiceDate, paidDate: p.paidDate };
  });
};

// 同組取證進度（第二期以哪個取證為準待恆永確認，系統不判斷，只列進度供參考）
export const certifiedCount = (g: QuoteGroup, cases: Case[]) => membersOf(g, cases).filter((c) => !!c.milestones.certified).length;

// 一期的狀態文字（不含金額）：「第 1 期已開立」「第 2 期未申請」
export const periodBriefText = (p: PeriodBrief) =>
  `第 ${p.n} 期${p.pay === "已收款" ? "已收款" : p.invoice === "已開立" ? "已開立" : p.invoice === "待開立" ? "已申請待開立" : "未申請"}`;
