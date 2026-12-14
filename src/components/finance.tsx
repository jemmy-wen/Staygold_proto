import { useEffect, useState } from "react";
import { useStore, type Store } from "../lib/store";
import type { Change } from "./grid";
import type { Period } from "../lib/types";
import { sharesOf, type Bill } from "../lib/quote";
import { TODAY, fmtDate, money, tax, triggerLabel, withTax, type InvoiceStatus, type PayStatus } from "../lib/utils";
import { Badge, Button, Field, Input, Modal, Segmented } from "./ui";

export function InvoicePill({ v }: { v: InvoiceStatus }) {
  return <Badge tone={v === "待開立" ? "amber" : v === "已開立" ? "outline" : "gray"}>{v}</Badge>;
}
// 逾期：超過約定付款日仍未收款
export function PayPill({ v, overdue = 0 }: { v: PayStatus; overdue?: number }) {
  if (v === "—") return <span className="text-ink-300">—</span>;
  if (v === "已收款") return <Badge tone="green">已收款</Badge>;
  return <Badge tone={overdue > 0 ? "red" : "blue"}>{overdue > 0 ? `逾期 ${overdue} 天` : "待收款"}</Badge>;
}

// 報價組的金額：有財務金額或核價權限才看得到；外部顧問與一般成員只看得到自己案件的部分
export const seeQuoteMoney = (s: Store) => s.perms.financeAmounts || s.perms.reviewPrice;

// 異動紀錄的歸屬：合併請款記在報價組，同組每筆案件都看得到
export const billRef = (b: Bill) => ({ module: "財務" as const, caseId: b.c.id, refId: b.g?.id });
export const billName = (b: Bill) => (b.g ? `「${b.g.name}」` : b.c.id);

// 某一期裡指定案件占的金額
export const shareIn = (s: Store, b: Bill, p: Period, caseId: string) => sharesOf(b, p, s.quoteGroups, s.cases)[caseId] ?? 0;

// 合併前已由單一案件開出去的期別
export function OnlyCaseNote({ b, p }: { b: Bill; p: Period }) {
  if (!b.g || !p.onlyCase) return null;
  const c = b.cases.find((x) => x.id === p.onlyCase);
  return <span className="ml-1.5 text-[11.5px] font-normal text-ink-400">只含 {c ? `${c.item}${c.site ? `（${c.site}）` : ""}` : p.onlyCase}</span>;
}

export const PERIOD_FIELDS: Record<string, string> = { amount: "金額（未稅）", invoiceNo: "發票號碼", invoiceDate: "開立日期", dueDate: "約定付款日", paidDate: "收款日期" };

// 申請開票欄：已申請顯示日期與申請人；未申請且可申請時顯示按鈕
export function RequestCell({ b, p, onRequest }: { b: Bill; p: Period; onRequest?: () => void }) {
  const s = useStore();
  if (p.requestedAt) {
    const by = s.memberOf(p.requestedBy);
    return (
      <span className="truncate text-ink-600" title={p.requestNote}>
        {fmtDate(p.requestedAt).slice(5)}・{by?.nickname ?? by?.name ?? "—"}
      </span>
    );
  }
  if (p.invoiceNo || !onRequest || !canRequestInvoice(s, b)) return <span className="text-ink-300">—</span>;
  return (
    <Button size="sm" variant="outline" onClick={onRequest}>
      申請開立
    </Button>
  );
}

// 負責人、協作者，或可編輯全部案件的人可以申請開票；合併請款時，同組任一筆案件的負責人或協作者都可以
export const canRequestInvoice = (s: Store, b: Bill) =>
  s.perms.casesEdit && (s.perms.casesScope === "all" || b.cases.some((c) => c.owner === s.me.id || c.coOwners.includes(s.me.id)));

