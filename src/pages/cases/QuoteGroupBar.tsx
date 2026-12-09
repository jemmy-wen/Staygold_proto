import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, Search, X } from "lucide-react";
import { useStore } from "../../lib/store";
import type { Case, QuoteGroup } from "../../lib/types";
import { STATUS_DOT, cn, money } from "../../lib/utils";
import { NOT_MEMBER_MSG, QUOTE_GROUP_LABEL, allocGap, integratedOf, membersOf, origOf, proportionalAlloc } from "../../lib/quote";
import { Button, Card, Checkbox, Field, Input, MenuItem, Modal, Popover, Segmented, Select } from "../../components/ui";

type Store = ReturnType<typeof useStore>;

// 報價組的金額與備註（備註常寫原價、折扣）：有財務金額或核價權限才看得到；外部顧問與一般成員看不到
export const seeQuoteMoney = (s: Store) => s.perms.financeAmounts || s.perms.reviewPrice;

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
              <MenuItem danger onClick={() => (s.leaveQuote(c.id), close())}>
                本案移出{QUOTE_GROUP_LABEL}
              </MenuItem>
              <MenuItem danger onClick={() => (s.removeQuote(g.id), close())}>
                解散{QUOTE_GROUP_LABEL}
              </MenuItem>
            </>
          )}
        </Popover>
      )}
      {editing && <QuoteGroupModal group={g} onClose={() => setEditing(false)} />}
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
          <span className="truncate text-[12.5px] font-normal text-ink-500">{g.name}</span>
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

  const members = ids.map(byId).filter((c): c is Case => !!c);
  const origSum = members.reduce((n, c) => n + origOf(c), 0);
  const allocSum = members.reduce((n, c) => n + (alloc[c.id] ?? 0), 0);
  const gap = total - allocSum;
  const realloc = (t: number, list: Case[]) => setAlloc(proportionalAlloc(t, list));
  const toggle = (id: string) => {
    const c = byId(id);
    if (!c) return;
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

  const save = () => {
    const u = url.trim();
    const data = { name: name.trim(), caseIds: ids, total, alloc, note: note.trim() || undefined, quoteFile: u ? { url: u, name: fileName.trim() || "報價單" } : undefined };
    if (group) {
      const added = ids.filter((x) => !group.caseIds.includes(x));
      const removed = group.caseIds.filter((x) => !ids.includes(x));
      const parts = [added.length && `加入 ${added.length} 筆`, removed.length && `移出 ${removed.length} 筆`, total !== group.total && `合計 ${money(group.total)} → ${money(total)}`].filter(Boolean).join("；");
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
      desc="把同一個 package 整合報價的案件包在一起；每筆案件仍照常列在案件列表、各自負責與請款"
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
                      <button onClick={() => toggle(c.id)} className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-800" aria-label="移出">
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
