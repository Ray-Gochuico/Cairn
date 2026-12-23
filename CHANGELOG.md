# Changelog

All notable changes to Cairn are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.7.3] - 2026-12-23

This release fixes figures Cairn saved or showed wrongly, among them
amounts typed into a box that showed 0, the cost of holdings imported from
a CSV, statement PDFs and their archived copies, the Monthly check-in, and
CSV imports that update saved items. Refunds now come off spending, and a
goal now grows at the rate of the accounts it links. This release adds no
database change. Updating from 1.5.0 or later changes no data; updating
from 1.4.0 or earlier changes how data is stored, so Cairn first keeps a
checked copy of your data, listed in Settings → Data as "Before update".
Nothing new leaves your machine: Cairn asks Yahoo for prices as before,
and now gives up on a request that gets no answer. Some earlier versions
saved figures wrongly; "If you used an earlier version" below says which,
and how to put them right.

### Fixed

**Statements and imports**

- **Each statement PDF dropped at the same time is reviewed and saved with
  its own rows.** Before, the second and later PDFs showed the first one's
  rows, and saving them saved those rows again.
- **An import saves each row once.** The statement review stays locked
  until its rows are saved and its PDF archived, and a CSV import cannot
  be skipped or closed while it saves. Before, a second click on Save
  saved every row twice, closing the review while it archived skipped the
  next PDF, and a CSV file skipped while it was saving was saved anyway
  and the file after it was dropped.
- **Archived statement PDFs are whole, and archiving works after Cairn
  restarts.** Before, every PDF archived to the folder set in Settings →
  Statements was written as an empty file, and after a restart Cairn did
  not archive at all. A folder that is slow to answer now holds the review
  for 10 seconds at most, then Cairn says "Still archiving the statement
  PDF. The import itself was saved."
- **Card statement PDFs are read more fully.** Cairn now reads a purchase
  whose date sits close to its description or a little above or below its
  line, and dates printed with the month's name. Before, such purchases
  were left out without a word.
- **Money back is saved as negative when the statement marks it** with CR,
  a minus sign or dash, a Credits column, or a section of payments and
  credits. Before, it was saved as spending or left out.
- **The merchant name no longer takes in other text from the page.** Page
  numbers, column headers, section titles, legends, exchange-rate lines,
  the post date and reference or account numbers no longer join it.
- **Each purchase gets the statement's own year.** Before, a later date on
  the first page, such as a promotional rate ending in 2028, moved every
  purchase by years.
- **A statement is read for the bank that sent it, and the reading that
  finds more rows is kept.** Before, a purchase that mentioned Chase, Citi
  or Discover picked that bank's reader, which could find fewer rows. The
  review names the bank in words; before, it showed a code such as BOA.
- **Statements imported with an earlier version are still recognised as
  copies** when you import them again.
- **Duplicate detection flags only the repeat.** When a charge is listed
  twice on one statement, the first line is ticked and only the second is
  flagged. Before, both were flagged and unticked, so Save left out both.
- **An employer match is never taken for a copy of a paycheck deferral.**
  Before, a match of the same amount as a saved deferral, on the same day
  and account, was flagged as a copy and skipped.
- **Importing a CSV again changes only what the file carries.** A row that
  matches a saved item now updates just the fields the file has columns
  for, and a blank equity grant type keeps the saved type. Before, the
  item was rewritten whole, which erased the rest: for an account, its
  beneficiary, state of plan, crypto wallet address, Auto-fetch balance,
  Exclude from net worth, margin, employer match and mega-backdoor
  answers; for a home or car, its linked loan.
- **A holding's cost per share from a CSV is saved as what the position
  cost,** the cost per share times the shares. Before, the per-share
  figure was saved as the cost of the whole position: 120 shares bought at
  $200 read as a $200 position.
- **Every CSV import refuses a date that does not exist,** such as
  February 30, with "Not a valid calendar date". Before, the imports of
  contributions, loans, homes, cars, equity grants and value history saved
  such a date.
- **An import preview keeps your edits** when you tick Flip signs or Cairn
  reloads saved data while it is open, and each file of a batch starts
  with Flip signs unticked. Before, those edits and choices were thrown
  away, and the next file of a batch kept the last file's Flip signs.
- **Typing in an import's account cell reaches accounts past the first
  match.** Before, typing stopped at the first account that matched.
- **Changing a statement row's category keeps the home or car picked for
  it** while the new category is of the same kind. Before, with two homes,
  moving a row from one Home category to another cleared the home.

**Monthly check-in**

- **The balance and value boxes start empty,** with the last figure beside
  the question. Before, a click put the cursor after the figure shown and
  what you typed was joined to it: 12000 typed into a box showing 12000
  saved $1,200,012,000.
- **An emptied box is refused with "Enter a number".** Before, it saved a
  $0 balance for the month.
- **Every account the check-in counts has a card, so the month can be
  closed.** An account with no balance for last month's close is asked
  under "Enter last month's balances". Before, accounts with only a
  balance, such as 401(k)s, IRAs, HSAs and brokerage accounts, were
  counted on the Dashboard but never offered.
- **The Dashboard's "Close" row counts only the loan payments still to
  record.** Before, it counted every active loan, so recording payments
  never lowered it. An account first entered after the month closed is no
  longer counted for that month.

**What-If and the calculators**

- **Two changes to a What-If scenario made in quick succession are both
  saved.** Before, leaving a box such as SWR by clicking another control
  of the same scenario could lose what you had typed.
- **A number box shows what you type until you leave it,** on the
  calculators and the scenario bar above them, Historical Backtest and the
  What-If levers. Before, the box rewrote the number after each key: 2.05
  ended as 25, a lump sum of -20000 as 20000, a raise of 3.5 as 3.00, and
  a Through year of 10 as 30.
- **A saved rate shows as saved, and saving something beside it keeps
  it.** Before, Settings → Advanced, the What-If SWR box, the
  Contributions lever's allocation, Cash APY (this scenario) and Default
  inflation (this scenario) showed a saved rate rounded, and a Save or
  Apply wrote the rounded figure: 2.75% became 2.8%, 3.75% became 3.8%
  after only a click in the SWR box and out, and 4.125% became 4.13%.
- **A rate finer than its box's step is saved,** such as a 6.125% loan or
  a 4.125% APY, and the arrows move a rate by 1. Before, the box refused
  it.
- **New York City and Yonkers tax is worked out after the New York
  standard deduction,** on the Paycheck card and the Paycheck calculator,
  Supplemental pay, Overtime, 401k withdrawal take-home, and What-If.
  Before, Cairn taxed the whole wage, which overstated city tax.
- **The Paycheck calculator opens with your saved city and its tax.**
  Before, it opened without the city, left its tax out, and offered "Reset
  to my data" on a form you had not touched.
