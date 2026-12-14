import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, Search, X } from "lucide-react";
import { useStore } from "../../lib/store";
import type { Case, QuoteBilling, QuoteGroup } from "../../lib/types";
import { STATUS_DOT, cn, money } from "../../lib/utils";
import { BILLING_LABEL, NOT_MEMBER_MSG, QUOTE_GROUP_LABEL, allocGap, integratedOf, isIssued, membersOf, origOf, proportionalAlloc, sharesOf } from "../../lib/quote";
import { Button, Card, Checkbox, Field, Input, MenuItem, Modal, Popover, Segmented, Select } from "../../components/ui";

import { seeQuoteMoney } from "../../components/finance";

type Store = ReturnType<typeof useStore>;

// 移出、解散會改變報價，只有看得到金額的人能處理；其他人點了提示原因
const guardMoney = (s: Store) => {
  if (seeQuoteMoney(s)) return true;
  s.toast(`移出或解散${QUOTE_GROUP_LABEL}會改變報價，需由有核價或財務權限的人處理`, "info");
  return false;
};

// 已開立或已申請開立的金額；合併請款時為本案在整組發票中占的部分
const billedOf = (s: Store, c: Case) => {
  const b = s.billOf(c);
  return b.periods.filter(isIssued).reduce((n, p) => n + (sharesOf(b, p, s.quoteGroups, s.cases)[c.id] ?? 0), 0);
};

// 報價組標籤：案件列表、看板、客戶頁共用；細邊框＋文字，不用色塊
export function QuoteTag({ g, className }: { g: QuoteGroup; className?: string }) {
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 rounded border border-ink-200 bg-white px-1.5 text-[11px] leading-[18px] text-ink-600", className)} title={`${QUOTE_GROUP_LABEL}：${g.name}`}>
      <span className="shrink-0 text-ink-400">{QUOTE_GROUP_LABEL}</span>
      <span className="truncate">{g.name}</span>
    </span>
  );
}

// 案件頁首：一列細邊框條。左邊是報價組名稱，中間是同組其他案件（各自一個小框，看得出是不同案件），右邊是報價單與管理
// 報價組只是把案件包在一起，沒有主從；每筆案件照常獨立運作
export function QuoteGroupBar({ c }: { c: Case }) {
  const s = useStore();
  const g = s.quoteOf(c);
  const [editing, setEditing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [dissolving, setDissolving] = useState(false);
  if (!g) return null;
  const can = s.perms.casesEdit;
  const others = membersOf(g, s.cases).filter((x) => x.id !== c.id);
  const note = seeQuoteMoney(s) ? g.note : undefined;
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-[12.5px]">
      <span className="flex min-w-0 shrink items-center gap-1.5" title={note ? `${g.name}\n${note}` : g.name}>
        <span className="shrink-0 text-ink-500">{QUOTE_GROUP_LABEL}</span>
        <span className="truncate font-medium text-ink-900">{g.name}</span>
      </span>
      <span className="h-3.5 w-px shrink-0 bg-ink-200" />
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="shrink-0 text-ink-500">同組另 {others.length} 筆</span>
        {others.map((x) => (
          <MemberChip key={x.id} x={x} c={c} />
        ))}
      </span>
      <span className="flex-1" />
      {g.quoteFile && (
        <a href={g.quoteFile.url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-0.5 text-ink-600 hover:text-ink-900 hover:underline" title={g.quoteFile.name}>
          報價單
          <ArrowUpRight className="size-3.5 text-ink-400" />
        </a>
      )}
      {can && (
        <Popover
          align="right"
          width={220}
          trigger={({ toggle, open }) => (
            <button onClick={toggle} className={cn("-mr-1.5 flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900", open && "bg-ink-100")}>
              管理
              <ChevronDown className="size-3.5 text-ink-400" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem onClick={() => (setEditing(true), close())}>編輯{QUOTE_GROUP_LABEL}</MenuItem>
              <MenuItem onClick={() => (s.go({ page: "cases", filter: { ids: g.caseIds, label: g.name } }), close())}>在案件列表查看</MenuItem>
              <div className="my-1 h-px bg-ink-100" />
              <MenuItem danger onClick={() => (guardMoney(s) && setLeaving(true), close())} hint={seeQuoteMoney(s) ? undefined : "需核價權限"}>
                本案移出{QUOTE_GROUP_LABEL}…
              </MenuItem>
              <MenuItem danger onClick={() => (guardMoney(s) && setDissolving(true), close())} hint={seeQuoteMoney(s) ? undefined : "需核價權限"}>
                解散{QUOTE_GROUP_LABEL}…
              </MenuItem>
            </>
          )}
        </Popover>
      )}
      {editing && <QuoteGroupModal group={g} onClose={() => setEditing(false)} />}
      {leaving && <QuoteLeaveModal g={g} caseId={c.id} onClose={() => setLeaving(false)} />}
      {dissolving && <QuoteDissolveModal g={g} onClose={() => setDissolving(false)} />}
    </div>
  );
}

// 同組的一筆案件：小框＋狀態圓點＋驗證項目＋負責人；不在自己範圍內的案件用虛線框，點了提示無權限
function MemberChip({ x, c }: { x: Case; c: Case }) {
  const s = useStore();
  const visible = s.visibleCases.some((v) => v.id === x.id);
  const owner = s.memberOf(x.owner);
  const st = s.statusOf(x);
  const xcu = s.customerOf(x);
  const extra = [xcu.id !== c.customerId ? `${xcu.short}${x.site ? ` ${x.site}` : ""}` : x.site && x.site !== c.site ? x.site : "", x.year !== c.year ? `${x.year} 年度` : ""].filter(Boolean);
  return (
    <button
      onClick={() => (visible ? s.go({ page: "case", id: x.id }) : s.toast(NOT_MEMBER_MSG, "info"))}
      title={visible ? `${x.id}・${st}` : NOT_MEMBER_MSG}
      className={cn("group flex max-w-[280px] items-center gap-1.5 rounded-md border bg-white px-2 py-0.5 transition-colors", visible ? "border-ink-200 hover:border-ink-400" : "border-dashed border-ink-300")}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[st])} />
      <span className={cn("truncate", visible ? "text-ink-900 group-hover:underline" : "text-ink-500")}>
        {x.item}
        {extra.length > 0 && <span className="text-ink-400">（{extra.join("・")}）</span>}
      </span>
      <span className="shrink-0 text-ink-400">{owner?.nickname ?? owner?.name}</span>
    </button>
  );
}

