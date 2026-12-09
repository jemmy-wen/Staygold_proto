// 報價組：多筆案件包成一個 package 做整合報價（Stage 2 測試回饋，PRD v1.0 未定義）
// 成員地位相同、沒有主從：每筆案件照常列在案件列表、各自負責與綁 Drive、各自請款。
// 組只記：名稱、成員、優惠後合計，以及合計分攤到各案件的「整合後報價」。
// 所有規則集中在這裡，畫面與通知只呼叫這些純函式。
import type { Case, QuoteGroup } from "./types";
import { contractTotal } from "./utils";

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
