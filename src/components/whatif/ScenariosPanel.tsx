import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { NoWidthSpace } from '@/components/ui/no-width-space';
import { useScenariosStore } from '@/stores/scenarios-store';
import { SaveCurrentDialog } from './SaveCurrentDialog';
import { RenameScenarioDialog } from './RenameScenarioDialog';
import type { Milestones } from '@/lib/scenarios';
import { formatMonth } from '@/lib/format';
import { prefKey } from '@/lib/explore-mode';
import { scrollIntoViewWhenSettled } from '@/lib/scroll-into-view-settled';

interface ScenariosPanelProps {
  milestones: Map<number, Milestones>;
  onOpenManage: () => void;
  onEditLevers?: (scenarioId: number) => void;
  /** Wave C (C11): the just-sent scenario's id (navigation state) — its row
   *  gets a calm ring on arrival so the handoff is visible. */
  highlightId?: number | null;
  /** Review MINOR 2: whether the arrival is still UNCONSUMED. The ring is
   *  painted for the whole visit; the one-time scroll is not. Defaults to
   *  true, so every other caller keeps the C1 behavior. */
  scrollOnArrival?: boolean;
  /** Called once, when the arrival scroll actually happened — the page's
   *  latch receipt. */
  onArrivalScrolled?: () => void;
}

// W4 smoke D1: composed through prefKey() at both touches — collapsing the
// panel is a visibility choice the user made, and nothing an explore session
// does may outlive "Start my real setup".
const COLLAPSED_KEY = 'scenariosPanel.collapsed';

function formatMilestone(iso?: string): string {
  return iso ? formatMonth(iso) : '—'; // round-3 S9: '2046/01' → 'Jan 2046'
}

