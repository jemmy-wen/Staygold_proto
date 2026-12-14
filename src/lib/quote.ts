// 報價組：多筆案件包成一個 package 做整合報價（Stage 2 測試回饋，PRD v1.0 未定義）
// 成員地位相同、沒有主從：每筆案件照常列在案件列表、各自負責與綁 Drive。
// 請款預設整組合併：分期、發票、收款記在組上，同一期一張發票、一筆收款；也可改為各案件個別請款。
// 所有規則集中在這裡，畫面與通知只呼叫這些純函式。
import type { Case, Period, QuoteBilling, QuoteGroup } from "./types";
import { contractTotal, uid } from "./utils";

export const QUOTE_GROUP_LABEL = "報價組";
export const NOT_MEMBER_MSG = "你不是這個案件的成員，只能看到驗證項目、負責人與狀態";

export const groupOf = (groups: QuoteGroup[], caseId: string) => groups.find((g) => g.caseIds.includes(caseId));

// 組內案件，依加入順序
export const membersOf = (g: QuoteGroup, cases: Case[]) => g.caseIds.map((id) => cases.find((c) => c.id === id)).filter((c): c is Case => !!c);

// 原本報價：案件自己的特惠價合計（未稅）
export const origOf = (c: Case) => contractTotal(c);

// 依原本報價比例把合計分攤到各案件（整數，尾差給最後一筆）；原本報價都是 0 時平均分攤
export const proportionalAlloc = (total: number, members: Case[]): Record<string, number> => {
  if (!members.length) return {};
  const sum = members.reduce((n, c) => n + origOf(c), 0);
  const out: Record<string, number> = {};
  let used = 0;
  members.forEach((c, i) => {
    const v = i === members.length - 1 ? total - used : Math.round(sum ? (total * origOf(c)) / sum : total / members.length);
    out[c.id] = v;
    used += v;
  });
  return out;
};

// 整合後報價：在組內取分攤值（沒填時依比例估算）；不在組內就是原本報價
export const integratedOf = (c: Case, groups: QuoteGroup[], cases: Case[]) => {
  const g = groupOf(groups, c.id);
  if (!g) return origOf(c);
  return g.alloc[c.id] ?? proportionalAlloc(g.total, membersOf(g, cases))[c.id] ?? 0;
};

// 合約總額（未稅）：請款、分期、統計一律用這個
export const contractTotalOf = integratedOf;

// 分攤加總與合計的差額（正數＝還沒分完，負數＝分超過）
export const allocGap = (g: QuoteGroup, cases: Case[]) => g.total - membersOf(g, cases).reduce((n, c) => n + integratedOf(c, [g], cases), 0);

export type GroupDateKey = "proposalSent" | "signed";

// 組的日期：成員中最早的
export const groupDate = (g: QuoteGroup, cases: Case[], key: GroupDateKey) =>
  membersOf(g, cases)
    .map((c) => c.milestones[key])
    .filter((d): d is string => !!d)
    .sort()[0];

// 候選日期：本案該日期空白、同組有人已填時，提供最早的那筆讓人一鍵採用（不自動寫入）
export const dateCandidate = (c: Case, g: QuoteGroup | undefined, cases: Case[], key: GroupDateKey) => {
  if (!g || c.milestones[key]) return undefined;
  const from = membersOf(g, cases)
    .filter((x) => x.id !== c.id && x.milestones[key])
    .sort((a, b) => (a.milestones[key] ?? "").localeCompare(b.milestones[key] ?? ""))[0];
  return from && { date: from.milestones[key]!, fromCaseId: from.id };
};

export const BILLING_LABEL: Record<QuoteBilling, string> = { merged: "合併請款", separate: "個別請款" };

// 請款單位：一般案件是案件本身；合併請款的報價組整組是一個單位。
// 分期、開票、收款的畫面與統計都以請款單位為準，不直接讀 case.periods
export type Bill = {
  key: string; // 案件編號或報價組 id
  g?: QuoteGroup; // 合併請款的報價組才有
  c: Case; // 代表案件：用來開啟頁面
  cases: Case[];
  periods: Period[];
  total: number; // 未稅
  customerId: string;
  item: string;
  invoiceItem: string;
  invoiceNote: string;
};

// 報價組名稱常以客戶簡稱開頭，並列時不重複
export const withCustomer = (short: string, name: string) => (name.includes(short) ? name : `${short} ${name}`);

export const mergedOf = (groups: QuoteGroup[], caseId: string) => {
  const g = groupOf(groups, caseId);
  return g?.billing === "merged" ? g : undefined;
};