- **With nothing edited, the Paycheck calculator shows the Paycheck card's
  figures,** each earner at their own 401(k) percentage and HSA dollars
  only for those eligible. Before, it applied one blended, rounded
  percentage to everyone and counted HSA dollars of a person who was not
  eligible.
- **What-If's 30-year figure in Today's $ is the same on the scenario
  scoreboard, Compare scenarios and the chart.** Before, the scoreboard
  and Compare scenarios took a full 30 years of inflation off a figure
  that is a month short of 30 years.
- **What-If's FI cards use the page's own inflation rate.** Before, when
  the active scenario was hidden, they used another scenario's rate.
- **What-If counts the cost of an account's holdings once** when the
  account has no balance. Before, it multiplied that cost by the shares
  again.

**Investments and prices**

- **A price refresh keeps the ticker edits and deletions you make while it
  runs.** Before, for a fund or a ticker with no sector yet, it wrote back
  what it had read, undoing them, and it asked every fund for a sector,
  which funds do not have, at every refresh.
- **A ticker added while Yahoo could not be reached gets its name and
  class at a later refresh.** Before, it stayed Other until you classified
  it by hand.
- **A request to Yahoo gives up after 10 seconds without a connection or
  30 seconds without a whole answer,** and a refresh started while another
  runs joins it. Before, one request that got no answer kept "Refreshing…"
  up and held back every later one.
- **Targets show as saved:** 29, not 28.999999999999996, and a 57/29/14
  mix totals 100 in green.
- **A new holding typed in Investments → Manage → Holdings stays while you
  pick another account or delete a holding from the list.** Before, either
  threw away what you had typed.

**Net Worth, loans, homes and vehicles**

- **The Net Worth chart at 5Y and All shows each loan's balance as it was
  on each day,** so its change since the end of last month agrees with the
  Dashboard. Before, the last month-end point already had the latest
  payment taken off.
- **A car's loan balance and equity count every loan linked to it,** from
  the loan's side or the car's. Before, a loan linked in the loan form,
  the only place guided setup offers, was left out: a $24,000 car with an
  $18,000 loan showed no loan and $24,000 of equity, where it now shows
  $18,000 and $6,000.
- **A loan keeps its linked home or car while you change its Type and
  change it back.** Before, the link was dropped, and saving saved the
  loan without it.
- **A vehicle with no Year saves,** from Add vehicle, Edit details and
  guided setup. Before, it was refused with "Must be at least 1900".

**Setup**

- **A saved city stays when you open Setup → Household and while you
  retype the state.** Before, opening the form cleared the city, and the
  next Save saved no city.
- **Going back in guided setup shows your answers as you gave them:**
  "It's more complicated / I'm not sure", an HSA "No", and a typed 0, and
  pressing Next without changing anything changes nothing saved. Before,
  these showed as unanswered or as No, and Next could drop a partner you
  had entered.
- **Picking another account in Add a holding, or another home or car in
  the property and vehicle values, keeps what you typed.** Before, the
  pick threw it away.
- **Saving one person's employment keeps another person's unsaved
  entries.** Before, the first Save closed the dialog and discarded them.

**Dates**

- **Days follow your own clock.** The Historical Backtest's "last run"
  day, the date in an exported CSV's file name, the months left to a goal
  and the months of contributions it counts, the Dashboard's
  month-over-month figures, the month that Spending, the Dashboard,
  Property and Vehicles count as the current one, a 529 beneficiary's
  months to age 18, and the years offered in date and goal pickers now use
  your local day. Before, they used the day in Greenwich, so in the
  evening west of it, or early in the morning east of it, they could be a
  day, a month or a year off.
- **One row dated after today no longer stops a whole list from loading,**
  among contributions, homes, cars, equity grants, people and dependents.
  Such a row can come from a date entered in a time zone ahead of yours.

**Data and backups**

- **A restore is refused while another Cairn window or another program has
  your data open,** with a message that ends "(your data is unchanged)".
  Before, a restore could replace the file that window or program still
  held.
- **A restore that has to put your data back never overwrites a file, and
  tries a failed put-back twice more.** Before, putting back could
  overwrite a file another connection had just made while the message said
  your data was unchanged, and a put-back blocked for a moment, for
  example by a file scanner or search indexing, was reported at once as
  failed.
- **The next start removes the working files a crash in the middle of a
  restore left,** before your data opens, where it is safe to; a file it
  leaves is named by the next restore. Before, nothing removed them.
- **A restore refused for a reason Cairn can check first says so without
  reloading Cairn,** and a file left by an earlier restore that is in the
  way is named. Before, each such refusal reloaded Cairn, and the file in
  the way was not named.
- **When Cairn cannot read your backups folder, the start-up screens and
  Settings → Data say "Could not read your backups:" with the reason.**
  Before, they said there were no backups.
- **After an update that stopped partway, "Continue without a copy" names
  the "Before update" copy the update started from.** Before, the screen
  said no copy had been saved.
- **An update held after you restored the "Before update" copy stays
  held** even when one start cannot read your data's version. Before, that
  one failed read let the next start run the update again.

**Screens and keyboard**

- **An amount typed into a box that shows 0 is saved as typed.** While
  such a box has the cursor and nothing has been typed it is now drawn
  empty, and it shows 0 again when you leave it. Before, a click to the
  left of the 0 put what you typed in front of it: 360000 typed as a new
  loan's Original amount was saved as 3,600,000. This covers the dollar
  boxes and the right-aligned number boxes of loans, goals, holdings, the
  household's rates and a transaction's amount.
- **The Add dialogs in guided setup, the import preview and the statement
  review keep what you entered.** A click outside no longer closes them,
  and once something is entered Escape asks "Discard unsaved entries?",
  where Stay keeps every value. The import preview and the statement
  review ask before Escape skips rows you edited, and Escape in a cell
  being edited cancels only that edit.
- **Text is no longer cut off:** card titles and subtitles on Property and
  Vehicles (a title once read "P."), the property and utilities headings,
  "— No localities listed —" on the Paycheck calculator, and the Gross
  minus spending note.
- **Chart axes no longer repeat a label** for marks that differ, and a
  signed amount in the positions tables keeps its sign on the number's
  line.
- **Screen readers:** the loading, setup, disclaimer, welcome and
  not-found screens each hold their content in one main area; a name and
  its mark or date, and a two-line chart label, read as separate words;
  the donut charts hide behind an open dialog; the import preview reads an
  amount after Flip signs; and a Monthly check-in balance box is described
  by its question.
- **Focus stays in the statement review while it saves** and returns to
  the drop zone when it closes, whether or not anything was saved.
- **The statement review draws its duplicate tag at full strength** and
  shows a merchant name whole when there is room.
- **The Monthly check-in's first header spans its cards** with Confirm all
  on its title's line, and the Gas and Utilities categories buttons move
  below their titles in a narrow window.