// 財務分頁的報價表：報價組內每筆案件的原本報價與整合後報價；本案以粗體標示
export function QuoteTable({ g, current }: { g: QuoteGroup; current: Case }) {
  const s = useStore();
  const [editing, setEditing] = useState(false);
  const members = membersOf(g, s.cases);
  const origSum = members.reduce((n, c) => n + origOf(c), 0);
  const gap = allocGap(g, s.cases);
  const pct = (a: number, b: number) => (b ? `${Math.round(((a - b) / b) * 100)}%` : "—");
  const thc = "border-b border-ink-200 bg-ink-25 px-3 py-2 text-[12px] font-medium text-ink-500";
  return (
    <Card
      title={
        <span className="flex min-w-0 items-center gap-2">
          {QUOTE_GROUP_LABEL}報價
          <span className="truncate text-[12.5px] font-normal text-ink-500">
            {g.name}・{BILLING_LABEL[g.billing]}
          </span>
        </span>
      }
      pad={false}
      action={
        <span className="flex items-center gap-3">
          {g.quoteFile && (
            <a href={g.quoteFile.url} target="_blank" rel="noreferrer" className="flex items-center gap-0.5 text-[12.5px] text-ink-600 hover:text-ink-900 hover:underline">
              報價單
              <ArrowUpRight className="size-3.5 text-ink-400" />
            </a>
          )}
          {s.perms.casesEdit && (
            <Button size="sm" onClick={() => setEditing(true)}>
              編輯{QUOTE_GROUP_LABEL}
            </Button>
          )}
        </span>
      }
    >
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead>
          <tr>
            <th className={cn(thc, "pl-5 text-left")}>案件</th>
            <th className={cn(thc, "text-left")}>負責人</th>
            <th className={cn(thc, "text-right")}>原本報價（未稅）</th>
            <th className={cn(thc, "text-right")}>整合後報價（未稅）</th>
            <th className={cn(thc, "pr-5 text-right")}>調整</th>
          </tr>
        </thead>
        <tbody>
          {members.map((c) => {
            const self = c.id === current.id;
            const after = integratedOf(c, [g], s.cases);
            return (
              <tr key={c.id} className={cn(self && "bg-ink-25/60")}>
                <td className="border-b border-ink-100 py-2 pl-5 pr-3">
                  <span className={cn("block", self ? "font-semibold text-ink-900" : "text-ink-800")}>
                    {c.item}
                    {self && <span className="ml-1.5 text-[11.5px] font-normal text-ink-500">本案</span>}
                  </span>
                  <span className="block font-mono text-[11px] text-ink-400">{c.id}</span>
                </td>
                <td className="border-b border-ink-100 px-3 py-2 text-ink-600">{s.memberOf(c.owner)?.nickname ?? s.memberOf(c.owner)?.name}</td>
                <td className="border-b border-ink-100 px-3 py-2 text-right tabular-nums text-ink-500">{money(origOf(c))}</td>
                <td className={cn("border-b border-ink-100 px-3 py-2 text-right tabular-nums", self ? "font-semibold text-ink-900" : "text-ink-800")}>{money(after)}</td>
                <td className="border-b border-ink-100 py-2 pl-3 pr-5 text-right text-[12.5px] tabular-nums text-ink-500">{pct(after, origOf(c))}</td>
              </tr>
            );
          })}
          <tr>
            <td className="py-2.5 pl-5 pr-3 font-semibold text-ink-900" colSpan={2}>
              合計
            </td>
            <td className="px-3 text-right tabular-nums text-ink-500">{money(origSum)}</td>
            <td className="px-3 text-right text-[14px] font-semibold tabular-nums text-ink-900">{money(g.total)}</td>
            <td className="pl-3 pr-5 text-right text-[12.5px] tabular-nums text-ink-500">{pct(g.total, origSum)}</td>
          </tr>
        </tbody>
      </table>
      {gap !== 0 && (
        <p className="border-t border-ink-100 px-5 py-2.5 text-[12.5px] text-amber-700">
          整合後報價加總與優惠後合計差 {money(Math.abs(gap))}（{gap > 0 ? "還沒分完" : "分超過"}），可在「編輯{QUOTE_GROUP_LABEL}」調整
        </p>
      )}
      {editing && <QuoteGroupModal group={g} onClose={() => setEditing(false)} />}
    </Card>
  );
}

