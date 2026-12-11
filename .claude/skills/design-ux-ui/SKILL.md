---
name: design-ux-ui
description: |
  npp.sale UI/UX patterns. Use whenever editing /src/app/**, /src/components/**,
  Tailwind classes, print layouts, shadcn/ui primitives, or anything user-
  facing in this codebase. Keeps Pack3+ work visually + interactionally
  consistent with what's already shipped.
---

# npp.sale — UI/UX skill

This file is the source of truth for every UI decision in this repo.
When in doubt, follow what's here. When the spec contradicts what's
here, the spec wins for that one feature; this file should then be
amended in the same PR.

## 0. Stack you must use

| Concern | Tool | Notes |
|---|---|---|
| Components | shadcn/ui (`@/components/ui/*`) | Card, Table, Button, Input, Label, Badge, Dialog, Sheet, Select, Checkbox, Skeleton, Textarea, Tabs |
| Icons | `lucide-react` | Pre-imported set; don't add Heroicons / Phosphor |
| Layout | Tailwind utility classes | No new CSS files (except print rules in globals.css) |
| Forms | Plain `useState` + Supabase RPC. No react-hook-form / zod yet | Adopt only if a feature actually needs schema validation |
| Server data | Direct `createClient()` from `@/lib/supabase/client` | No SWR / TanStack Query wrappers in use |
| Currency | `formatCurrency(n)` from `@/lib/utils` | VND, dấu chấm hàng nghìn, no decimals |
| Date | `formatDate(d)` from `@/lib/utils` | vi-VN, Asia/Ho_Chi_Minh |
| Number → Vietnamese | `numberToVietnameseWords()` from `@/lib/utils/number-to-vn-words` | Phiếu thu, payslip |

## 1. Color tokens (semantic, never literal)

Use the role tokens. Hard-coded colors like `bg-blue-600` are reserved
for explicit "self-deliver / primary action" buttons (T-10) and one or
two highlight cases. Default to the semantic set:

> **Palette refresh (2026-07):** primary brightened to `#2563eb`
> (`--primary: 222 83% 53%`), base `--radius` bumped to `0.75rem`, and
> card/overlay shadows softened. Values still live in `globals.css` +
> `tailwind.config.ts` under the same token names — keep using the
> semantic tokens, don't re-hardcode the old navy `#003d9b`. Auth/hero
> surfaces use `.bg-gradient-primary` + `.bg-brand-mesh` + `shadow-brand`.

- `bg-card` / `border` — neutral container
- `bg-muted/30` / `bg-muted/40` — table headers, secondary surfaces
- `bg-primary` / `text-primary-foreground` — primary CTA
- `bg-secondary` — secondary CTA
- `bg-destructive` / `text-destructive` — delete, danger, overdue debt
- `text-muted-foreground` — tertiary/helper text
- Badge variants: `default | secondary | success | warning | danger`
- Warning banner (list capped, partial load failure, missing data):
  `rounded-xl border border-warning/40 bg-warning-container px-4 py-3 text-sm text-on-warning-container`
  (`#fffbeb` / `#78350f`, same tone as `bg-amber-50 … text-amber-900`). Error box: `bg-error-container text-on-error-container`.

Locked / picked rows use **amber** (`text-amber-600`, `border-amber-300`)
— never red. Red = hard error.

**A color class whose token isn't declared renders NOTHING — no build error, no warning** (19 warning banners had no
background until 11/12/2026). New token → declare it in `tailwind.config.ts` (or `@layer utilities` in `globals.css`);
classes only count where Tailwind scans (`content`: src/app, src/components, src/pages — NOT src/lib). Guard:
`tests/lop-mau-tailwind.test.ts` compiles the real config and fails on any color class in `src/` that produces no CSS.

## 2. Layout grammar

- **Page root:** `<div className="space-y-4">` for vertical rhythm.
- **Two-column page:** `grid gap-4 lg:grid-cols-3` with main `lg:col-span-2`
  + side rail. Side rail is `<aside className="space-y-4 lg:sticky lg:top-4 self-start">`
  for action panels.
- **Mobile:** assume mobile-first. Phone use cases for warehouse / sales
  are real users. Tap targets **≥ 44px** (WCAG 2.5.5 — 36px was the old
  number here and it is what produced 107 sub-44px targets on `/orders`
  alone). `lg:hidden` card lists for tables whose desktop view doesn't fit
  narrow screens — see §2b.
- **PageHeader** with `title`, `description`, `backHref` is the standard
  page header. Children = badges + secondary actions.

## 2b. Mobile — chrome, primitives, and the rules that produced them

Everything here comes from measuring the running app on a real phone
(iPhone UA, viewport 317×691, role `sales`), not from taste.

### Chrome heights live in ONE place

`globals.css` `:root` owns `--app-bar-h`, `--bottom-nav-h`,
`--action-bar-h`, `--safe-b`, `--safe-t`, `--content-pad-b`. Never write a
chrome height as a literal. Three files once held three different numbers
(88px, 7rem, 10rem) while the real nav was 103px, and the order form's
total bar sat under the nav — hiding the "Tạo đơn hàng" button.

Use the utilities, not arithmetic:

| Need | Class |
|---|---|
| Bottom padding under a fixed nav | `.pb-nav` |
| …plus a sticky action bar | `.pb-nav-action` |
| …when that bar holds an `h-14` button | `.pb-nav-action-tall` |
| Anchor a bar just above the nav | `.bottom-above-nav` |
| Anchor a bar just below the app bar | `.top-below-appbar` |
| Safe-area padding | `.pb-safe` / `.pt-safe` |
| 44px minimum hit area | `.tap` |
| Horizontal chip row | `.row-scroll` |

`viewport-fit=cover` in `layout.tsx` is load-bearing: without it every
`env(safe-area-inset-*)` returns 0 and all of the above silently
under-pad. Never set `maximumScale: 1` or `userScalable: false` — older
reps pinch-zoom to read price lists.

### Shared mobile primitives — use these, don't re-roll

| Component | Use for |
|---|---|
| `MobileFilterBar` | search + filter sheet on any list screen |
| `SegmentedScroller` | one scrolling chip row instead of wrapping chip grids |
| `MobileRecordCard` | list rows: title + **money** on line 1, badges line 2 |
| `LoadMore` | replaces arrow pagination on mobile |
| `QtyStepper` | any quantity field (44px, selects on focus) |
| `StickyActionBar` | the one primary action of a screen |
| `ProductPickerSheet` | picking from a long catalogue |
| `CollapsibleSection` | history/audit blocks — collapsed on mobile, always open on desktop |
| `SwipeToDelete` | removing a row from a scrolling list, without spending width on a button |
| `useUndoableRemove` | the 5-second undo any swipe-delete must have |
| `PodCaptureSheet` | signature + delivery photo when a stop is confirmed |

### Rules with a measured reason behind them

1. **Money goes on the first line of a card, right-aligned.** It is what
   reps scan for; buried in row four they read the whole card.
2. **Card actions live OUTSIDE the main tap area.** Inside, tapping the
   button also opens the record.
3. **Text inputs are `text-base` (16px).** iOS zooms the page on focus for
   anything smaller and does not zoom back out.
4. **Never `type="number"` for quantities or money.** iOS shows a keypad
   with `.` and `e`, and scrolling changes the value. Use
   `type="text" inputMode="numeric"`, or `MoneyInput` for money —
   `type="number"` also refuses to group thousands, so `12400000` is
   uncountable at a glance.
5. **`max` on an input does not stop typed input.** Validate in the submit
   handler AND disable the button with the reason in `title`.
6. **Sticky bars must carry `kb-hide`.** The virtual keyboard pushes
   bottom-fixed bars over the field being typed in. `dashboard-shell`
   sets `body.kb-open` from `useKeyboardOpen()`; detect with
   `visualViewport`, never `window.innerHeight` (unchanged on iOS).
7. **Selection mode beats per-row checkboxes.** A "Chọn" button or a
   500ms long-press; long-press timers belong in a `ref`, and must cancel
   on `touchmove` or scrolling triggers them.
8. **One chip row, not two.** Merge secondary status chips into the same
   `SegmentedScroller`; route by key.
9. **A hidden filter must still show its count.** Badge the filter button,
   otherwise hiding filters hides state.
10. **A deliberate `AbortError` is not an error.** A caller that cancels its
    own request (`.abortSignal()`, effect cleanup) gets `aborted` from
    `selectResilient` — return early rather than painting a red banner and
    blanking the list. **A timeout IS an error** (2026-10-22, products list
    on a phone: "AbortError: Fetch is aborted" was our own 10 s timer):
    `fetchCoHetGio` names it `AbortError` but `laHetGio` tells it apart —
    show `cauHetGio` text plus a "Thử lại" button, never a blank list.
11. **One-time hints are dismissible and remembered** (`localStorage`),
    initialised `false` and enabled in an effect — reading storage during
    the first render is a hydration mismatch.
12. **A screen has ONE primary action, and it is never destructive.**
    `/orders/[id]` derives it from `STATUS_FLOW` filtered by role, takes
    the first non-`cancelled` transition, and puts everything else —
    cancel, delete — behind a ⋮ menu. When a status has no forward
    transition but still has work (`completed` → xuất hoá đơn), the bar
    carries that instead of standing empty.
13. **Compress a repeated row to two lines; put the rest in a sheet.**
    Order lines went from ~250px to ~90px each by moving price / VAT /
    discount / note into a "Sửa dòng" sheet. Anything edited away from
    its default comes back as a chip — compressing must not *hide*.
14. **Swipe-to-delete needs an axis lock and an undo.** Decide horizontal
    vs vertical once, on the first move, then hold it; a list that scrolls
    will otherwise shed rows. Delete for real immediately and keep the
    item + index for 5s — a row left "pending deletion" in the array makes
    totals and stock warnings wrong for exactly that long.
15. **Collapse history, never actionable blocks.** Build it from state,
    not `<details>`: "closed on mobile, open on desktop" means fighting
    each browser's own hiding rule.
16. **Printing from a screen means wrapping the screen in `no-print`.**
    `@media print` only hides `aside, header, nav, .no-print` — the page
    body prints. And never invent a document number: `/receivables/collect`
    derives the receipt number from the `payments` row id because it does
    not create a `cash_receipts` row.
17. **A signature canvas needs `touch-none`, a DPR-scaled backing store,
    and a size measured after the sheet has opened.** Without
    `touch-action: none` a finger drag scrolls the page instead of
    drawing; without DPR scaling the stroke is aliased; measured during
    the sheet's slide-in, `getBoundingClientRect()` returns 0 and the
    canvas stays blank forever. Cap DPR at 2 — a signature lives in a
    Postgres `text` column.
18. **Shrink a camera photo before uploading it** (1280px long edge, JPEG
    0.7): straight off a phone it is 3–8MB, and the person uploading is
    standing at a customer's door on 3G. If shrinking throws, upload the
    original — slow beats losing the evidence.
19. **Proof-of-delivery is proof or it is a tick box.** Require at least a
    signature or a photo before "đã giao", disable with the reason, and
    write only the columns that actually have a value — `null` over last
    week's signature is evidence destroyed by a mis-tap. When a delivered
    row has no proof at all, say so on the card rather than showing
    nothing.

### Field capture (photo + GPS)

`CustomerPhotoCapture` and `PodCaptureSheet` share `prepareImage()` and the
same rules:

1. **Read the GPS the moment the block mounts**, not behind a button. The
   rep is standing in front of the shop; every extra tap is a reason to
   skip it.
2. **Never block the capture on the fix.** Location denied still has to
   save the photo — flag it as having no location instead, on screen *and
   burned into the image*, so a photo without proof does not look
   identical to one with it.
3. **One timestamp per capture.** Reuse the same `Date` for the burned-in
   caption and the `taken_at` column; calling `new Date()` twice leaves
   two values seconds apart and nobody can later say which is real.
4. **The burned caption is for humans; the columns are the data.** Do not
   invert that — text on a JPEG is not queryable and any phone app can
   edit it.
5. **Auto-pin the outlet from the first photo's fix, but only when it has
   no coordinates yet,** and only when the reported accuracy is good.
   Overwriting an existing pin silently relocates the shop.
6. **Cap the collection with declarative constraints, not a counting
   trigger.** `slot smallint CHECK (slot BETWEEN 1 AND 3)` plus a unique
   index on `(customer_id, slot)` cannot race; count-then-insert can.
   Refill the *lowest free* slot so deleting photo 2 reuses slot 2.

### Showing "who owns this record"

An outlet can be worked by several reps at once, each carrying a different
product range — so the answer to "who do I call" is a *list*, not one name.
`lib/customers/managers.ts` builds it from `customer_assignments` ×
`user_suppliers`; no new table was needed.

1. **Show every assignee, not just the primary.** Collapsing to one name
   answers a different question than the one being asked.
2. **Show what each of them sells** — the product range is the *reason*
   there are several names, and without it the list looks like duplicates.
3. **An empty scope is a gap, not "everything".** Migration 081 scopes a
   rep's product visibility to their `user_suppliers`, so a rep with none
   sees almost nothing. Label it "Chưa gán ngành hàng", never "all".
4. **Keep assignments to departed staff visible, flagged.** Hiding them
   makes the outlet look unassigned with no explanation; showing them lets
   a manager fix it.
5. **Adding a column must not redefine an existing filter.** The customer
   list now loads *all* assignments for the new column, but the "rep"
   filter still keys off `role = 'primary'` exactly as before.
6. **Sort Vietnamese names with `localeCompare(b, "vi")`.** Plain `<`
   orders by code point, which puts every capitalised name ahead of every
   lower-cased one — and field data has both.
7. **Adding a column to a list is not finished when the column renders.**
   `useListViewPrefs` persists the chosen columns per browser, and the
   saved list is a *closed set*: it filtered out unknown keys but never
   adopted newly-added ones, so the people most likely to want a new
   column — the ones who had customised their columns — were the only
   ones who never saw it. Store the catalog as `knownColumns` alongside
   the selection, so "new key" is distinguishable from "key the user
   switched off", and adopt only the former.

### Reminders that people don't switch off

1. **Group per person, not per record.** A rep with 80 new outlets gets
   one "12 outlets missing photos", not 80 notifications.
2. **Cool down and stamp it.** Store `*_reminder_sent_at` and skip rows
   reminded inside the window — and only stamp *after* the notification
   actually wrote, or a failed send buys another week of silence.
3. **A corrupt timestamp means "not reminded", never "reminded".** One
   bad cell must not silence a record forever.
4. **Send the reminder somewhere actionable.** The notification links to a
   worklist with a navigate button per row; without that the message is a
   complaint, not a task. Rows with no coordinates route by *address*, and
   say so.
5. **Records with nobody assigned can't be reminded** — count them
   separately in the run report instead of dropping them.

### Scheduled jobs on this project

The project runs on Vercel **Hobby**, which does not accept a schedule
more frequent than once a day. This was paid for: the first commit that
added `"schedule": "0 * * * *"` to `vercel.json` was the exact commit
Vercel stopped producing deployments — no commit in between, and **13
commits shipped to `main` with nothing deployed**. There was no failed
build to look at either; the deployment is rejected before a deployment
record exists, so the dashboard just looks quiet.

1. **Declare exactly one cron**, `/api/cron/daily`, at a daily schedule.
   `tests/cron-daily.test.ts` parses `vercel.json` and fails the build if
   any schedule fires more than once a day.
2. **The dispatcher calls the real route handlers**, it does not
   reimplement them — so each endpoint stays independently callable by
   hand for debugging, with no second copy to drift.
3. **Order jobs most-important first.** Hobby cuts the function off well
   before the `maxDuration` in the code; whatever is last is what gets
   lost. Heaviest job goes last, and it must be safe to skip a day.
4. **Every job is wrapped individually.** One failure must not take the
   others down, and a job skipped by schedule reports `skipped` with a
   reason rather than vanishing from the run report.
5. **Vercel cron fires on UTC; convert before reading a weekday.**
   `0 18 * * *` is 01:00 the *next day* in Vietnam, so a "Monday" job
   keyed off the UTC weekday runs on the wrong day. `lib/cron/schedule.ts`
   owns that conversion — no route recomputes the offset.

### Bulk import / export screens

Any screen that writes many rows from a file follows the same shape, and
`/finance/opening-balances` is the reference implementation:

1. **Export first, import the same shape back.** One `columnsFor(kind)`
   feeds both the export headers and the import header-matcher, so they
   cannot drift. Match columns by *normalised header name*, never by
   position — people reorder columns in Excel.
2. **Round-tripping an untouched export must produce zero writes.** If a
   blank cell exports as `0` and `0` means delete, re-importing the file
   you just downloaded wipes the book. There is a test for exactly this.
3. **Blank ≠ zero.** Blank is "don't touch this row" (you export 500
   customers and fill in 40); `0` is an explicit instruction, here "remove
   the opening balance".
4. **Refuse ambiguity instead of resolving it.** `12.5` in a VND column is
   either 125 or 12.5 depending on which convention the typist used —
   guessing is a 10× error in a money column, so the row becomes an error
   with the reason shown. Same for two customers matching one name.
5. **Preview with a plan fingerprint.** Show create / update / delete /
   unchanged / skip / error counts and a per-row before → after, then gate
   the write button on the user confirming *that* fingerprint. Re-picking
   the file changes the fingerprint and re-locks the button.
6. **Write row by row and collect failures with the Excel row number.**
   One bad row must not roll back 499 good ones, and "row 37" is what the
   user needs to fix it. Say plainly that there is no enclosing
   transaction, and make re-running the same file converge (a partial
   unique index turns the second run into updates, not duplicates).
7. **Excel dates need local-time extraction.** `toISOString()` on a date
   Excel gave you shifts a day in every positive offset, and Vietnam is
   UTC+7.
8. **Never silently truncate the fetch.** If the entity list hits its cap,
   the exported file is missing customers — say so on screen.

### Testing UI by reading source — the trap that keeps recurring

These packs are tested by asserting on the source text. Strip comments
first, or a comment that merely *mentions* a class name keeps the test
green after the class is deleted (four occurrences so far).

**Scan line by line; do not use a regex.** Two separate measurements say
why:

- A rule for `{/* … */}` must match through to `*/}`, so `interface X {`
  followed by a doc comment sends it hunting for the next `*/}` far
  below — 19,294 characters deleted, 39% of `handover/page.tsx`.
- Even a plain `/* … */` rule is wrong: `accept="image/*"` contains `/*`
  inside a string literal, which ate 815 characters of
  `pod-capture-sheet.tsx` — including the `capture="environment"` the
  test was asserting on.

Both times the swallowed region made assertions **pass**, because there
was nothing left to be wrong. Drop whole lines whose trimmed form starts
with `{/*`, `/*`, `*`, or `//`, tracking an in-block flag until a line
containing `*/`.

After writing an assertion, **break the production code and confirm the
test goes red.** Anchor on a string unique to the block under test — the
first `{inEdit ? (` in `/orders/[id]` belongs to the desktop table, and
bare `"Tổng đơn"` matches a toast 140 lines above the summary card.

**Counting occurrences is not the same as checking the thing.** Asserting
`h-[220px]` appears twice survived shrinking the signature canvas,
because the photo block contributed two matches of its own. Slice to the
element under test and read its value.

**When a mutation leaves the suite green, check the mutation applied
first.** Two of the mutations written for this pack never matched their
target string, which reads exactly like a test that has no teeth.

**A green mutation can also mean the code is dead.** Deleting the explicit
diacritic-stripping line from `normalizeHeader` changed nothing, because
the trailing `[^a-z0-9]` filter already dropped the marks — the line was
redundant, not untested. Removing it was the fix; the load-bearing parts
(`normalize("NFD")`, and the manual `đ` → `d`, which NFD does *not*
decompose) each now have a mutation that bites.

**An anchor that does not exist silently widens the slice.** Searching for
`DEFAULT_CUSTOMER_COLUMNS = ` when the source reads
`DEFAULT_CUSTOMER_COLUMNS: CustomerColumnKey[] = ` returns -1, the slice
then starts at the top of the file, and the assertion matched a *different*
array — staying green after the value was removed. Assert the anchor index
is `> 0` before slicing from it.

**Pick fixture values that can actually tell the two behaviours apart.**
A test for Vietnamese collation using "Ánh" vs "Đã" passes under plain
code-point comparison too, because those happen to order the same way. It
only bites once the fixture mixes case ("an nguyễn" vs "Bảo").

**A name assertion is not a behaviour assertion.** `toContain("customer_photos_delete")`
still passed after the policy was renamed `customer_photos_delete_disabled`
— the old name is a substring of the new one. Assert the whole statement
(`CREATE POLICY "x" ON storage.objects` … `FOR DELETE`). Better still,
assert the *invariant*: every `CREATE POLICY "X"` in a migration must have
a matching `policyname = 'X'` guard, or the second run dies on "already
exists".

**Window your slice to the statement, not to N characters.** Asserting
`WHERE opening_balance` within 200 chars of `uq_receivables_opening`
passed even after that clause was deleted — the window reached into the
*next* index definition, which still had one. Slice to the terminating
`;`.

## 3. Tables

- Always wrap in `<div className="overflow-x-auto rounded-xl border bg-card">`.
- Header rows: `bg-muted/30` + `text-xs uppercase text-muted-foreground`.
- Numeric cells: `text-right tabular-nums`.
- Currency cells: `text-right tabular-nums` + `formatCurrency(n)`.
- Hover state on clickable rows: `cursor-pointer hover:bg-muted/40`.
- Empty state: a single `<TableRow>` colspan-all with muted text, never
  blank. Drill-downs use `<Sheet side="right" className="sm:max-w-3xl">`.

## 4. Forms

- Use `<Label className="text-xs uppercase tracking-wider text-muted-foreground">`
  above every input.
- Number inputs: always `step="any"` + `min={0}` (or `min={pickedQty}`
  when locked).
- Currency input: existing `<MoneyInput>` if it covers the case; else
  `<Input type="number">` with helper text.
- **Tri-state selects** beat checkbox-with-extra-button when a value
  has 3 meanings (e.g. permissions: Theo vai trò / Cấp / Thu hồi).
- Save button states: idle / loading / disabled with reason in `title`.
  Disable + tooltip is more discoverable than hide.
- Dirty tracking: track pending edits in a separate Map; show a save
  button only on rows with pending changes.

## 5. Locks, badges, status

- Show lock state inline next to the locked field with a `<Lock>` icon
  + amber tint. Tooltip explains the reason ("Đã pick X — không thể
  giảm SL, đổi UOM…").
- Pessimistic edit lock (T-06): banner red `🔒 [Tên] đang sửa…`,
  inputs `disabled`, save button gated on `lock.state === 'mine'`.
- Status badges: use the lowercase enum string but display via a label
  map in vi-VN. Order and return statuses are the **same four** since
  workflow v2 (migration 119): `draft` (Nháp) → `submitted` (Phiếu tạm)
  → `completed` (Hoàn thành) / `cancelled` (Đã huỷ).
  ⚠ `confirmed`, `picking`, `delivering`, `delivered`, `pending_approval`
  and — on `returns` — `approved` / `rejected` / `pending` are **dead**.
  `chk_sales_orders_status_v2` and `chk_returns_status_v2` reject them,
  so a label map that still lists them is teaching a value the database
  will refuse.

## 6. Print

This codebase has 4 print modes, all toggled via
`html[data-print-mode="<key>"]` + a matching `.print-<key>-only`
section in `src/app/globals.css`:

| Mode | CSS class | Renders |
|---|---|---|
| (default) | `.print-only` | The main slip / per-order delivery slips |
| `driver-list` | `.print-driver-list-only` | A5 danh sách giao |
| `receipt-tt200` | `.print-receipt-tt200-only` | Phiếu thu mẫu 01-TT |
| `payslip` | `.print-payslip-only` | Per-user A5 phiếu lương |

Pattern for adding a new print mode:

```ts
const html = document.documentElement
html.setAttribute("data-print-mode", "<your-key>")
requestAnimationFrame(() => {
  window.print()
  setTimeout(() => html.removeAttribute("data-print-mode"), 200)
})
```

Add a CSS rule in globals.css inside the `@media print` block:

```css
html[data-print-mode="<your-key>"] .print-only { display: none !important; }
html[data-print-mode="<your-key>"] .print-<your-key>-only { display: block !important; }
```

Paper size is chosen in the **browser's print dialog** (owner 25/09/2026:
"chọn khổ nào thì tràn ra khổ đấy trên hộp thoại in"). Never set
`@page { size }` — it locks the dialog's paper selector. `<PrintButton>`
just opens the dialog (`moHopThoaiIn`). Layouts scale with the page via
`@media print and (min-width: 160mm)` (A4/Letter) and `(min-width: 250mm)`
(A3); the base block is A5 and must stay readable at 8pt Times New Roman
(`.a5-doc`) / 10.5pt (`.a4-doc`). Always write print rules as `html .class`.

UOM display on print: when `conversion_factor_snapshot > 1`, render
`{txQty} {unit_name} ({baseQty} {base_unit})` — e.g. "4 thùng (40 hộp)".

## 7. Vietnamese language conventions

- Currency: `formatCurrency(480000)` → `480.000` (no "đ" / "₫" suffix
  unless on a print slip where it's `VNĐ`).
- Quantities with units: `4 thùng`, `40 hộp`. Plural = singular in vi.
- Dates: dd/MM/yyyy (`formatDate`). Times: `HH:mm` 24-hour.
- Stage / status labels: define in a `labelXxx()` helper next to the
  enum, never hard-code in JSX.
- Action verbs short: "Lưu", "Huỷ", "Sửa", "Xoá", "Tiếp tục →",
  "Bàn giao lại", "Thu tiền". Avoid English mix.

## 8. Loading + empty states

- Loading: `<Skeleton className="h-X" />` (no spinners). Match the
  rendered area's height to avoid layout shift.
- Empty: card / table-row with muted text + the most useful next-action
  link ("Bấm Tính lại để khởi tạo dòng nhân sự."). Never blank.

## 9. Anti-patterns — **don't do these**

- ❌ Custom hex colors. Use semantic tokens.
- ❌ New CSS files. Tailwind only.
- ❌ Toast as the only error feedback when the form already has space
  for inline guidance. Use both: toast for one-off action result,
  inline for validation.
- ❌ `confirm()` for non-destructive actions. Use the existing
  `<ConfirmDialog>` only for delete / lock / void operations.
- ❌ Multi-paragraph comments above components. One short line max.
- ❌ Emoji icons in code (apart from the ones the spec explicitly uses
  for headers like "📄 IN PHIẾU XUẤT"). Use lucide-react.
- ❌ `any` types in event handlers. Type the row + use `as`.
- ❌ Re-rendering the entire page after a single-row edit. Locally
  patch state; reload only when relationships change (lines added/
  removed, status flipped).

## 10. Pre-flight checklist before claiming UI work done

For every UI change, verify in this order:

1. `npx tsc --noEmit` — clean.
2. `npx next lint --dir <touched-dir>` — clean (ignore the
   pre-existing `no-page-custom-font` warning in `src/app/layout.tsx`).
3. Mobile width 375px renders without horizontal scroll on the main
   content (use Chrome DevTools device toolbar).
4. Print preview at A5 portrait fits 1 page for the canonical case
   (e.g. 25-line order on phiếu giao).
5. Vietnamese diacritics render correctly (no UTF-8 issues in print).
6. Locked / readonly states are visually distinct from active.
7. Empty + loading + error states all designed (not just success).
8. The screen has at least one explicit "next action" — never a
   dead end.

## 11. When extending Pack3

- New tables: name `pack3_*` only if Pack3-specific. Otherwise use the
  established singular-noun pattern (`payroll_runs`, `entity_locks`).
- New views: prefix `v_*` (per existing convention).
- New migrations: next number after `054_*`. RLS = `public.user_org_id()`
  helper. Mutations via `SECURITY DEFINER` RPC when the trigger surface
  must be tight.
- New skill keys for permissions: add to the `PACK3_SPEC_GROUPS`
  catalog in `/settings/users/[id]/permissions` so the override is
  toggleable in UI, not just at SQL level.
- New print modes: use the `data-print-mode` pattern (section 6).
- New order statuses: add to `chk_sales_orders_status_v2` (migration 119)
  **and** the transition trigger `check_order_status_transition`, then
  update every label map. ⚠ The trigger is the part people forget: a
  value the CHECK allows but the trigger has no branch for can be
  inserted and never transitioned out of.
- New workflow stages (`sales_orders.current_workflow_stage`, a *separate*
  axis from `status` that drives the edit lock): add to the enum via
  migration + the `WorkflowStage` union in `lib/orders/edit-validator.ts`.
  Update label maps.
- The delivery-run flow (`/deliveries`, `/inventory/stock-out`,
  `/inventory/pending`) is **retired** as of P7 — hidden from every
  menu, write buttons locked via `LEGACY_FLOW_WRITES_LOCKED`
  (`src/lib/nav/legacy-flow.ts`), code deliberately NOT deleted because
  the data is chứng từ. Don't route new work through those screens, and
  don't "fix" the locks.

## 12. Files / locations cheat sheet

| Need | Where |
|---|---|
| Add a UI page | `src/app/(dashboard)/<feature>/page.tsx` |
| Add reusable component | `src/components/<feature>/<kebab>.tsx` |
| Add print component | `src/components/printing/<kebab>.tsx` |
| Add lib helper | `src/lib/<feature>/<kebab>.ts` |
| Add hook | `src/hooks/use-<kebab>.ts` |
| Add migration | `supabase/migrations/NNN_<snake>.sql` |
| Add type | `src/types/index.ts` (single barrel file) |
| Add print CSS rule | `src/app/globals.css` inside `@media print` block |
| Add labels map | inline next to the enum, function `labelXxx()` |
| Tweak status flow | `STATUS_FLOW` map in `/orders/[id]/page.tsx` |