### Changed

- **A refund filed to a spending category comes off that category's
  spending in the month it arrives,** on Spending, Budget, the Dashboard,
  What-If and the Roadmap's emergency-fund target, and never takes a
  category's month below $0. Credits that are uncategorized, Transfer or
  Income, or awaiting reimbursement, change nothing. Before, refunds were
  left out, so spending read high. No saved row changes.
- **A goal grows at the rate of the accounts it links:** cash and savings
  at their own APY (else the Settings cash APY, else 0%), every other
  account at the Moderate growth scenario, and a mix blended by balance.
  The card names the rate, for example "at your cash rate (0%)" or "at a
  blended rate (4.59%)". Before, every goal grew at the Moderate rate, so
  a goal held in cash could read On track when it was not. Goals with no
  cash or savings account linked read as before. No saved row changes.
- **A goal's recent pace counts a linked savings account that has no
  contribution logged in the last 6 months by its balance changes,**
  marked "from balance changes". Before, that account added $0 to the
  pace.
- **The statement review shows the charges and credits to be saved**
  ("Charges … · Credits …"), so you can check them against the statement's
  printed totals.

### If you used an earlier version

These faults saved wrong figures. Updating does not change what was saved;
correct it as below.

- **Amounts typed into a box that showed 0 (1.1.0 to 1.7.2; for a $0.00
  transaction's amount, 1.0.0 to 1.7.2).** After a click to the left of
  the 0, the 0 stayed after what you typed: 360000 typed as a new loan's
  Original amount was saved as 3,600,000, and a rate of 7 as 70%. This hit
  a loan's amounts, rate and extra payment, a goal's target, a holding's
  shares, target and cost basis, the household's withdrawal, inflation and
  growth rates, the same entries in guided setup, and any other dollar box
  that showed 0. Open the item (Loans → Edit terms, Goals → Edit goal,
  Investments → Manage → Holdings, Setup → Household, or Spending → Open
  all transactions → Edit) and type the right figure. For a loan, retype
  its Monthly payment too: Cairn keeps a saved loan's payment when you
  change its amount.
- **Holdings imported from a CSV with a cost per share (1.0.0 to 1.7.2).**
  The per-share figure was saved as the whole position's cost. Import the
  same file again, which updates the matching holdings with shares times
  cost per share (it also writes the file's shares and targets, and a
  blank target cell clears a saved target), or type the position's total
  cost in its cost basis box in Investments → Manage → Holdings.
- **Statement PDFs archived to the folder set in Settings → Statements
  (1.0.0 to 1.7.2).** Each copy was written as an empty file of 0 bytes,
  and after a restart no copy was written. Copy your original statement
  PDFs into that folder yourself, replacing the empty files.
- **Rows saved twice, or files left out, by an import (1.0.0 to 1.7.2).**
  When several statement PDFs were reviewed together, a later PDF could
  save the first PDF's rows again instead of its own; a second click on
  Save saved a statement's rows twice; closing a review while its PDF was
  being archived skipped the next PDF; and a CSV file skipped while it was
  saving was saved anyway while the file after it was left out. In
  Spending → Open all transactions, delete the rows saved twice, then
  import again any statement or file whose rows are missing; rows already
  saved are flagged as copies and left out.
- **A charge listed twice on one statement (1.0.0 to 1.7.2).** Both lines
  were left out. Import the statement again: the first line is now ticked,
  and if the second was a real charge too, tick it.
- **Card statement PDFs (1.0.0 to 1.7.2).** Some purchases were left out,
  some money back was saved as spending, some merchant names carried page
  text, and some purchases got the wrong year. Import the statement again
  to add the purchases that were left out. Fix a wrong row with Edit in
  Spending → Open all transactions, or delete it before importing again: a
  row saved by an earlier version is recognised as a copy and is not
  replaced.
- **An employer match the same as a deferral (1.0.0 to 1.7.2).** A match
  equal to a saved deferral, on the same day and account, was skipped.
  Import the contributions file again in Investments → Manage →
  Contributions; the match is now added and the other rows are flagged as
  copies.
- **CSV import previews (1.0.0 to 1.7.2).** Edits and choices made in a
  preview were thrown away when Cairn reloaded saved data while it was
  open, or, from 1.1.0, when you ticked Flip signs, so the file could be
  saved without them. From 1.1.0, a file in a batch also kept the last
  file's Flip signs, which reversed every amount when the files came from
  different banks. Fix those rows with Edit in Spending → Open all
  transactions, or delete them and import the file again. For a file of
  anything else, correct the items where you edit them.
- **Importing a CSV over saved items (1.0.0 to 1.7.2).** Fields the file
  had no column for, or left out, were erased (see Fixed above). Enter
  them again on the item: an account's answers in Investments → Manage →
  Accounts → Edit, a home's or car's linked loan in its Edit details. An
  equity grant imported again with a blank grant type was saved as RSU;
  set Grant type again with Edit grant on Equity Grants.
- **Dates that do not exist, such as February 30, in an import of
  contributions, loans, homes, cars, equity grants or value history (1.0.0
  to 1.7.2).** 1.7.3 refuses them in an import but does not change ones
  already saved. Change each to a real date on the item. If the Loans page
  says "Something didn't load right" because of a loan's First payment
  date, choose Settings in the sidebar and, if the error stays on screen,
  press Try again. In Settings, choose Getting started → Revisit setup,
  then What you owe at the top. At "Do you have any loans", press Import
  CSV, choose your loans file with the date corrected, and press Commit. A
  loan with the same name takes every value in the file, so check that its
  balance and payment in the file are current, and fill in every column: a
  blank cell clears that value. Press "Manage on Loans page" to go back.
- **The Monthly check-in (1.0.0 to 1.7.2).** An emptied box saved $0 for
  the month, and a figure typed into a box that showed one was joined to
  it. For an account, find the date in Investments → Manage → Accounts →
  Balance history, then use Update balance with As of set to that date; it
  replaces the figure. For a home or car, use Edit on the entry in Value
  history on Property or Vehicles.
- **The household's city (1.0.0 to 1.7.2).** Opening Setup → Household
  cleared the city, as did retyping a letter of the state there or in
  guided setup, and the next Save saved no city, so city income tax was
  left out. Pick the city again in "City (only if it has local income
  tax)" in Setup → Household, and Save.
- **A partner entered with "It's more complicated / I'm not sure" in
  guided setup (1.4.0 to 1.7.2).** Going back to that question and
  pressing Next dropped the partner before Cairn added them. If your
  partner is missing, add them in Setup → Persons → Add Person.
- **Ticker edits and deletions during a price refresh (1.0.0 to 1.7.2).**
  For a fund or a ticker with no sector yet, the refresh undid them. Make
  them again in Investments → Manage → Tickers. A ticker added while Yahoo
  could not be reached stayed Other; 1.7.3 classifies it at the next
  refresh that Yahoo answers, unless you have classified it yourself.