// 加入報價組：選既有的報價組，或建立新的；下一步打開編輯視窗，本案已勾選
export function QuoteJoinModal({ c, onClose }: { c: Case; onClose: () => void }) {
  const s = useStore();
  const [pick, setPick] = useState("");
  const [next, setNext] = useState<null | { group?: QuoteGroup }>(null);
  const sameFirst = [...s.quoteGroups].sort((a, b) => Number(s.cases.some((x) => b.caseIds.includes(x.id) && x.customerId === c.customerId)) - Number(s.cases.some((x) => a.caseIds.includes(x.id) && x.customerId === c.customerId)));
  if (next) return <QuoteGroupModal group={next.group} preset={[c.id]} onClose={onClose} />;
  return (
    <Modal
      open
      onClose={onClose}
      width={480}
      title={`加入${QUOTE_GROUP_LABEL}`}
      desc="選一個既有的報價組，或建立新的報價組"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="dark" disabled={!pick} onClick={() => setNext({ group: s.quoteGroups.find((g) => g.id === pick) })}>
            下一步
          </Button>
        </>
      }
    >
      <Select
        value={pick}
        onChange={setPick}
        placeholder={`選擇${QUOTE_GROUP_LABEL}`}
        options={[{ value: "new", label: `＋ 建立新的${QUOTE_GROUP_LABEL}` }, ...sameFirst.map((g) => ({ value: g.id, label: g.name, hint: `${g.caseIds.length} 筆案件` }))]}
      />
    </Modal>
  );
}