export function RequestInvoiceModal({ b, p, onClose }: { b: Bill; p: Period; onClose: () => void }) {
  const s = useStore();
  // 看不到整組金額的人只看得到自己案件占的部分，金額照分期設定送出
  const hideTotal = !!b.g && !seeQuoteMoney(s);
  const [amount, setAmount] = useState(String(p.amount));
  const [note, setNote] = useState("");
  const n = Number(amount) || 0;
  const send = () => {
    const before = { amount: p.amount, pct: p.pct };
    const total = b.total;
    const patch = { requestedAt: TODAY, requestedBy: s.me.id, requestNote: note.trim() || undefined, amount: n, pct: total ? Math.round((n / total) * 100) : p.pct };
    s.updateBill(b, (x) => ({ periods: x.periods.map((y) => (y.id === p.id ? { ...y, ...patch } : y)) }));
    s.log({ ...billRef(b), target: `第 ${p.n} 期發票`, action: "申請開立", after: `未稅 ${money(n)}${note.trim() ? `・${note.trim()}` : ""}` });
    s.toast(`已送出第 ${p.n} 期開票申請，財務會收到通知`, "success", {
      label: "復原",
      run: () => {
        s.updateBill(b, (x) => ({ periods: x.periods.map((y) => (y.id === p.id ? { ...y, ...before, requestedAt: undefined, requestedBy: undefined, requestNote: undefined } : y)) }));
        s.log({ ...billRef(b), target: `第 ${p.n} 期發票`, action: "取消開立申請" });
      },
    });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`申請開立第 ${p.n} 期發票`}
      desc={`${billName(b)}・預計開票時機：${triggerLabel(p)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="dark" disabled={n <= 0} onClick={send}>
            送出申請
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!hideTotal && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={b.g ? "本期整組金額（未稅）" : "本期金額（未稅）"} required>
              <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular-nums" autoFocus />
            </Field>
            <Field label="含稅">
              <Input value={n ? money(withTax(n)) : ""} disabled />
            </Field>
          </div>
        )}
        {b.g && (
          <p className="text-[12.5px] leading-relaxed text-ink-600">
            報價組合併請款，{b.cases.length} 筆案件開一張發票，申請一次即可。
            {hideTotal && <>本案占 <span className="tabular-nums">{money(shareIn(s, b, p, b.c.id))}</span>（未稅）。</>}
          </p>
        )}
        <Field label="給財務的備註">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：客戶要求本月開立、品名需加註廠區" />
        </Field>
        <p className="rounded-lg bg-ink-50 px-4 py-3 text-[12.5px] leading-relaxed text-ink-600">送出後通知財務；財務對照合約核對金額後登記開立。送錯可在提示中復原。</p>
      </div>
    </Modal>
  );
}

// 分期欄位的暫存變更寫回請款單位；列鍵為「案件編號或報價組 id:期別 id」。填了發票號碼而未填開立日期時，以儲存當日帶入
export function savePeriodChanges(s: Store, changes: Change[]) {
  const byRow = new Map<string, Change[]>();
  changes.forEach((ch) => byRow.set(ch.row, [...(byRow.get(ch.row) ?? []), ch]));
  byRow.forEach((list, key) => {
    const [billKey, periodId] = key.split(":");
    const b = s.bills.find((x) => x.key === billKey);
    if (!b) return;
    s.updateBill(b, (x) => ({
      periods: x.periods.map((y) => {
        if (y.id !== periodId) return y;
        const n: Period = { ...y };
        list.forEach((ch) => {
          if (ch.field === "amount") n.amount = Number(ch.value) || 0;
          else (n as Record<string, unknown>)[ch.field] = ch.value || undefined;
        });
        if (!n.invoiceNo) n.invoiceDate = n.dueDate = undefined;
        else if (!n.invoiceDate) n.invoiceDate = TODAY;
        return n;
      }),
    }));
    const p = b.periods.find((y) => y.id === periodId);
    list.forEach((ch) => s.log({ ...billRef(b), target: `第 ${p?.n} 期`, action: `修改${PERIOD_FIELDS[ch.field]}`, before: ch.original || "—", after: ch.value || "清除" }));
  });
  s.toast(`已儲存 ${changes.length} 項變更`);
}

export function InvoiceModal({ b, p, onClose }: { b: Bill; p: Period | null; onClose: () => void }) {
  const s = useStore();
  const cu = s.billCustomer(b);
  const [no, setNo] = useState("");
  const [date, setDate] = useState(TODAY);
  const [kind, setKind] = useState<"電子發票" | "紙本">("電子發票");
  const [title, setTitle] = useState(cu.invoiceTitle);
  const [taxId, setTaxId] = useState(cu.taxId);
  const [addr, setAddr] = useState(cu.invoiceAddress);
  useEffect(() => {
    setNo("");
    setTitle(cu.invoiceTitle);
    setTaxId(cu.taxId);
    setAddr(cu.invoiceAddress);
  }, [p?.id, cu]);
  if (!p) return null;
  const missing = !cu.invoiceTitle || !cu.taxId || !cu.invoiceAddress;
  return (
    <Modal
      open
      onClose={onClose}
      title={`登記第 ${p.n} 期發票已開立`}
      desc={`${billName(b)}・${p.pct}%・未稅 ${money(p.amount)}／含稅 ${money(withTax(p.amount))}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="dark"
            disabled={!no.trim() || !title || !taxId}
            onClick={() => {
              if (missing) {
                s.updateCustomer(cu.id, (x) => ({ ...x, invoiceTitle: title, taxId, invoiceAddress: addr }));
                s.log({ module: "客戶", target: cu.short, action: "補齊發票資訊", after: `${title}／${taxId}` });
              }
              s.updateBill(b, (x) => ({ periods: x.periods.map((y) => (y.id === p.id ? { ...y, invoiceNo: no.trim(), invoiceDate: date, invoiceKind: kind } : y)) }));
              s.log({ ...billRef(b), target: `第 ${p.n} 期發票`, action: "登記發票已開立", after: no.trim() });
              s.toast(`第 ${p.n} 期已登記開立`);
              onClose();
            }}
          >
            登記已開立
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-ink-200 bg-ink-25 p-4">
          <p className="text-[12.5px] font-semibold text-ink-800">{missing ? "發票資訊待補" : "發票資訊"}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="發票抬頭">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!missing} />
            </Field>
            <Field label="統一編號">
              <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} disabled={!missing} />
            </Field>
            <Field label="寄送地址" className="col-span-2">
              <Input value={addr} onChange={(e) => setAddr(e.target.value)} disabled={!missing} />
            </Field>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="發票號碼" required>
            <Input value={no} onChange={(e) => setNo(e.target.value.toUpperCase())} placeholder="例：QA-28104435" autoFocus />
          </Field>
          <Field label="開立日期">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="發票類型">
          <Segmented
            value={kind}
            onChange={setKind}
            items={[
              { value: "電子發票", label: "電子發票（寄 mail）" },
              { value: "紙本", label: "紙本" },
            ]}
          />
        </Field>
        {b.g && <InvoiceShares b={b} p={p} />}
        <div className="grid grid-cols-3 gap-3 rounded-lg bg-ink-50 px-4 py-3 text-[12.5px]">
          <div>
            <p className="text-ink-500">未稅</p>
            <p className="font-medium tabular-nums">{money(p.amount)}</p>
          </div>
          <div>
            <p className="text-ink-500">稅金 5%</p>
            <p className="font-medium tabular-nums">{money(tax(p.amount))}</p>
          </div>
          <div>
            <p className="text-ink-500">含稅</p>
            <p className="font-semibold tabular-nums">{money(withTax(p.amount))}</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// 一張合併發票裡，各案件占多少
function InvoiceShares({ b, p }: { b: Bill; p: Period }) {
  const s = useStore();
  const shares = sharesOf(b, p, s.quoteGroups, s.cases);
  return (
    <div>
      <p className="text-[12.5px] font-medium text-ink-700">這張發票包含</p>
      <ul className="mt-1.5 divide-y divide-ink-100 text-[12.5px]">
        {b.cases
          .filter((c) => shares[c.id] !== undefined)
          .map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 truncate text-ink-700">
                {c.item}
                {c.site ? `（${c.site}）` : ""}
              </span>
              <span className="shrink-0 tabular-nums text-ink-900">{money(shares[c.id])}</span>
            </li>
          ))}
      </ul>
    </div>
  );
}