- **What-If scenarios (1.0.0 to 1.7.2).** A change could be lost when you
  left a box by clicking another control, a number typed into a lever
  could be saved as another number (a minus sign dropped, 3.5 as 3.00, a
  Through year of 10 as 30), and a rate with more decimals than its box
  showed was saved rounded. Open each lever of your scenarios on What-If
  and set again any figure that is not what you meant.
- **Rates in Settings → Advanced (1.0.0 to 1.7.2).** The rates were shown
  rounded to one decimal, and any Save there wrote them back rounded. Type
  each rate again and Save.
- **A loan's linked home or car (1.0.0 to 1.7.2).** Changing the loan's
  Type and changing it back dropped the link. Pick it again in Linked
  property or Linked vehicle in Loans → Edit terms, and Save.

## [1.7.2] - 2026-09-26

Restoring a copy of your data now puts back everything the copy holds.
This release adds no database change. Updating from 1.5.0 or later
changes no data; updating from 1.4.0 or earlier changes how data is
stored, so Cairn first keeps a checked copy of your data, listed in
Settings → Data as "Before update". Nothing leaves your machine.

### Fixed

- **Restore from a file puts back everything the file holds.** A copy of
  Cairn's data folder made while Cairn was open (for example in Finder, or
  by Time Machine) keeps its most recent changes in a second file,
  `finance.db-wal`, beside `finance.db`. Restoring that `finance.db` with
  Settings → Data → "Restore from a file…" checked both files but put back
  only the first, so the restored data could be older than the copy, or
  empty. Cairn now makes the copy it restores through SQLite, which reads
  both files, checks that copy, and only then replaces your data. The data
  in the file you chose is only read. Backups that Cairn makes itself were
  not affected.
- **Backups whose names contain "%" or "?"** are now checked and restored
  as named. Before, a name such as `Cairn%20backup.db` could be refused, and
  a file beside it with a similar name could be checked in its place.
- **Restoring another copy after Cairn held an update.** When Cairn has put
  back the copy from before an update and the next start stops before the
  update step, restoring a different copy on that screen now lets the start
  after it run normally. Before, that start could say Cairn had put back your
  data from before the update when it had not.
- **The 1.7.1 notes** said installing it makes no copy. That holds when
  updating from 1.5.0 or later. Updating from 1.4.0 or earlier to 1.7.1 or
  1.7.2 changes how data is stored, so Cairn first keeps a checked copy of
  your data, listed in Settings → Data as "Before update".

## [1.7.1] - 2026-09-26

Updating gets a safety net. Installing an update never touches your data;
an update that changes how data is stored first keeps a checked copy of
your data, listed in Settings → Data as "Before update"; every screen
Cairn shows when your data cannot open can now restore a copy; and
updating on a Mac says when it is done. Alongside: money reads with a
true minus, clearer "never reached" readings on the calculators,
reimbursement state in the Spending lists, clearer disclosure prompts and
a round of accessibility fixes. Nothing leaves your machine. No database
change.

### Added

- **A copy of your data before an update changes it.** The first launch of a
  version that changes how data is stored now saves a checked copy of your
  database before anything is migrated. Cairn keeps the newest three such
  copies separately from your manual backups, so neither ever pushes the other
  out, lists them under Settings → Data as "Before update", and shows a
  one-time note: "Cairn updated your data for this version. A copy from before
  the update is in Settings → Data." If the copy cannot be written (a full
  disk, or a folder Cairn cannot write to), Cairn stops before migrating and
  offers to try again, continue without a copy, or open the backups folder.
  Installing an update never touches your data: the program and your database
  live in different places. This release does not change the database, so
  installing it makes no copy; the first one comes with the next release that
  does.
- **Restore from every database startup-failure screen.** When your data cannot
  open — a damaged file, a file from a newer version of Cairn, an update that
  stopped partway, or any other database failure — the screen now lists your
  backups and "Before update" copies with a two-step Restore: Restore, then
  "Confirm restore — replaces your current data". After an update that stopped
  partway, restoring the copy from before it puts your data back the way it
  was, and the next screen lets you choose whether to run the update again or
  open the releases page, where the previous version is. A restore that cannot
  finish keeps your current data, and says so if any part of it could not be
  put back.
- **Reimbursement state in the Spending lists.** On Spending's Recent
  transactions and on All transactions, a reimbursable transaction now shows
  "Reimbursed" or "Awaiting" in small text under its amount; other rows are
  unchanged. Unchecking Reimbursable on a reimbursed transaction now asks first
  ("Clear the recorded reimbursement?"), and "Clear and save" clears the
  recorded amount and date; when that amount had been netted from your
  spending, the prompt says the totals then count the full amount. Cancel saves
  nothing and keeps the editor open. Checking Reimbursable on a transaction
  that was not reimbursable now starts it at Awaiting — a record left behind by
  an earlier uncheck no longer comes back as Reimbursed.

### Changed

- When Settings → Updates offers a new version, it now says your data stays
  where it is, and that Cairn first keeps a copy when that version changes how
  data is stored. An install that fails now reads "Couldn't install the update"
  with its reason and says your data was not changed; it used to read "Couldn't
  check for updates".
- **Negative money reads with a true minus.** Negative dollar amounts now
  render with a true minus sign (−$500), matching the percentages beside them,
  instead of a hyphen (-$500) or, on chart axes, a sign after the dollar sign
  ($-500). This covers transaction amounts, chart axes and labels, the
  Dashboard's summary tiles and Net Worth's change, the growth and breakdown
  cards on Investments and Net Worth with their percentages, What-If's FI
  progress and Coast FI explanation, and Spending's "Gross minus spending". No
  value changes, only the sign.
