import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronLeft } from "lucide-react";
import { useStore } from "../../lib/store";
import type { Case, QuoteGroup } from "../../lib/types";
import { STATUS_DOT, cn, fmtDate, money } from "../../lib/utils";
import { MAIN_LABEL, NOT_MEMBER_MSG, QUOTE_GROUP_LABEL, groupDate, membersOf } from "../../lib/quote";
import { Button, Checkbox, Field, Input, MenuItem, Modal, Popover, Select } from "../../components/ui";
import { NewCaseModal } from "./NewCaseModal";

// 案件頁首的報價組列：同一份報價的其他案件、回簽日、報價單連結與備註；細邊線一列，標記只用小圓點與文字色
export function QuoteGroupBar({ c, onJoin }: { c: Case; onJoin: () => void }) {
  const s = useStore();
  const g = s.quoteOf(c);
  const [view, setView] = useState<"menu" | "pickMain">("menu");
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const can = s.canEditCase(c.id);
  const [tree, setTreeState] = useState(() => {
    try {
      return localStorage.getItem("quote-tree-open") === "1";
    } catch {
      return false;
    }
  });
  const setTree = (v: boolean) => {
    setTreeState(v);
    try {
      localStorage.setItem("quote-tree-open", v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  if (!g) {
    // 續證案件：前案屬於某個報價組時提示，不自動成組
    const pg = c.previousCase ? s.quoteGroups.find((x) => x.caseIds.includes(c.previousCase!)) : undefined;
    if (!pg) return null;
    return (
      <p className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-500">
        <span className="size-1.5 rounded-full bg-ink-300" />
        前案與 {pg.caseIds.length - 1} 筆案件同一份報價
        {can && (
          <button onClick={onJoin} className="font-medium text-brand-700 hover:underline">
            加入{QUOTE_GROUP_LABEL}
          </button>
        )}
      </p>
    );
  }

  const members = membersOf(g, s.cases);
  const signed = groupDate(g, s.cases, "signed");
  const isMain = g.mainCaseId === c.id;
  const others = members.filter((x) => x.id !== c.id);

  return (
    <div className="mt-3 rounded-xl border border-ink-200 bg-white px-4 py-2.5 shadow-card">
      <div className="flex min-w-0 items-center gap-3 text-[12.5px]">
        <span className="shrink-0 font-medium text-ink-900">
          {QUOTE_GROUP_LABEL}・同一份報價 {g.caseIds.length} 筆案件
          {signed && <span className="font-normal text-ink-500">・{fmtDate(signed)} 回簽</span>}
        </span>
        <span className="h-3.5 w-px shrink-0 bg-ink-200" />
        {g.quoteFile ? (
          <a href={g.quoteFile.url} target="_blank" rel="noreferrer" className="flex min-w-0 shrink items-center gap-1 text-ink-700 hover:text-ink-900 hover:underline" title={g.quoteFile.name}>
            <span className="shrink-0 text-ink-500">報價單</span>
            <span className="truncate">{g.quoteFile.name}</span>
            <ArrowUpRight className="size-3.5 shrink-0 text-ink-400" />
          </a>
        ) : can ? (
          <button onClick={() => setEditing(true)} className="shrink-0 text-ink-500 hover:text-ink-900">
            ＋ 報價單連結
          </button>
        ) : (
          <span className="shrink-0 text-ink-400">尚未設定報價單連結</span>
        )}
        {g.note && !tree && <span className="min-w-0 flex-1 truncate text-ink-500" title={g.note}>{g.note}</span>}
        {(!g.note || tree) && <span className="flex-1" />}
        <button onClick={() => setTree(!tree)} className="-mr-1 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12.5px] text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900">
          {tree ? "收合" : "展開關係圖"}
          <ChevronDown className={cn("size-3.5 text-ink-400 transition-transform", tree && "rotate-180")} />
        </button>
        {can && (
          <Popover
            align="right"
            width={260}
            onOpenChange={(o) => !o && setView("menu")}
            trigger={({ toggle, open }) => (
              <button onClick={toggle} className={cn("-mr-1.5 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12.5px] text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900", open && "bg-ink-100")}>
                管理{QUOTE_GROUP_LABEL}
                <ChevronDown className="size-3.5 text-ink-400" />
              </button>
            )}
          >
            {(close) =>
              view === "pickMain" ? (
                <div>
                  <button onClick={() => setView("menu")} className="flex w-full items-center gap-1 rounded-lg px-2 py-1.5 text-left text-[12px] text-ink-500 hover:bg-ink-50">
                    <ChevronLeft className="size-3.5" />
                    改由哪一筆當{MAIN_LABEL}？
                  </button>
                  <p className="px-2.5 pb-1.5 text-[11.5px] text-ink-400">分期、品名與發票備註會一起搬過去，本案再移出</p>
                  {others.map((x) => (
                    <MenuItem
                      key={x.id}
                      hint={s.memberOf(x.owner)?.nickname ?? s.memberOf(x.owner)?.name}
                      onClick={() => {
                        s.leaveQuote(c.id, x.id);
                        setView("menu");
                        close();
                      }}
                    >
                      {x.item}
                    </MenuItem>
                  ))}
                </div>
              ) : (
                <>
                  {s.perms.casesCreate && (
                    <MenuItem onClick={() => (setCreating(true), close())}>同報價新增案件</MenuItem>
                  )}
                  <MenuItem onClick={() => (setAdding(true), close())}>加入既有案件</MenuItem>
                  {!isMain && <MenuItem onClick={() => (s.setQuoteMain(g.id, c.id), close())}>設為{MAIN_LABEL}</MenuItem>}
                  <MenuItem onClick={() => (setEditing(true), close())}>編輯報價單連結與備註</MenuItem>
                  <div className="my-1 h-px bg-ink-100" />
                  <MenuItem
                    danger
                    onClick={() => {
                      if (isMain && others.length) return setView("pickMain");
                      s.leaveQuote(c.id);
                      close();
                    }}
                  >
                    移出本案
                  </MenuItem>
                </>
              )
            }
          </Popover>
        )}
      </div>
      {tree ? (
        <QuoteTree c={c} members={members} signed={signed} />
      ) : (
        <div className="mt-2.5 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(members.length, 4)}, minmax(0, 1fr))` }}>
          {members.map((x) => (
            <MemberCard key={x.id} x={x} c={c} mainId={g.mainCaseId} />
          ))}
        </div>
      )}
      {adding && <QuoteJoinModal c={c} onClose={() => setAdding(false)} />}
      {editing && <QuoteEditModal groupId={g.id} onClose={() => setEditing(false)} />}
      {creating && <NewCaseModal open onClose={() => setCreating(false)} preset={{ quoteWith: c.id }} />}
    </div>
  );
}

// 報價組的一筆案件：獨立的小卡（圓點＝狀態、標題＝驗證項目、灰字＝負責人・狀態）；
// 本案用品牌色邊框，非成員的案件用虛線框、只顯示項目／負責人／狀態，點了提示無權限
function MemberCard({ x, c, mainId, detail }: { x: Case; c: Case; mainId: string; detail?: boolean }) {
  const s = useStore();
  const visible = s.visibleCases.some((v) => v.id === x.id);
  const self = x.id === c.id;
  const owner = s.memberOf(x.owner);
  const st = s.statusOf(x);
  const xcu = s.customerOf(x);
  const cu = s.customerOf(c);
  const extra = [
    xcu.id !== cu.id ? `${xcu.short}${x.site ? ` ${x.site}` : ""}` : x.site && x.site !== c.site ? x.site : "",
    x.year !== c.year ? `${x.year} 年度` : "",
  ].filter(Boolean);
  return (
    <button
      onClick={() => (self ? undefined : visible ? s.go({ page: "case", id: x.id }) : s.toast(NOT_MEMBER_MSG, "info"))}
      title={visible ? x.id : NOT_MEMBER_MSG}
      className={cn(
        "group block w-full min-w-0 rounded-lg border bg-white px-3 py-2 text-left transition-colors",
        self ? "cursor-default border-brand-600 ring-1 ring-brand-600" : visible ? "border-ink-200 hover:border-ink-400" : "border-dashed border-ink-300",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <span className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[st])} />
        <span className={cn("truncate font-medium", visible ? "text-ink-900" : "text-ink-500", !self && visible && "group-hover:underline")}>{x.item}</span>
        {extra.length > 0 && <span className="shrink-0 text-[12px] text-ink-400">（{extra.join("・")}）</span>}
        <span className="flex-1" />
        <span className="shrink-0 text-[11.5px]">
          {x.id === mainId && <span className="font-medium text-brand-700">{MAIN_LABEL}</span>}
          {self && <span className="text-ink-500">{x.id === mainId ? "・" : ""}本案</span>}
        </span>
      </div>
      <div className={cn("mt-0.5 truncate pl-3.5 text-[12px]", visible ? "text-ink-500" : "text-ink-400")}>
        {owner?.nickname ?? owner?.name}・{st}
        {!visible && "・非成員"}
      </div>
      {detail && visible && (
        <div className="mt-0.5 flex min-w-0 gap-2 pl-3.5 text-[11.5px] text-ink-400">
          <span className="shrink-0 tabular-nums">{x.id}</span>
          <span className="truncate">Drive：{x.folder?.name ?? "未綁定資料夾"}</span>
        </div>
      )}
    </button>
  );
}

// 展開後的關係圖：左邊是報價單（合約、金額跟著它），連接線分出右邊各筆案件（工作跟著案件）
function QuoteTree({ c, members, signed }: { c: Case; members: Case[]; signed?: string }) {
  const s = useStore();
  const g = s.quoteOf(c) as QuoteGroup;
  const n = members.length;
  return (
    <div className="mt-3 flex items-center pb-1">
      <div className="w-[260px] shrink-0 rounded-lg border border-ink-300 bg-white px-3.5 py-3">
        <p className="text-[11.5px] text-ink-500">報價單</p>
        <p className="mt-0.5 break-all text-[13px] font-medium leading-snug text-ink-900">{g.quoteFile?.name ?? "尚未設定報價單連結"}</p>
        <dl className="mt-2 space-y-0.5 text-[12px]">
          <div className="flex gap-2">
            <dt className="w-[72px] shrink-0 text-ink-400">回簽</dt>
            <dd className="text-ink-700">{signed ? fmtDate(signed) : "—"}</dd>
          </div>
          {s.perms.financeAmounts && (
            <div className="flex gap-2">
              <dt className="w-[72px] shrink-0 text-ink-400">優惠後合計</dt>
              <dd className="tabular-nums text-ink-700">{money(g.total)}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="w-[72px] shrink-0 text-ink-400">請款</dt>
            <dd className="text-ink-700">由{MAIN_LABEL}統一</dd>
          </div>
        </dl>
        {g.note && <p className="mt-2 border-t border-ink-100 pt-2 text-[12px] leading-relaxed text-ink-500">{g.note}</p>}
      </div>
      <div className="h-px w-5 shrink-0 bg-ink-300" />
      <div className="min-w-0 flex-1">
        {members.map((x, i) => (
          <div key={x.id} className="relative py-1 pl-5">
            {n > 1 && (
              <span className={cn("absolute left-0 w-px bg-ink-300", i === 0 ? "bottom-0 top-1/2" : i === n - 1 ? "top-0 h-1/2" : "inset-y-0")} />
            )}
            <span className="absolute left-0 top-1/2 h-px w-5 bg-ink-300" />
            <div className="max-w-[520px]">
              <MemberCard x={x} c={c} mainId={g.mainCaseId} detail />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// 與其他案件同一份報價：
// 本案沒有組時，選另一筆案件：對方已在組內就加入那一組；對方沒有組就以本案為主案件建組（從填總額的那筆發起，合計自動帶入）
// 本案已有組時，選一筆不在任何組的案件加入本組；已屬於其他組的案件標示且不可選（兩組合併不做）
export function QuoteJoinModal({ c, onClose }: { c: Case; onClose: () => void }) {
  const s = useStore();
  const g = s.quoteOf(c);
  const [pick, setPick] = useState("");
  const [all, setAll] = useState(false);
  const options = useMemo(() => {
    const group = new Set(s.relations.filter((r) => r.type === "集團" && (r.from === c.customerId || r.to === c.customerId)).flatMap((r) => [r.from, r.to]));
    return s.visibleCases
      .filter((x) => x.id !== c.id && !g?.caseIds.includes(x.id))
      .filter((x) => all || x.customerId === c.customerId || group.has(x.customerId))
      .sort((a, b) => Number(b.customerId === c.customerId) - Number(a.customerId === c.customerId) || b.year.localeCompare(a.year) || a.id.localeCompare(b.id))
      .map((x) => {
        const xg = s.quoteOf(x);
        return {
          value: x.id,
          label: `${x.id}・${x.item}`,
          hint: xg ? (g ? `已在其他${QUOTE_GROUP_LABEL}` : `${QUOTE_GROUP_LABEL}・${xg.caseIds.length} 件`) : s.statusOf(x),
          disabled: !!g && !!xg,
        };
      });
  }, [s.visibleCases, s.relations, c, g, all, s]);
  const target = s.cases.find((x) => x.id === pick);
  const tg = target && s.quoteOf(target);
  const save = () => {
    if (!target) return;
    if (g) s.joinQuote(target.id, c.id);
    else if (tg) s.joinQuote(c.id, target.id);
    else s.joinQuote(target.id, c.id);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title={g ? "加入既有案件" : "與其他案件同一份報價"}
      desc={g ? `選一筆案件加入本案的${QUOTE_GROUP_LABEL}` : "選同一份報價單的另一筆案件"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="dark" disabled={!target} onClick={save}>
            加入
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Select value={pick} onChange={setPick} placeholder="選擇案件" options={options} />
        <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-ink-600">
          <Checkbox checked={all} onChange={setAll} />
          顯示其他客戶的案件
        </label>
        <p className="text-[12.5px] leading-relaxed text-ink-500">
          {g
            ? `加入後，金額併入${MAIN_LABEL}的優惠後合計，審核進度與${MAIN_LABEL}相同；Drive 資料夾仍各自綁定。加錯可在提示中復原。`
            : tg
              ? `本案會加入 ${tg.mainCaseId} 的${QUOTE_GROUP_LABEL}，金額併入${MAIN_LABEL}。加錯可在提示中復原。`
              : `本案會成為${MAIN_LABEL}，優惠後合計先帶入本案目前的特惠價合計；分期與發票不用重登。加錯可在提示中復原。`}
        </p>
      </div>
    </Modal>
  );
}

// 編輯報價單連結與備註：報價改版時直接改連結與備註，異動紀錄保留每次變更
function QuoteEditModal({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const s = useStore();
  const g = s.quoteGroups.find((x) => x.id === groupId)!;
  const [url, setUrl] = useState(g.quoteFile?.url ?? "");
  const [name, setName] = useState(g.quoteFile?.name ?? "");
  const [note, setNote] = useState(g.note ?? "");
  const save = () => {
    const u = url.trim();
    const file = u ? { url: u, name: name.trim() || "報價單" } : undefined;
    const fileChanged = u !== (g.quoteFile?.url ?? "") || (file?.name ?? "") !== (g.quoteFile?.name ?? "");
    const noteChanged = note.trim() !== (g.note ?? "");
    if (fileChanged || noteChanged)
      s.updateQuote(
        g.id,
        { ...(fileChanged ? { quoteFile: file } : {}), ...(noteChanged ? { note: note.trim() || undefined } : {}) },
        fileChanged && noteChanged ? "報價單連結與備註" : fileChanged ? "報價單連結" : `${QUOTE_GROUP_LABEL}備註`,
        [fileChanged && g.quoteFile?.name, noteChanged && g.note].filter(Boolean).join("；"),
        [fileChanged && file?.name, noteChanged && note.trim()].filter(Boolean).join("；"),
      );
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title="報價單連結與備註"
      desc={`同一份報價的每筆案件都看得到`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="dark" onClick={save}>
            儲存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="報價單連結" hint="貼上 Drive 上的報價單（企劃書）檔案連結">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/file/d/…" />
        </Field>
        <Field label="顯示名稱">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：承穎印刷-企劃書-261002-signed" />
        </Field>
        <Field label="備註">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：三項合併報價，長期合作夥伴優惠" />
        </Field>
      </div>
    </Modal>
  );
}