export function ScenariosPanel({
  milestones,
  onOpenManage,
  onEditLevers,
  highlightId,
  scrollOnArrival = true,
  onArrivalScrolled,
}: ScenariosPanelProps) {
  const store = useScenariosStore();
  const { scenarios, toggleVisibility, setActive, duplicate, remove } = store;
  const { confirm, dialog } = useConfirm();
  const active = store.activeScenario();
  const visibleIds = store.visibleScenarioIds();

  // Collapse state — default expanded. Persisted via localStorage so the
  // user's preference survives page refreshes without a server round-trip.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(prefKey(COLLAPSED_KEY)) === 'true';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(prefKey(COLLAPSED_KEY), String(next));
      } catch {
        // ignore storage errors in test environments
      }
      return next;
    });
  };

  const [saveOpen, setSaveOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: number; name: string } | null>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const menuRootRef = useRef<HTMLDivElement | null>(null);

  const userScenarioCount = useMemo(
    () => scenarios.filter((s) => !s.isBaseline).length,
    [scenarios],
  );

  useEffect(() => {
    if (openMenuId == null) return;
    function onDocClick(e: MouseEvent) {
      if (!menuRootRef.current) return;
      if (e.target instanceof Node && menuRootRef.current.contains(e.target)) return;
      setOpenMenuId(null);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [openMenuId]);

  // Latest-ref for the page's receipt: the callback must never widen the
  // effect's deps, or an inline arrow from the caller would re-arm — and
  // re-scroll — on every render.
  const arrivalReceipt = useRef(onArrivalScrolled);
  useEffect(() => { arrivalReceipt.current = onArrivalScrolled; }, [onArrivalScrolled]);

  // C1 (smoke M2, 2026-09-02): the Send-to-What-If arrival landed at
  // scrollTop 0 and the ringed row sat below the fold at 1024×700. Bring the
  // row itself into view — once the LeverBar / FI cards above have settled
  // (the CalculatorsLayout deep-link class), centered so the ring and the
  // chart beneath it are both on screen. Calm by construction: no focus
  // move, no aria-live, once per arrival; a collapsed panel has no row and
  // the user's collapse choice wins. Cleanup cancels the poll on unmount.
  //
  // Review MINOR 2: "once per arrival" is the PAGE's fact, not this mount's —
  // WhatIf swaps the FI-cards row and the projection Card in fragment order
  // for the pills-position toggle, which re-parents the Card and remounts
  // this panel with the same highlightId. So the page owns the latch (the
  // CalculatorsLayout.tsx:344 consumedInitialHash shape) and passes
  // scrollOnArrival; the panel reports back the moment it really scrolled.
  // The RING is unaffected: it stays on the row for the whole visit.
  useEffect(() => {
    if (highlightId == null || !scrollOnArrival) return;
    return scrollIntoViewWhenSettled(
      () => menuRootRef.current?.querySelector(`li[data-row-id="${highlightId}"]`) ?? null,
      'center',
      () => arrivalReceipt.current?.(),
    );
  }, [highlightId, scrollOnArrival]);

  return (
    <div
      ref={menuRootRef}
      data-testid="scenarios-panel"
      className="flex-shrink-0 w-[220px] rounded-md border bg-card p-2"
    >
      {/* Panel header: active scenario name + collapse toggle */}
      <div className="flex items-center justify-between gap-1 mb-1">
        <span className="text-xs font-medium text-muted-foreground truncate max-w-[160px]">
          {active?.name ?? 'Scenarios'}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-5 w-5 shrink-0"
          aria-label={collapsed ? 'Expand scenarios panel' : 'Collapse scenarios panel'}
          data-testid="scenarios-panel-toggle"
          onClick={toggleCollapsed}
        >
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>

      {/* Expanded content */}
      {!collapsed && (
        <>
          <ul className="space-y-1">
            {scenarios.map((s) => {
              const isActive = active?.id === s.id;
              const ms = s.id != null ? milestones.get(s.id) : undefined;
              const isVisible = s.id != null ? visibleIds.includes(s.id) : false;
              const menuOpen = openMenuId === s.id;
              return (
                <li
                  key={s.id}
                  data-row-id={s.id}
                  className={`flex items-center gap-2 px-1 py-1 rounded hover:bg-accent/40 relative${
                    s.id === highlightId ? ' ring-1 ring-primary/50' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isVisible}
                    onChange={() => s.id != null && void toggleVisibility(s.id)}
                    aria-label={`Toggle visibility of ${s.name}`}
                    className="h-3.5 w-3.5"
                  />
                  <span
                    aria-label={`Color swatch ${s.color}`}
                    className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <button
                    type="button"
                    onClick={() => s.id != null && void setActive(s.id)}
                    // Round-3 cleanup: the active state was visual-only (the
                    // "active" span) — expose it as a toggle state for AT.
                    aria-pressed={isActive}
                    className="flex-1 text-left text-sm leading-tight truncate"
                    title={s.name}
                  >
                    <span className="font-medium">{s.name}</span>
                    {isActive && (
                      <>
                        <NoWidthSpace />
                        <span aria-hidden="true" className="ml-1 text-[10px] uppercase text-muted-foreground">
                          active
                        </span>
                      </>
                    )}
                    <div className="text-[10px] text-muted-foreground truncate">
                      Debt-free {formatMilestone(ms?.debtFreeISO)} · FI{' '}
                      {formatMilestone(ms?.financialIndependenceISO)}
                    </div>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="More actions"
                    className="h-6 w-6"
                    onClick={() => setOpenMenuId(menuOpen ? null : (s.id ?? null))}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </Button>
                  {menuOpen && (
                    <div
                      role="menu"
                      className="absolute right-1 top-7 z-10 w-40 rounded-md border bg-popover shadow-md py-1"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent"
                        onClick={() => {
                          if (s.id != null) setRenameTarget({ id: s.id, name: s.name });
                          setOpenMenuId(null);
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent"
                        onClick={() => {
                          if (s.id != null) void duplicate(s.id);
                          setOpenMenuId(null);
                        }}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="block w-full text-left px-3 py-1.5 text-xs hover:bg-accent"
                        onClick={() => {
                          if (s.id != null) onEditLevers?.(s.id);
                          setOpenMenuId(null);
                        }}
                      >
                        Edit Levers
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        aria-disabled={s.isBaseline}
                        disabled={s.isBaseline}
                        className="block w-full text-left px-3 py-1.5 text-xs text-destructive-soft-foreground hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed"
                        onClick={async () => {
                          if (s.isBaseline) return;
                          setOpenMenuId(null);
                          // W10 T11: confirm before the unconfirmed destructive delete.
                          if (
                            s.id != null &&
                            (await confirm({
                              title: `Delete "${s.name}"?`,
                              description: 'This scenario and its levers are removed permanently.',
                            }))
                          ) {
                            void remove(s.id);
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex justify-between gap-1 pt-2 border-t mt-2">
            <Button
              size="sm"
              variant="outline"
              className="flex-1 text-xs h-7"
              onClick={() => setSaveOpen(true)}
            >
              + Save current
            </Button>
            <Button size="sm" variant="ghost" className="text-xs h-7" onClick={onOpenManage}>
              Manage…
            </Button>
          </div>
        </>
      )}

      {saveOpen && (
        <SaveCurrentDialog
          defaultName={`Scenario ${userScenarioCount + 1}`}
          onClose={() => setSaveOpen(false)}
        />
      )}

      {renameTarget && (
        <RenameScenarioDialog
          scenarioId={renameTarget.id}
          initialName={renameTarget.name}
          onClose={() => setRenameTarget(null)}
        />
      )}
      {dialog}
    </div>
  );
}

export default ScenariosPanel;