- Path to FI's "Stop today" reading ends with how long the goal takes if you
  keep contributing; when the goal is never reached, that clause showed a bare
  dash. It now says why: "never reached with nothing invested" when the
  portfolio and contributions in the scenario bar are both zero, and, for
  example, "Moderate: never reached if you keep contributing — returns at or
  below inflation" when the scenario's return does not beat inflation. The
  Stress Test's recovery line drops "— with your $0/yr contributions counted."
  when you contribute nothing, and its chart tooltip names the line "Portfolio
  (today's $)", matching the chart's caption (it read "Portfolio (real $)").
- When Cairn cannot read which disclosures you have accepted and shows the
  app-wide disclaimer again, the prompt now says why: "We couldn’t confirm
  which disclosures you’ve accepted, so this disclaimer is shown here for you
  to read and accept." On the Roadmap, the "Read full →" disclosure sheets show
  the same collapsed "What changed" note as Settings → Disclosures (today on
  About the Frameworks, version 1.2). No disclosure's text or version changes,
  so nothing asks to be accepted again.
- **Under the hood.** Updates are now tested against every earlier database
  version before each release, and an update that stops partway now marks how
  far it got, so an older version of Cairn will not open a half-updated file.

### Fixed

- **Updating on a Mac says when it is done.** After you click **Install
  update**, the Updates card now ends on "Update installed. Quit and reopen
  Cairn to finish." — it used to promise a restart that a Mac never does. The
  update now downloads once, with no second check, and Cairn closes your data
  cleanly before the new version goes in place. *Coming from 1.7.0 or earlier:*
  this first update still runs through the old updater, so its card keeps
  saying "Downloading and installing… the app will restart when done." after
  the install has finished. Give it a minute or two, then quit Cairn (Cmd+Q)
  and open it again; if **Settings → Updates** still shows the old version,
  check again.
- When the Historical Backtest was the first page to load, it could flash its
  disclosure prompt before your household had loaded, even if you had already
  accepted it. The page now shows its loading placeholder until the household
  is ready.
- Screen readers now name each calculator card's toggle once — its title and
  headline, such as "Path to FI 45% of CoastFI" — where they used to repeat the
  title. In Settings → Disclosures, a heading inside a disclosure's text now
  sits one level below the disclosure's own title.
- After you send a scenario to What-If from the calculators, reloading What-If
  no longer replays the arrival: the highlight, the scroll and the comparison
  it sets up happen once. Links such as "Open Accounts →" now land with
  Investments' Accounts, Holdings, Contributions or Tickers tab at the top of
  the page even when the tab is short; they used to stop partway down. Saving
  again while the goal editor was closing could add a second copy of the goal;
  a closed editor now ignores it. The What-If chart's "Detail:" label lines up
  with its options.

## [1.7.0] - 2026-09-25

Honesty work across the Roadmap, What-If and the calculators: every
spending figure now says how many months it rests on, What-If joins the
Today's $ / Future $ switch, new What-If scenarios no longer start from a
silent $0 of spending, the Roadmap gains a market-history card, and the
sample household files the way it lives. Nothing leaves your machine. No
database change.

### Added

- **Market stress on the Roadmap.** A new "Questions for you" card asks how
  your portfolio is split between stocks and bonds and answers with the
  five named historical windows from the Stress Test — the 1929 crash, the
  1970s inflation run, the dot-com crash, 2008 and 2022 — replayed against
  the portfolio you hold today, in today's dollars, on the Historical
  Backtest's real-return basis. Each line states the deepest year-end, the
  year the balance was back at today's value, and how many years later
  your FI target would hold if your assumed path resumed from the window's
  end. History that happened once — not a forecast, never ranked. The card
  appears once a brokerage or retirement balance is on file.
- **College start month.** The college question asks for a month and year
  only — the dollar field it used to require was never read. Costs can
  start this month, and the year list reaches a newborn's 18th birthday.

### Changed

- The Roadmap's spending average now uses complete months only and moves on
  the 1st — the current month no longer counts. Emergency-fund targets may be
  higher than before and a Done step may show as Active; each figure says how
  many months of spending it used. On What-If the "12-month average" expense
  source is now "Spending average" and shows the same count.
- **What-If in today's dollars.** The What-If page uses the same Today's $ /
  Future $ switch as the calculators, and Today's $ is the default. The chart,
  the scenario scoreboard, Compare scenarios and the FI cards all follow it;
  every figure says which dollars it is in. Goals and the 529 projection stay
  in future dollars and now say so.
- The Historical Backtest disclosure's acceptance checkbox now names all three
  views it covers — the Backtest tool, the Stress Test card, and the History
  view (version 1.5; the disclosure's text is unchanged), so you'll be asked to
  re-read and re-accept it once. A disclosure prompt now shows its "What
  changed" note only when you accepted an earlier version, and Settings →
  Disclosures lists what changed under each document that has a history.
- The "About the Frameworks" disclosure is at version 1.2: it now describes
  the market-history replay behind the new card. You'll be asked to re-read
  and re-accept it once — at the question bar or at the first card you
  answer — and the "Questions for you" cards themselves are now behind that
  same acceptance.
- Compare scenarios names an assumption difference only when the projection
  actually uses it — the cash rate your accounts earn, each person's
  retirement age — and compares per-person entries across the people in your
  household. Sending a scenario from the calculators lands with that scenario
  in view, and "Open Contributions" lands on the Contributions tab. On the
  Inflation lever, Reset now clears the lever back to your household setting.
- What-If's "What the model doesn't know yet" card now says when someone is
  paid hourly (the projection doesn't model hourly pay, so it carries no
  income for them), and counts the Roadmap's "Questions for you" cards among
  the questions you haven't answered.
- Percentages now render a negative with a true minus sign (−1%, not -1%),
  matching the dollar figures beside them on the calculators, and a rate that
  rounds to zero reads 0%. Path to FI and Earliest Retirement say "Nothing
  invested" when the portfolio and contributions are both zero instead of
  blaming the return rate. The History view's holds line names the chart
  horizon it counts over. Ages on the calculators now follow your local
  calendar day. Goal progress reads between 0% and 100% on Goals and the
  Dashboard alike.

### Fixed

- **New What-If scenarios start from your spending average.** Every new
  scenario — the first Baseline, and a scenario sent from the calculators —
  used to start with $0 of monthly expenses, so its projection spent nothing
  each month and could show an FI date that a household paying only rent
  would reach almost at once. New scenarios now use your spending average,
  and the Expenses lever names the months it rests on; with no complete month
  of transactions yet, the lever says so and offers your household expense
  baseline in one tap. A scenario sent from the calculators now carries the
  expense figure the calculators showed. Scenarios you already saved are not
  changed: What the model doesn't know yet names any of them whose expense
  base is $0 in every month, with a link to its Expenses lever, and an FI
  date is shown only for months that carry an expense.
- **The sample household files jointly.** The profile that "Explore with
  sample data" opens is a two-earner household with a dependent and joint
  accounts, but it had filed as Single since its first version — every
  paycheck, What-If and IRA figure on the tour ran through the wrong
  brackets. It now files Married Filing Jointly (the sample keeps no city:
  no California city levies an income tax). The sample's month-end
  snapshots now follow the sample's own reference day. Editing a
  transaction now states whether it has been reimbursed, for how much, and
  when.
- Some Roadmap month labels and per-month savings figures computed on the
  29th, 30th or 31st of a month were one month off — the emergency-fund
  "fully funded by" month on the framework cards, and the vehicle card's
  target month and both monthly figures — and now use the calendar month.
  East of Greenwich, several Roadmap readings taken on the first of a
  month used the prior UTC day, and an answer given late in the evening
  west of Greenwich was dated by the next UTC month (the "Answered" banner
  and the re-ask timing); all Roadmap dates now use your local day.
- What-If's today's-dollar view deflated each month's withdrawal-tax figure
  with the rest of the projection's flows; it had been left in future dollars.

## [1.6.0] - 2026-09-04

Five additions drawn from a look at what a well-known planner does,
rebuilt the Cairn way: everything deterministic, everything stated in
your own dollars, nothing leaves your machine. No database change.

### Added

- **Stress Test.** A new calculator card replays five named historical
  windows — the 1929 crash, the 1970s inflation run, the dot-com crash,
  2008, and the 2022 inflation shock — against the portfolio and
  contributions you hold today, on the Historical Backtest's real-return
  basis. It reports the deepest year-end, the end of the window, the
  year the balance was back at its start, and the gap against your own
  assumed path. History that happened once — not a forecast. The
  Backtest disclosure now covers both surfaces (version 1.3), so you'll
  be asked to re-read and re-accept it once.
- **Earliest Retirement.** The first whole-year age at which your plan
  holds, found by a visible search — every age it tested is listed with
  its result — and always in agreement with Path to FI on the same
  household.
- **Compare scenarios.** On What-If, pick any two scenarios and read a
  same-yardstick block (same data, same dollars, one deflator, and
  whether the assumptions match) followed by a Bottom line, Tradeoffs,
  and Main difference assembled mechanically from the engines' own
  outputs. It never ranks and never advises.
- **What the model doesn't know yet.** A calm list of the inputs the
  projection is missing or assuming — no baseline, no snapshots, an
  unconfirmed month, default rates, an unanswered Roadmap question —
  each linked to the page where it lives. The card disappears when
  there is nothing left to say.
- **Explore with sample data.** From the first-run screen you can open a
  fully filled-in sample household in a separate, throwaway database.
  A banner on every page says so, and "Start my real setup" wipes the
  sample and lands you on a clean setup. Nothing from the sample
  session outlives the exit.
- **Today's $ / Future $.** A single switch in the calculators' scenario
  bar flips every figure and phrase on Path to FI and Compound Interest
  between today's purchasing power and raw future dollars, at your
  household's inflation assumption. Today's $ is the default.
- **History view.** On the same two cards, replay your contribution
  plan against every full-length stretch of the bundled 1871–2022
  dataset. The chart shows the middle half and the median of where
  those stretches stood at each year, and — where you have a target —
  how many of them reached it within the horizon. A count of past
  stretches, not a probability. The Backtest disclosure gains this
  coverage (version 1.4); one re-acceptance covers the Backtest, the
  Stress Test, and the History view.

### Changed

- The glossary's Nominal and Real entries are reworded so they read
  true from both the calculators' Today's/Future control and What-If's
  Nominal/Real control.
- The sample household is now Avery, Jordan, and Riley Sample.

### Fixed

- The Roadmap's emergency-fund reading used the UTC calendar day; east
  of UTC on the first of a month it could drop the whole current month
  and overstate the spending baseline. It now uses your local day.
- What-If's "Main difference" no longer reports a raise difference
  between scenarios whose per-person entries differ only in shape.
- The What-If gaps row about unanswered Roadmap questions now agrees
  exactly with what the Roadmap page itself offers to answer.

## [1.5.0] - 2026-08-25

Two new questions the Roadmap can ask — buying a home, and college
versus retirement — plus a sharper positions table and a wide sweep of
fixes. Your database upgrades automatically on first launch.

### Added

- **"Are there plans to buy a home?"** When you rent (or the app can't
  tell), the Roadmap can ask. Answer with a target amount and month
  and it computes a savings plan from your actual cash and savings —
  declaring plainly when those same dollars are also your emergency
  fund — can track the target as a Goal with one click, and keeps the
  Roadmap's large-purchase question in sync automatically. Owners
  aren't asked.
- **College vs. retirement.** With a dependent or a 529 on file, the
  Roadmap can ask what goes toward college each month and answers with
  both sides: the projected 529 balance against published tuition
  prices (bundled College Board 2025-26 sticker-price averages, grown
  at published above-inflation rates — list prices, not post-aid
  costs, stated on the card), and what the same dollars would mean for
  financial independence. State 529 deduction hints where encoded.
  The frameworks disclosure gains a "Reference data" paragraph, so
  you'll be asked to re-read and re-accept it once.
- **Sortable positions and day change.** Click any column in the
  Positions table to sort within every account (unpriced holdings stay
  last), and a new "Day change" column shows each holding's move as of
  your last refresh — nothing auto-polls, as always.
- Settings can now choose which spending categories count as vehicle
  repairs for the Roadmap's car questions.
- The Dashboard briefing can point you to the Roadmap's "what's next"
  bar once it's ready for you.

### Fixed

- New accounts no longer silently lose their employer-match answers —
  they were dropped on create through every entry path.
- A household whose only earner is paid hourly now sees an explained
  paycheck estimate instead of an unqualified $0.
- Leaving "Revisit setup" midway no longer nudges finished profiles to
  continue setup.
- Date questions that can't accept a month now say why instead of
  silently disabling Save.
- Assorted polish: honest dashes wherever day-change data hasn't been
  fetched, a vehicle's interview answers are cleaned up when the
  vehicle is deleted, duplicate-free tax-table loading, and sturdier
  tests throughout.

## [1.4.0] - 2026-08-09

Setup now talks you through it, and Investments shows your positions
the way a brokerage does. Your database upgrades automatically on
first launch.

### Added

- **Guided setup, question by question.** Setting up Cairn is now a
  conversation — "Are you married?", "How is each of you paid?" —
  small grouped questions that reveal only the follow-ups that apply
  to you, with yes/no gates that open the familiar entry cards for
  accounts, loans, home, vehicles, and history, or skip them
  entirely. Every answer lands in the same fields you edit later
  under Inputs (nothing is stored twice), "Switch to form view"
  swaps to the classic card wizard at any time without losing your
  place, and Settings gains "Revisit setup" — the same flow, with
  your saved answers filled in.
- **A positions view on Investments.** The renamed "Allocation &
  positions" card lists every holding per account, brokerage-style:
  name and ticker, last fetched price, change since your last
  refresh, total gain/loss against your cost basis, current value,
  share of the account, quantity, cost basis with per-share, and the
  52-week range. Values in this table use your last-fetched prices ×
  shares — stated right on the card — and anything the app doesn't
  know renders as "—", never a made-up zero. Prices and 52-week
  ranges update only when you click refresh, as always.

### Changed

- The asset-class table's "Invested" column is now labeled "Value" —
  it always showed current value, and the new positions table is
  where cost basis actually lives.

### Fixed

- A saved filing status could render as blank (or fall back to
  Single) after a reload even though it was stored correctly — a
  long-dormant display bug that mattered once setup made every
  filing status easy to choose. Selections now survive reloads.

## [1.3.0] - 2026-08-08

Ask the Roadmap "what's next" — a question bar and interview questions
that apply fixed, mechanical frameworks to your own numbers, computed
entirely on your machine. Your database upgrades automatically on
first launch.

### Added

- **"I have $X — what's next?"** A question bar on the Roadmap: enter
  an amount, one-time or per month, and three framework cards —
  Conservative, Moderate, and Aggressive — show how each fixed
  ordering would split that money across your emergency fund, employer
  match, debt, and investing, using the balances, rates, and expense
  baseline you've already entered. Every figure states its basis on
  the card; a "What this assumes" section lists the assumptions and
  every reason a bucket was skipped; per-month splits show a
  First / Then / Ongoing schedule. The first use explains exactly what
  the frameworks are and are not — mechanical arithmetic, never a
  recommendation.
- **Questions for you.** The Roadmap can now ask about things your
  data suggests are worth a look — starting with cars: when a
  vehicle's model year, value trend, or categorized repair spending
  warrants it, a card asks about replacement plans, and a named budget
  becomes the monthly saving it implies (with and without growth).
  Answers are saved, re-askable ("Ask me again"), and re-confirmed
  calmly when they age or the facts beneath them change.
- Card effects come from the same engines the rest of the app uses:
  months of expenses covered, interest and payoff dates versus minimum
  payments, employer-match value, and years-to-FI deltas — in today's
  dollars, each labeled with the scenario it assumes.

### Changed

- The Roadmap hosts the question bar below the next-step hero and the
  "Questions for you" strip below the sections — behind the page's
  existing disclosure gate, household-scoped like the rest of the page.

## [1.2.0] - 2026-08-06

Every page, per person — plus a setup flow that shows you what you've
saved, and a home for every number you've entered. Your database
upgrades automatically on first launch.

### Added

- **See everything for one person.** The Household / person / joint
  switch now genuinely works everywhere: pick a person and every page —
  Dashboard, Net Worth, Investments, Spending, Loans, Property,
  Vehicles, Goals, Budget, the Monthly check-in, and all ten
  calculators — shows that person's numbers with honest captions
  ("3 of 10 — 3 joint and 4 owned by Alex not shown"). Joint items are
  never silently assigned to one person, empty filtered views explain
  themselves instead of pretending you have no data, and pages whose
  math is inherently household-wide (What-If, Roadmap) now say so
  plainly instead of showing a switch that does nothing.
- **Per-person monthly expenses.** Each person can now have their own
  expense figure (Setup → People), and person-scoped calculators say
  exactly which basis they used — "from Alex's Inputs" when set, or a
  clearly-labeled even split of the household baseline when not.
- **A home for every number.** Growth scenarios get a real editor
  (Household settings); every account has a viewable balance history
  with corrections; recorded loan payments are listed per loan and can
  be deleted safely — the loan balance is restored automatically, so a
  delete-and-reconfirm can never double-count; and the Roadmap now
  lists the assumptions you've told it, each with an "Ask again"
  button, so one mis-click is no longer permanent.
- **The calculators' scenario bar can scope per person too** — with
  per-person what-if values kept separate per view, and "Send to
  What-If" that works reliably (including right after the app starts).

### Changed

- **Setup shows what you've saved.** Reopening the setup wizard now
  shows your actual data — named entries with real values ("Married
  filing jointly · CA · $6,000/mo baseline", salaries on the employment
  chips, "12 snapshots across 6 accounts") — instead of "Start this
  section" screens over a full database. Section markers honestly show
  where saved data exists, and if you leave setup unfinished the
  Dashboard offers to resume where you left off.
- **Calculator polish**: honesty captions get room to breathe instead
  of truncating, full-page tools (Paycheck, Backtest) return you to
  exactly where you were — same person view, same open card — and the
  scenario bar reads more calmly at every window size.

### Fixed

- Deleting a recorded loan payment restores the loan balance (the
  delete + re-confirm flow is now provably balance-neutral).
- "Send to What-If" no longer fails after restarting the app, and edits
  that don't map to a What-If lever say so instead of creating an empty
  scenario.
- Assorted honesty fixes: loading states never claim "nothing here"
  while data is still loading, hourly rates keep their cents, and
  renaming the "Moderate" growth scenario now warns that calculators
  headline that row.

## [1.1.1] - 2026-07-20

Fixes from the first round of user feedback on 1.1.0 — thank you for
reporting.

### Fixed

- **Export CSV works in the installed app.** Every "Export CSV" button
  (and the import template download) was silently doing nothing in the
  desktop app. Exports now open a native save dialog; if a write fails
  after you pick a location, the app says so instead of pretending it
  worked.
- **New tickers get market data right away.** Adding a holding (or
  changing its ticker, or importing holdings from CSV) now fetches the
  price and updates your account totals immediately — previously a new
  ticker waited for the next scheduled refresh, which could be a day
  away or never on the manual setting.
- **Stocks are no longer falsely flagged as "couldn't be
  auto-classified."** The warning now appears only when classification
  actually failed, not for every stock added after setup.
- **"Refresh now" tells you what happened.** The refresh button (in
  Settings → Market data and the freshness pill) now genuinely waits for
  the fetch and reports any ticker it couldn't price — including which
  account totals were left unchanged — instead of finishing instantly
  and silently.

### Added

- **Setup shows what you've created.** Every step of the setup wizard
  now lists the things you've added — accounts, holdings, properties,
  vehicles, loans, goals — as named chips, so you can see at a glance
  that an add worked (previously only people got this treatment, and
  everything else showed just a count).
- **The "Add a holding" step has column titles.** Ticker, Shares,
  Target % and Cost basis are now labeled above their boxes in the setup
  wizard, matching the rest of the app's forms.

## [1.1.0] - 2026-07-20

The calculators grow up, the app finds its look, and a season of
correctness fixes lands. Your database upgrades automatically on first
launch.

### Added

- **Scenario bar on Calculators**: portfolio, contribution, expenses,
  return, withdrawal rate, and inflation now live in ONE bar shared by the
  planning calculators — edit once, every card recomputes, with per-field
  "edited" dots and one-click reset to your real data. Salaries are
  editable there too, rippling through the tax calculators without
  touching your saved Inputs.
- **Send to What-If**: turn the scenario you just sketched in the bar into
  a real What-If scenario with one click.
- **Debt payoff compares plans side-by-side**: Avalanche and Snowball
  columns are always computed, with the trade-off quantified in dollars
  and months.
- **Equity value is a real calculator now**: what-if the FMV and watch
  everything reprice, see the next-12-months vesting figure with a
  forward vesting chart, and a freshness stamp on each grant's price.
- **Backtest verdict on the card**: the last run's result (e.g. "98% of
  123 start years sustained this plan") persists on the calculator card,
  with all figures in today's dollars.
- **Per-person marginal tax view** on the Paycheck card for multi-earner
  households.
- **Next-dollar field**: set a monthly amount once in the "Next dollar"
  section header and the Debt and Allocator cards pick it up as their
  default.
- **Deep links**: `/calculators#<card>` opens that calculator directly;
  old card links redirect to their merged successors.

### Changed

- **The Calculators page is rebuilt.** Three calm sections — Paycheck &
  tax, Path to FI, Next dollar — of fixed-height summary cards, each
  opening (one at a time) into a full-width workbench with its inputs in
  a side rail. Twelve cards became ten: Bonus + Commission merged into
  **Supplemental pay**, Years-to-FI + CoastFI merged into **Path to FI**
  (with a keep-contributing / stop-today mode switch). Hidden-card
  preferences carry over automatically.
- **New visual identity** across the app: warm stone neutrals, Inter
  Tight headings, a single blaze accent, and quieter chrome, in both
  light and dark themes.
- **The Dashboard is a briefing**: what changed since last month and what
  needs your attention, up top.
- **Inputs became Setup**, and facts are now edited where they live —
  in-place edit drawers replace bouncing between pages.
- **Learn shows one question at a time** (four per day) with a persistent
  Basics / Going deeper / Mix difficulty toggle.

### Fixed

- **Money correctness sweep**, verified against hand-computed anchors:
  FICA is now computed per earner (Social Security wage base and
  Additional Medicare no longer applied to combined household gross);
  the Monthly check-in can no longer corrupt a loan's payment; loan
  interest is no longer overstated; FI / Coast-FI targets and the
  backtest's bond leg are consistently in real (inflation-adjusted)
  dollars, and real-dollar figures are labeled as such.
- **Honest screens**: pages no longer flash a false "no data" state while
  loading, and a degraded result replaces its cheerful caption instead of
  sitting next to it.
- **Accessibility**: visible keyboard focus throughout the new
  calculators, screen-reader announcements name the card they come from,
  focus is never dropped when menus and dialogs close, and contrast
  issues from the audit are fixed.
- **Hardening**: CSV import output is injection-safe, the app's file
  access is frozen behind a policy test, and the onboarding flow can no
  longer hang on first run.

## [1.0.2] - 2026-06-12

Intel Macs join in, and the Windows installer actually ships.

### Added

- **Intel Mac support**: the macOS build is now a **universal binary**
  (`Cairn_<version>_universal.app.tar.gz`) that runs natively on both Apple
  Silicon and Intel Macs — one download for every Mac. The in-app updater
  serves it to both architectures.

### Fixed

- **Windows installer now builds in CI.** The 1.0.1 Windows build failed while
  compiling a native, test-only dependency on the GitHub runner; the Windows
  build now skips that compile (it isn't needed to package the app), so
  `Cairn_<version>_x64-setup.exe` ships starting with this release.

## [1.0.1] - 2026-06-12

Cairn comes to Windows.

### Added

- **Windows (64-bit) support**: every release now ships a Windows installer
  (`Cairn_<version>_x64-setup.exe`) alongside the macOS app. Like the macOS
  build it is unsigned — Windows SmartScreen shows a one-time
  "More info → Run anyway" prompt on first run. The WebView2 runtime installs
  automatically if missing.
- Platform-aware in-app guidance: Settings → Privacy & data, Settings → Data,
  and the database-recovery screen now show the Windows data path,
  "File Explorer" labels, and BitLocker / device-encryption advice on Windows
  (FileVault/Finder remain on macOS).

### Changed

- On Windows, Settings → Updates explains that automatic updates aren't
  available there yet and links to the Releases page instead of showing a
  misleading "You're up to date".
- README install instructions are split into per-platform sections.

### Fixed

- Backup/restore and PDF statement archiving now build file paths with
  OS-correct separators, making both Windows-safe.

## [1.0.0] - 2026-06-04

First public release. Cairn is a local-only personal finance tracker for
households — a standalone macOS (Apple Silicon) desktop app with all data
stored in a single local SQLite file. No account, no sync, no telemetry.

### Added

- Local-first finance tracking: accounts, transactions, net worth, and a
  market-data-backed portfolio with per-value "Updated *X* ago" freshness pills.
- Planning tools: What-If projections, Coast-FI / sequential-drawdown
  modeling, paycheck and effective-tax-rate calculators (U.S. federal +
  state brackets, LTCG/NIIT), and equity-grant FMV.
- Light + dark themes following the system appearance.
- A learning section with a 600-question finance trivia bank.
- In-app legal disclosure and a Privacy & data panel mirroring the README's
  "100% local" guarantee.
- Whole-database backup and restore (Settings → Data): one-click consistent
  backups of your entire local database into a rotating folder, an in-app list
  to restore from any of them, and an atomic, corruption-safe restore — so your
  irreplaceable data survives a lost Mac or a damaged database.
- Guided onboarding: after the setup wizard, a "You're set up" → **Tailor** →
  **Tour** flow. *Tailor* switches off sidebar tabs and calculator cards that
  don't apply to the data you entered (e.g. no equity grants → no Equity Grants
  tab or Equity Value calculator), fully reversible; *Tour* is a skippable
  spotlight walkthrough of the tabs you kept, replayable any time from
  Settings → Getting started.
- Investments donut: a collapsible legend ("Show all (N) / Show less") for long
  legends such as per-company exposure.

### Changed

- Calculator-card visibility is now stored in the database (single source of
  truth, covered by backup/restore) instead of browser localStorage; the
  visibility editors (Settings → Sidebar, Calculators → manage) use toggle
  switches.

### Fixed

- Investments per-company donut: thin/small wedges no longer render colorless
  (a minimum-angle floor plus a 1px hairline stroke so every wedge keeps its
  fill).

### Distribution

- Ships as an **unsigned `Cairn.app`** (Apple Silicon) via GitHub Releases —
  no App Store, no installer, no Apple Developer enrollment. First launch
  uses the standard macOS right-click → Open Gatekeeper approval.
- **Manual-only auto-updater** (Settings → Updates): the app never polls in
  the background and makes no network calls unless you ask. Updates are
  delivered as a minisign-signed `.app.tar.gz` archive and verified against
  the public key embedded in the app before installation.
- Release pipeline (`.github/workflows/release.yml`) builds, signs, and
  publishes on a `v*` tag, gated behind the full JS + Rust test suite so a
  red build can never ship to auto-updating users.

### Privacy

- All financial data lives only on your device. The two outbound network
  calls (Yahoo Finance quote refresh and the updater check) are both
  user-controlled and contain no PII.

[1.2.0]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.2.0
[1.1.1]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.1.1
[1.1.0]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.1.0
[1.0.2]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.0.2
[1.0.1]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.0.1
[1.0.0]: https://github.com/Ray-Gochuico/Cairn/releases/tag/v1.0.0