// 建立／編輯報價組：命名、下拉勾選案件、優惠後合計、各案件的整合後報價、備註與報價單連結
// 整合後報價預設依原本報價比例分攤；手動改過其中一筆後，改合計不再自動重算，只提示差額
export function QuoteGroupModal({ group, preset = [], onClose }: { group?: QuoteGroup; preset?: string[]; onClose: () => void }) {
  const s = useStore();
  const money$ = seeQuoteMoney(s);
  const byId = (id: string) => s.cases.find((c) => c.id === id);
  const startIds = [...new Set([...(group?.caseIds ?? []), ...preset])];
  const startCases = startIds.map(byId).filter((c): c is Case => !!c);
  // 加入既有組的案件：整合後報價先帶原本報價、合計同步加上，可再調整
  const added = startCases.filter((c) => !group?.caseIds.includes(c.id));
  const startTotal = group ? group.total + added.reduce((n, c) => n + origOf(c), 0) : startCases.reduce((n, c) => n + origOf(c), 0);
  const startAlloc: Record<string, number> = group
    ? { ...Object.fromEntries(membersOf(group, s.cases).map((c) => [c.id, integratedOf(c, [group], s.cases)])), ...Object.fromEntries(added.map((c) => [c.id, origOf(c)])) }
    : Object.fromEntries(startCases.map((c) => [c.id, origOf(c)]));
  const firstCu = startCases[0] ? s.customerOf(startCases[0]) : undefined;
  const [name, setName] = useState(group?.name ?? (firstCu ? `${firstCu.short} ${startCases[0].year} 整合報價` : ""));
  const [ids, setIds] = useState<string[]>(startIds);
  const [total, setTotal] = useState(startTotal);
  const [alloc, setAlloc] = useState<Record<string, number>>(startAlloc);
  const [manual, setManual] = useState(false);
  const [note, setNote] = useState(group?.note ?? "");
  const [url, setUrl] = useState(group?.quoteFile?.url ?? "");
  const [fileName, setFileName] = useState(group?.quoteFile?.name ?? "");
  const [billing, setBilling] = useState<QuoteBilling>(group?.billing ?? "merged");
  const [billTo, setBillTo] = useState(group?.billTo ?? "");

  const members = ids.map(byId).filter((c): c is Case => !!c);
  const origSum = members.reduce((n, c) => n + origOf(c), 0);
  const allocSum = members.reduce((n, c) => n + (alloc[c.id] ?? 0), 0);
  const gap = total - allocSum;
  // 發票開給誰：成員分屬不同客戶時才需要選
  const payers = [...new Map(members.map((c) => [c.customerId, s.customerOf(c)])).values()];
  const payer = payers.find((x) => x.id === billTo)?.id ?? payers[0]?.id;
  // 已申請或開立的發票，改請款方式時怎麼處理
  const mergedNow = group?.billing === "merged";
  const issuedOwn = members.filter((c) => !(mergedNow && group.caseIds.includes(c.id))).reduce((n, c) => n + c.periods.filter(isIssued).length, 0);
  const issuedGroup = mergedNow ? group.periods.filter((p) => isIssued(p) && !p.onlyCase).length : 0;
  const realloc = (t: number, list: Case[]) => setAlloc(proportionalAlloc(t, list));
  // 原本就在組內的案件不能在這裡直接拿掉：移出要依新報價單重設合計，改走「移出報價組」
  const [leaveId, setLeaveId] = useState<string | null>(null);
  const toggle = (id: string) => {
    const c = byId(id);
    if (!c) return;
    if (group?.caseIds.includes(id)) {
      if (guardMoney(s)) setLeaveId(id);
      return;
    }
    if (ids.includes(id)) {
      const nextIds = ids.filter((x) => x !== id);
      const t = Math.max(0, total - (alloc[id] ?? 0));
      const { [id]: _drop, ...rest } = alloc;
      setIds(nextIds);
      setTotal(t);
      setAlloc(rest);
    } else {
      setIds([...ids, id]);
      setTotal(total + origOf(c));
      setAlloc({ ...alloc, [id]: origOf(c) });
    }
    if (!name && !ids.length) setName(`${s.customerOf(c).short} ${c.year} 整合報價`);
  };
  const setTotalInput = (v: number) => {
    setTotal(v);
    if (!manual) realloc(v, members);
  };

  if (leaveId && group) return <QuoteLeaveModal g={group} caseId={leaveId} onClose={onClose} />;

  const save = () => {
    const u = url.trim();
    const data = { name: name.trim(), caseIds: ids, total, alloc, note: note.trim() || undefined, quoteFile: u ? { url: u, name: fileName.trim() || "報價單" } : undefined, billing, billTo: billing === "merged" && payers.length > 1 ? payer : undefined };
    if (group) {
      const added = ids.filter((x) => !group.caseIds.includes(x));
      const parts = [added.length && `加入 ${added.length} 筆`, total !== group.total && `合計 ${money(group.total)} → ${money(total)}`, billing !== group.billing && `${BILLING_LABEL[group.billing]} → ${BILLING_LABEL[billing]}`].filter(Boolean).join("；");
      s.updateQuote(group.id, data, QUOTE_GROUP_LABEL, group.name, parts || data.name);
    } else s.createQuote(data);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title={group ? `編輯${QUOTE_GROUP_LABEL}` : `建立${QUOTE_GROUP_LABEL}`}
      desc="把整合報價的案件包在一起，開票與收款也算同一筆；每筆案件仍照常列在案件列表、各自負責"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="dark" disabled={!name.trim() || ids.length < 2} onClick={save}>
            {group ? "儲存" : "建立"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={`${QUOTE_GROUP_LABEL}名稱`} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：承穎印刷 2026 三項整合報價" />
        </Field>
        <Field label="案件" required hint="至少 2 筆；一筆案件只能屬於一個報價組。已選的案件列在下方表格">
          <CasePicker selected={ids} groupId={group?.id} onToggle={toggle} />
        </Field>

        {members.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-ink-200">
            <table className="w-full border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr className="bg-ink-25 text-[12px] text-ink-500">
                  <th className="border-b border-ink-200 px-3 py-2 text-left font-medium">案件</th>
                  <th className="border-b border-ink-200 px-3 py-2 text-left font-medium">負責人</th>
                  {money$ && <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">原本報價</th>}
                  {money$ && <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">整合後報價</th>}
                  <th className="w-9 border-b border-ink-200" />
                </tr>
              </thead>
              <tbody>
                {members.map((c) => (
                  <tr key={c.id}>
                    <td className="border-b border-ink-100 px-3 py-1.5">
                      <span className="block text-ink-900">
                        {s.customerOf(c).short}
                        {c.site ? ` ${c.site}` : ""}・{c.item}
                      </span>
                      <span className="block font-mono text-[11px] text-ink-400">{c.id}</span>
                    </td>
                    <td className="border-b border-ink-100 px-3 py-1.5 text-ink-600">{s.memberOf(c.owner)?.nickname ?? s.memberOf(c.owner)?.name}</td>
                    {money$ && <td className="border-b border-ink-100 px-3 py-1.5 text-right tabular-nums text-ink-500">{money(origOf(c))}</td>}
                    {money$ && (
                      <td className="border-b border-ink-100 px-3 py-1.5 text-right">
                        <input
                          type="number"
                          value={alloc[c.id] ?? 0}
                          onChange={(e) => (setManual(true), setAlloc({ ...alloc, [c.id]: Number(e.target.value) || 0 }))}
                          className="h-8 w-32 rounded-md border border-ink-200 px-2 text-right tabular-nums outline-none focus:border-brand-400"
                        />
                      </td>
                    )}
                    <td className="border-b border-ink-100 pr-2 text-right">
                      <button onClick={() => toggle(c.id)} title={group?.caseIds.includes(c.id) ? "移出報價組（需依新報價單重設合計）" : "取消勾選"} className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-800" aria-label="移出">
                        <X className="size-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {money$ && (
                  <tr>
                    <td className="px-3 py-2 font-semibold text-ink-900" colSpan={2}>
                      優惠後合計（未稅）
                    </td>
                    <td className="px-3 text-right tabular-nums text-ink-500">{money(origSum)}</td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" value={total || ""} onChange={(e) => setTotalInput(Number(e.target.value) || 0)} className="h-8 w-32 rounded-md border border-ink-300 px-2 text-right font-semibold tabular-nums outline-none focus:border-brand-400" />
                    </td>
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
            {money$ && (
              <div className="flex items-center gap-3 border-t border-ink-100 px-3 py-2 text-[12.5px]">
                {gap === 0 ? (
                  <span className="text-ink-500">整合後報價加總 {money(allocSum)}，與合計相符</span>
                ) : (
                  <span className="text-amber-700">
                    整合後報價加總 {money(allocSum)}，與合計差 {money(Math.abs(gap))}
                  </span>
                )}
                <button onClick={() => (setManual(false), realloc(total, members))} className="ml-auto font-medium text-brand-700 hover:underline">
                  依原本報價比例分攤
                </button>
              </div>
            )}
          </div>
        )}

        <div className="text-[13px]">
          <p className="mb-1.5 text-[12.5px] font-medium text-ink-700">請款方式</p>
          <Segmented
            value={billing}
            onChange={setBilling}
            items={[
              { value: "merged", label: BILLING_LABEL.merged },
              { value: "separate", label: BILLING_LABEL.separate },
            ]}
          />
          <p className="mt-1.5 text-[12.5px] text-ink-500">
            {billing === "merged" ? "整組共用一份分期，每期開一張發票、登記一次收款" : "每筆案件各自分期、開發票、登記收款"}
          </p>
          {billing === "merged" && issuedOwn > 0 && <p className="mt-1 text-[12.5px] text-amber-700">案件已各自申請或開立 {issuedOwn} 期，會原樣保留並註明屬於哪個案件；其餘分期合併</p>}
          {billing === "separate" && issuedGroup > 0 && <p className="mt-1 text-[12.5px] text-amber-700">已合併申請或開立 {issuedGroup} 期，會依金額比例拆到各案件，發票號碼與日期相同</p>}
        </div>
        {billing === "merged" && payers.length > 1 && (
          <Field label="發票開給" required hint="案件分屬不同客戶，合併開票只能開給其中一個">
            <Select value={payer ?? ""} onChange={setBillTo} options={payers.map((x) => ({ value: x.id, label: x.short, hint: x.invoiceTitle || "發票抬頭待補" }))} />
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="報價單連結">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/file/d/…" />
          </Field>
          <Field label="顯示名稱">
            <Input value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="例：承穎印刷-企劃書-261002-signed" />
          </Field>
        </div>
        {money$ && (
          <Field label="備註" hint="可寫原價與折扣；只有財務與核價權限的人看得到">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：三項整合報價，長期合作夥伴優惠" />
          </Field>
        )}
      </div>
    </Modal>
  );
}

// 案件選擇器：搜尋優先，案件上千筆也不會整串列出
// 預設範圍是「同客戶」（已選案件的客戶與集團關係客戶）；沒選任何案件前先列最近建立的案件
// 結果最多顯示 LIMIT 筆，超過時提示輸入更多關鍵字（正式系統由後端搜尋分頁）
const LIMIT = 30;
function CasePicker({ selected, groupId, onToggle }: { selected: string[]; groupId?: string; onToggle: (id: string) => void }) {
  const s = useStore();
  const [q, setQ] = useState("");
  const anchors = selected.map((id) => s.cases.find((c) => c.id === id)?.customerId).filter((x): x is string => !!x);
  const related = useMemo(() => {
    const set = new Set(anchors);
    s.relations.filter((r) => r.type === "集團" && (set.has(r.from) || set.has(r.to))).forEach((r) => (set.add(r.from), set.add(r.to)));
    return set;
  }, [anchors.join(","), s.relations]);
  // 範圍沒手動切過時自動決定：已選案件就看同客戶，還沒選就看全部
  const [picked, setScope] = useState<"near" | "all" | null>(null);
  const scope = picked ?? (anchors.length ? "near" : "all");
  const near = scope === "near" && related.size > 0;
  const k = q.trim().toLowerCase();
  const matched = useMemo(() => {
    const list = s.visibleCases.filter((x) => {
      if (near && !related.has(x.customerId)) return false;
      if (!k) return true;
      const cu = s.customerOf(x);
      return [x.id, cu.short, cu.name, x.item, x.site ?? ""].some((v) => v.toLowerCase().includes(k));
    });
    return list.sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }, [s, near, related, k, selected]);
  const shown = matched.slice(0, LIMIT);
  return (
    <div className="overflow-hidden rounded-lg border border-ink-200">
      <div className="flex items-center gap-2 border-b border-ink-100 p-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋客戶、廠區、驗證項目或案件編號" className="h-8 w-full rounded-md border border-ink-200 bg-ink-25 pl-8 pr-2 text-[12.5px] outline-none focus:border-brand-400 focus:bg-white" />
        </div>
        <Segmented
          size="sm"
          value={near ? "near" : "all"}
          onChange={(v) => setScope(v)}
          items={[
            { value: "near", label: "同客戶" },
            { value: "all", label: "全部客戶" },
          ]}
        />
      </div>
      <div className="max-h-[200px] overflow-y-auto py-1">
        {shown.length === 0 && <p className="px-3 py-4 text-center text-[12.5px] text-ink-400">{scope === "near" && !related.size ? "先選一筆案件，或切到「全部客戶」搜尋" : "找不到符合的案件"}</p>}
        {shown.map((x) => {
          const xg = s.quoteOf(x);
          const other = !!xg && xg.id !== groupId;
          const on = selected.includes(x.id);
          const cu = s.customerOf(x);
          return (
            <div key={x.id} role="checkbox" aria-checked={on} aria-disabled={other} onClick={() => !other && onToggle(x.id)} className={cn("flex items-center gap-2.5 px-3 py-1.5 text-[13px]", other ? "cursor-not-allowed text-ink-300" : "cursor-pointer hover:bg-ink-50")}>
              {other ? <span className="size-4 shrink-0 rounded-[5px] border border-ink-200 bg-ink-50" /> : <span className="pointer-events-none"><Checkbox checked={on} onChange={() => {}} /></span>}
              <span className="min-w-0 flex-1 truncate">
                {cu.short}
                {x.site ? ` ${x.site}` : ""}・{x.item}
              </span>
              <span className="shrink-0 text-[11.5px] text-ink-400">{other ? `已在「${xg!.name}」` : `${x.year}・${x.id}`}</span>
            </div>
          );
        })}
      </div>
      <p className="border-t border-ink-100 px-3 py-1.5 text-[11.5px] text-ink-400">
        {matched.length > LIMIT ? `符合 ${matched.length} 筆，只顯示前 ${LIMIT} 筆，請輸入更多關鍵字` : `符合 ${matched.length} 筆`}
        {selected.length > 0 && `・已選 ${selected.length} 筆`}
      </p>
    </div>
  );
}

// 金額輸入框（報價組視窗共用）
function MoneyInput({ value, onChange, strong, placeholder }: { value: number | ""; onChange: (v: number | "") => void; strong?: boolean; placeholder?: string }) {
  return (
    <input
      type="number"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value) || 0)}
      className={cn("h-8 w-32 rounded-md border px-2 text-right tabular-nums outline-none focus:border-brand-400", strong ? "border-ink-300 font-semibold" : "border-ink-200")}
    />
  );
}

// 一列「條件」：達成顯示實心圓點，未達成顯示空心圓點；不用色塊
function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-center gap-2", ok ? "text-ink-600" : "text-ink-500")}>
      <span className={cn("size-1.5 shrink-0 rounded-full", ok ? "bg-brand-500" : "border border-ink-400")} />
      {children}
    </li>
  );
}

// 移出報價組：報價單是唯一依據，系統不自動扣金額
// 必須：填新的優惠後合計（不預填）、整合後報價分攤到剛好等於合計、寫原因；報價單連結預帶原本的，可沿用
// 移出後只剩 1 筆時不成組，改走解散
export function QuoteLeaveModal({ g, caseId, onClose }: { g: QuoteGroup; caseId: string; onClose: () => void }) {
  const s = useStore();
  const leaving = s.cases.find((c) => c.id === caseId)!;
  const rest = membersOf(g, s.cases).filter((c) => c.id !== caseId);
  const [total, setTotal] = useState<number | "">("");
  const [alloc, setAlloc] = useState<Record<string, number | "">>({});
  const [manual, setManual] = useState(false);
  const [url, setUrl] = useState(g.quoteFile?.url ?? "");
  const [fileName, setFileName] = useState(g.quoteFile?.name ?? "");
  const [reason, setReason] = useState("");
  const [dissolve, setDissolve] = useState(false);
  if (dissolve) return <QuoteDissolveModal g={g} onClose={onClose} />;

  const before = integratedOf(leaving, [g], s.cases);
  const billed = billedOf(s, leaving);
  const allocSum = rest.reduce((n, c) => n + (Number(alloc[c.id]) || 0), 0);
  const tot = Number(total) || 0;
  const u = url.trim();
  const ok = { total: tot > 0, alloc: tot > 0 && rest.every((c) => alloc[c.id] !== "" && alloc[c.id] !== undefined) && allocSum === tot, reason: !!reason.trim() };
  const ready = ok.total && ok.alloc && ok.reason;
  const setTotalInput = (v: number | "") => {
    setTotal(v);
    if (!manual) setAlloc(v === "" ? {} : proportionalAlloc(v, rest));
  };
  const save = () => {
    s.leaveQuote(caseId, { total: tot, alloc: Object.fromEntries(rest.map((c) => [c.id, Number(alloc[c.id]) || 0])), quoteFile: u ? { url: u, name: fileName.trim() || "報價單" } : undefined, reason: reason.trim() });
    onClose();
  };

  if (rest.length < 2)
    return (
      <Modal
        open
        onClose={onClose}
        width={480}
        title={`移出${QUOTE_GROUP_LABEL}`}
        desc={`「${g.name}」只有 ${g.caseIds.length} 筆案件`}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button variant="danger" onClick={() => setDissolve(true)}>
              改為解散{QUOTE_GROUP_LABEL}…
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-700">移出 {caseLabelOf(s, leaving)} 後只剩 1 筆案件，無法成為報價組。要移出的話，請改為解散整個報價組，兩筆案件都改回各自的原本報價。</p>
      </Modal>
    );

  return (
    <Modal
      open
      onClose={onClose}
      width={640}
      title={`移出${QUOTE_GROUP_LABEL}`}
      desc={`把 ${caseLabelOf(s, leaving)} 移出「${g.name}」。報價單是唯一依據：剩下的案件要依報價單重新設定合計，系統不會直接扣掉金額`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="danger" disabled={!ready} onClick={save}>
            確認移出
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        <div className="rounded-lg border border-ink-200 px-3 py-2.5">
          <p className="font-medium text-ink-900">移出的案件</p>
          <p className="mt-1 text-ink-600">
            {caseLabelOf(s, leaving)}：整合後報價 <span className="tabular-nums">{money(before)}</span> → 改回原本報價 <span className="tabular-nums font-medium text-ink-900">{money(origOf(leaving))}</span>
          </p>
          {billed > 0 && (
            <p className="mt-1 text-amber-700">
              {g.billing === "merged"
                ? `已申請或開立的發票中，本案占 ${money(billed)}。整組合開的發票會留在報價組，移出後請調整分期，並和財務確認這筆金額怎麼處理`
                : `本案已開立或申請開立 ${money(billed)}（依整合後報價），移出後請到財務分頁調整分期`}
            </p>
          )}
        </div>

        <div className="overflow-hidden rounded-lg border border-ink-200">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr className="bg-ink-25 text-[12px] text-ink-500">
                <th className="border-b border-ink-200 px-3 py-2 text-left font-medium">留在報價組的案件</th>
                <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">原本報價</th>
                <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">目前整合後</th>
                <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">新的整合後報價</th>
              </tr>
            </thead>
            <tbody>
              {rest.map((c) => (
                <tr key={c.id}>
                  <td className="border-b border-ink-100 px-3 py-1.5">
                    <span className="block text-ink-900">{caseLabelOf(s, c)}</span>
                    <span className="block font-mono text-[11px] text-ink-400">{c.id}</span>
                  </td>
                  <td className="border-b border-ink-100 px-3 py-1.5 text-right tabular-nums text-ink-500">{money(origOf(c))}</td>
                  <td className="border-b border-ink-100 px-3 py-1.5 text-right tabular-nums text-ink-400 line-through decoration-ink-300">{money(integratedOf(c, [g], s.cases))}</td>
                  <td className="border-b border-ink-100 px-3 py-1.5 text-right">
                    <MoneyInput value={alloc[c.id] ?? ""} onChange={(v) => (setManual(true), setAlloc({ ...alloc, [c.id]: v }))} />
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2 font-semibold text-ink-900">新的優惠後合計（未稅）</td>
                <td className="px-3 text-right tabular-nums text-ink-500">{money(rest.reduce((n, c) => n + origOf(c), 0))}</td>
                <td className="px-3 text-right tabular-nums text-ink-400 line-through decoration-ink-300">{money(g.total)}</td>
                <td className="px-3 py-2 text-right">
                  <MoneyInput value={total} onChange={setTotalInput} strong placeholder="依新報價單填" />
                </td>
              </tr>
            </tbody>
          </table>
          <div className="flex items-center gap-3 border-t border-ink-100 px-3 py-2 text-[12.5px]">
            {tot > 0 && allocSum !== tot ? (
              <span className="text-amber-700">
                整合後報價加總 {money(allocSum)}，與合計差 {money(Math.abs(tot - allocSum))}，要分到剛好相符才能移出
              </span>
            ) : (
              <span className="text-ink-500">合計請照報價單填寫，不是原合計直接扣掉移出案件的金額</span>
            )}
            {tot > 0 && (
              <button onClick={() => (setManual(false), setAlloc(proportionalAlloc(tot, rest)))} className="ml-auto shrink-0 font-medium text-brand-700 hover:underline">
                依原本報價比例分攤
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="報價單連結" hint="可沿用原本的連結，有新版再換">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/file/d/…" />
          </Field>
          <Field label="顯示名稱">
            <Input value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="例：承穎印刷-企劃書-261120-v2" />
          </Field>
        </div>
        <Field label="移出原因" required hint="會寫進異動紀錄">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：客戶取消 ISO 14001，其餘兩項重新報價" />
        </Field>

        <ul className="space-y-1 text-[12.5px]">
          <Check ok={ok.total}>已填新的優惠後合計</Check>
          <Check ok={ok.alloc}>整合後報價加總等於合計</Check>
          <Check ok={ok.reason}>已填移出原因</Check>
        </ul>
      </div>
    </Modal>
  );
}

// 解散報價組：所有案件改回各自的原本報價
// 必須：寫原因、輸入報價組名稱確認；有案件已開立發票時，另外勾選確認會自行調整分期
export function QuoteDissolveModal({ g, onClose }: { g: QuoteGroup; onClose: () => void }) {
  const s = useStore();
  const members = membersOf(g, s.cases);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [ack, setAck] = useState(false);
  const billedAny = members.some((c) => billedOf(s, c) > 0);
  const origSum = members.reduce((n, c) => n + origOf(c), 0);
  const ready = !!reason.trim() && typed.trim() === g.name && (!billedAny || ack);
  return (
    <Modal
      open
      onClose={onClose}
      width={620}
      title={`解散${QUOTE_GROUP_LABEL}`}
      desc={`「${g.name}」的 ${members.length} 筆案件都會保留，但合約總額改回各自的原本報價，整合報價的優惠不再適用`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="danger" disabled={!ready} onClick={() => (s.removeQuote(g.id, reason.trim()), onClose())}>
            確認解散
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        <div className="overflow-hidden rounded-lg border border-ink-200">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr className="bg-ink-25 text-[12px] text-ink-500">
                <th className="border-b border-ink-200 px-3 py-2 text-left font-medium">案件</th>
                <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">整合後報價</th>
                <th className="border-b border-ink-200 px-3 py-2 text-right font-medium">解散後（原本報價）</th>
                <th className="border-b border-ink-200 whitespace-nowrap px-3 py-2 text-right font-medium">已開立／申請</th>
              </tr>
            </thead>
            <tbody>
              {members.map((c) => {
                const billed = billedOf(s, c);
                return (
                  <tr key={c.id}>
                    <td className="border-b border-ink-100 px-3 py-1.5">
                      <span className="block text-ink-900">{caseLabelOf(s, c)}</span>
                      <span className="block font-mono text-[11px] text-ink-400">{c.id}</span>
                    </td>
                    <td className="border-b border-ink-100 px-3 py-1.5 text-right tabular-nums text-ink-400 line-through decoration-ink-300">{money(integratedOf(c, [g], s.cases))}</td>
                    <td className="border-b border-ink-100 px-3 py-1.5 text-right font-medium tabular-nums text-ink-900">{money(origOf(c))}</td>
                    <td className={cn("border-b border-ink-100 px-3 py-1.5 text-right tabular-nums", billed ? "text-amber-700" : "text-ink-400")}>{billed ? money(billed) : "—"}</td>
                  </tr>
                );
              })}
              <tr>
                <td className="px-3 py-2 font-semibold text-ink-900">合計（未稅）</td>
                <td className="px-3 text-right tabular-nums text-ink-400 line-through decoration-ink-300">{money(g.total)}</td>
                <td className="px-3 text-right font-semibold tabular-nums text-ink-900">{money(origSum)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        {billedAny && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-200 px-3 py-2.5 text-amber-800">
            <span className="mt-0.5">
              <Checkbox checked={ack} onChange={setAck} />
            </span>
            <span>{g.billing === "merged" ? "已有合併申請或開立的發票，解散後會依比例拆到各案件，發票號碼相同。" : "有案件已依整合後報價開立或申請開立發票。"}解散後分期金額不會自動改成原本報價，我會到各案件的財務分頁調整，並和財務確認發票怎麼處理</span>
          </label>
        )}
        <Field label="解散原因" required hint="會寫進異動紀錄">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：客戶改為分開簽約" />
        </Field>
        <Field label={<>輸入報價組名稱「{g.name}」確認</>} required>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={g.name} />
        </Field>
      </div>
    </Modal>
  );
}

const caseLabelOf = (s: Store, c: Case) => `${s.customerOf(c).short}${c.site ? ` ${c.site}` : ""}・${c.item}`;