export const billOf = (c: Case, groups: QuoteGroup[], cases: Case[]): Bill => {
  const g = mergedOf(groups, c.id);
  if (!g)
    return { key: c.id, c, cases: [c], periods: c.periods, total: integratedOf(c, groups, cases), customerId: c.customerId, item: c.item, invoiceItem: c.invoiceItem, invoiceNote: c.invoiceNote };
  const members = membersOf(g, cases);
  return { key: g.id, g, c, cases: members, periods: g.periods, total: g.total, customerId: g.billTo ?? members[0].customerId, item: g.name, invoiceItem: g.invoiceItem, invoiceNote: g.invoiceNote };
};

// 一批案件對應的請款單位，同組只出現一次
export const billsOf = (list: Case[], groups: QuoteGroup[], cases: Case[]): Bill[] => {
  const seen = new Set<string>();
  return list.map((c) => billOf(c, groups, cases)).filter((b) => !seen.has(b.key) && !!seen.add(b.key));
};

// 一期金額分到各案件（整數，尾差給最後一筆）。onlyCase 的期別全部算在該案件；
// 其餘依「整合後報價 − 該案件單獨開出的部分」的比例，各期加總才會等於各案件的整合後報價
export const sharesOf = (b: Bill, p: Period, groups: QuoteGroup[], cases: Case[]): Record<string, number> => {
  if (!b.g) return { [b.c.id]: p.amount };
  if (p.onlyCase) return { [p.onlyCase]: p.amount };
  const weights = b.cases.map((c) => Math.max(0, integratedOf(c, groups, cases) - b.periods.reduce((n, x) => n + (x.onlyCase === c.id ? x.amount : 0), 0)));
  const sum = weights.reduce((n, w) => n + w, 0);
  const out: Record<string, number> = {};
  let used = 0;
  b.cases.forEach((c, i) => {
    const v = i === b.cases.length - 1 ? p.amount - used : Math.round(sum ? (p.amount * weights[i]) / sum : p.amount / b.cases.length);
    out[c.id] = v;
    used += v;
  });
  return out;
};

export const isIssued = (p: Period) => !!(p.requestedAt || p.invoiceNo);

const renumber = (list: Period[], total: number) => list.map((p, i) => ({ ...p, n: i + 1, pct: total ? Math.round((p.amount / total) * 100) : p.pct }));
const own = (c: Case, p: Period): Period => ({ ...p, id: uid("p"), onlyCase: c.id });

// 各案件的分期合成整組一份。已申請或開立的原樣保留並註明屬於哪個案件；
// 還沒申請的同一期加在一起，再等比調整到「合計 − 已申請或開立」
export const mergePeriods = (members: Case[], total: number): Period[] => {
  const issued = members.flatMap((c) => c.periods.filter(isIssued).map((p) => own(c, p)));
  const byN = new Map<number, Period>();
  members.forEach((c) =>
    c.periods.filter((p) => !isIssued(p)).forEach((p) => {
      const x = byN.get(p.n);
      byN.set(p.n, x ? { ...x, amount: x.amount + p.amount } : { id: uid("p"), n: p.n, pct: p.pct, amount: p.amount, trigger: p.trigger, customDate: p.customDate });
    }),
  );
  const plan = [...byN.values()].sort((a, b) => a.n - b.n);
  const left = Math.max(0, total - issued.reduce((n, p) => n + p.amount, 0));
  const sum = plan.reduce((n, p) => n + p.amount, 0);
  let used = 0;
  const scaled = plan.map((p, i) => {
    const amount = i === plan.length - 1 ? left - used : Math.round(sum ? (left * p.amount) / sum : left / plan.length);
    used += amount;
    return { ...p, amount };
  });
  return renumber([...issued, ...scaled], total);
};

// 加入已合併請款的組：只帶入該案件已申請或開立的期別，其餘照整組原本的分期
export const absorbPeriods = (g: QuoteGroup, added: Case[], total: number): Period[] =>
  g.periods.length ? renumber([...g.periods, ...added.flatMap((c) => c.periods.filter(isIssued).map((p) => own(c, p)))], total) : mergePeriods(added, total);

// 整組的分期拆回各案件：金額依比例分，發票號碼、日期、申請紀錄照樣保留
export const splitPeriods = (group: QuoteGroup, cases: Case[]): Record<string, Period[]> => {
  // 呼叫時請款方式可能已改為個別；拆分要以合併時的整組來算
  const g: QuoteGroup = { ...group, billing: "merged" };
  const b = billOf(membersOf(g, cases)[0], [g], cases);
  return Object.fromEntries(
    b.cases.map((c) => {
      const mine = g.periods.flatMap((p) => {
        const amount = sharesOf(b, p, [g], cases)[c.id];
        return amount === undefined ? [] : [{ ...p, id: uid("p"), amount, onlyCase: undefined }];
      });
      return [c.id, renumber(mine, integratedOf(c, [g], cases))];
    }),
  );
};
