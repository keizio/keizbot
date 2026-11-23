'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { Check, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ContextMenuItem =
  | {
      type: 'item';
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      onSelect: () => void | Promise<void>;
    }
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | { type: 'submenu'; label: string; icon?: ReactNode; items: ContextMenuItem[] };

interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
  target?: HTMLElement;
  returnFocus?: HTMLElement | null;
}

interface ContextApi {
  open: (event: React.MouseEvent, items: ContextMenuItem[], target?: HTMLElement) => void;
  /** Open at a known point, for a keyboard click that has no pointer coordinates. */
  openAt: (x: number, y: number, items: ContextMenuItem[], target?: HTMLElement) => void;
  close: () => void;
}

const Context = createContext<ContextApi | null>(null);

export function useContextMenu(): ContextApi {
  const context = useContext(Context);
  if (!context) throw new Error('useContextMenu must be used inside ContextMenuProvider');
  return context;
}

export async function copyText(value: string): Promise<void> {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    // Fall through to the selection fallback for webviews without clipboard write.
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  area.style.top = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  try {
    document.execCommand('copy');
  } finally {
    area.remove();
  }
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const shortcut = (key: string) => `${isMac ? '⌘' : 'Ctrl+'}${key}`;

function isTextControl(target: HTMLElement): target is HTMLInputElement | HTMLTextAreaElement {
  if (target instanceof HTMLTextAreaElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(target.type);
}

function isEditable(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  return isTextControl(target) || target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
}

function selectionText(): string {
  return window.getSelection()?.toString() ?? '';
}

function textControlValue(target: HTMLInputElement | HTMLTextAreaElement): string {
  return target.value;
}

function setControlSelection(target: HTMLInputElement | HTMLTextAreaElement, start: number, end: number) {
  target.focus();
  try {
    target.setSelectionRange(start, end);
  } catch {
    // Some input types do not support setSelectionRange.
  }
}

function replaceControlRange(target: HTMLInputElement | HTMLTextAreaElement, start: number, end: number, text: string) {
  const next = `${textControlValue(target).slice(0, start)}${text}${textControlValue(target).slice(end)}`;
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(target, next);
  setControlSelection(target, start + text.length, start + text.length);
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

function textMenuItems(target: HTMLInputElement | HTMLTextAreaElement): ContextMenuItem[] {
  const start = target.selectionStart ?? 0;
  const end = target.selectionEnd ?? 0;
  const hasSelection = start !== end;
  const canPaste = typeof navigator.clipboard?.readText === 'function';
  const focus = () => {
    target.focus();
    setControlSelection(target, start, end);
  };
  return [
    { type: 'item', label: 'Undo', shortcut: shortcut('Z'), onSelect: () => { focus(); document.execCommand('undo'); } },
    { type: 'item', label: 'Redo', shortcut: shortcut('Shift+Z'), onSelect: () => { focus(); document.execCommand('redo'); } },
    { type: 'separator' },
    {
      type: 'item',
      label: 'Cut',
      shortcut: shortcut('X'),
      disabled: !hasSelection,
      onSelect: () => {
        focus();
        if (!document.execCommand('cut')) {
          void copyText(target.value.slice(start, end));
          replaceControlRange(target, start, end, '');
        }
      },
    },
    {
      type: 'item',
      label: 'Copy',
      shortcut: shortcut('C'),
      disabled: !hasSelection,
      onSelect: () => {
        focus();
        if (!document.execCommand('copy')) void copyText(target.value.slice(start, end));
      },
    },
    {
      type: 'item',
      label: 'Paste',
      shortcut: shortcut('V'),
      disabled: !canPaste,
      onSelect: async () => {
        try {
          const text = await navigator.clipboard.readText();
          if (!text) return;
          focus();
          replaceControlRange(target, start, end, text);
        } catch {
          // The OS may deny clipboard read; Cmd/Ctrl+V remains available.
        }
      },
    },
    {
      type: 'item',
      label: 'Delete',
      shortcut: 'Del',
      disabled: !hasSelection,
      onSelect: () => { focus(); replaceControlRange(target, start, end, ''); },
    },
    { type: 'separator' },
    {
      type: 'item',
      label: 'Select all',
      shortcut: shortcut('A'),
      onSelect: () => {
        target.focus();
        target.select();
      },
    },
  ];
}

function editableChild(target: HTMLElement): HTMLElement | null {
  return target.isContentEditable ? target : target.closest<HTMLElement>('[contenteditable="true"]');
}

function contentEditableMenu(target: HTMLElement): ContextMenuItem[] {
  const selected = selectionText();
  const focus = () => target.focus();
  return [
    { type: 'item', label: 'Cut', shortcut: shortcut('X'), disabled: !selected, onSelect: () => { focus(); document.execCommand('cut'); } },
    { type: 'item', label: 'Copy', shortcut: shortcut('C'), disabled: !selected, onSelect: () => { focus(); document.execCommand('copy'); } },
    {
      type: 'item',
      label: 'Paste',
      shortcut: shortcut('V'),
      disabled: typeof navigator.clipboard?.readText !== 'function',
      onSelect: async () => {
        try {
          const text = await navigator.clipboard.readText();
          if (!text) return;
          focus();
          document.execCommand('insertText', false, text);
        } catch {
          // Cmd/Ctrl+V remains available if readText is denied.
        }
      },
    },
    { type: 'separator' },
    {
      type: 'item',
      label: 'Select all',
      shortcut: shortcut('A'),
      onSelect: () => {
        focus();
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      },
    },
  ];
}

function linkMenu(href: string, text: string): ContextMenuItem[] {
  return [
    {
      type: 'item',
      label: 'Open link',
      onSelect: () => {
        window.open(href, '_blank', 'noopener,noreferrer');
      },
    },
    { type: 'separator' },
    { type: 'item', label: 'Copy link address', onSelect: () => void copyText(href) },
    { type: 'item', label: 'Copy link text', onSelect: () => void copyText(text) },
  ];
}

function appMenu(): ContextMenuItem[] {
  const selected = selectionText();
  return [
    ...(selected
      ? ([
          { type: 'item', label: 'Copy selection', shortcut: shortcut('C'), onSelect: () => void copyText(selected) },
          { type: 'separator' },
        ] satisfies ContextMenuItem[])
      : []),
    { type: 'item', label: 'Reload window', shortcut: shortcut('R'), onSelect: () => window.location.reload() },
    { type: 'item', label: 'Copy current address', onSelect: () => void copyText(window.location.href) },
  ];
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const close = useCallback(() => {
    setMenu((current) => {
      const target = current?.returnFocus;
      if (target?.isConnected) window.setTimeout(() => target.focus(), 0);
      return null;
    });
  }, []);

  useEffect(() => {
    close();
  }, [pathname, close]);

  useEffect(() => {
    if (!menu) return;
    const closeOnMove = () => setMenu(null);
    window.addEventListener('scroll', closeOnMove, true);
    window.addEventListener('resize', closeOnMove);
    return () => {
      window.removeEventListener('scroll', closeOnMove, true);
      window.removeEventListener('resize', closeOnMove);
    };
  }, [menu]);

  const open = useCallback((event: React.MouseEvent, items: ContextMenuItem[], target?: HTMLElement) => {
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      items,
      target: target ?? (event.target instanceof HTMLElement ? event.target : undefined),
      returnFocus:
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : target ?? (event.target instanceof HTMLElement ? event.target : null),
    });
  }, []);

  const openAt = useCallback((x: number, y: number, items: ContextMenuItem[], target?: HTMLElement) => {
    if (!items.length) return;
    setMenu({
      x,
      y,
      items,
      target,
      returnFocus:
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : target ?? null,
    });
  }, []);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target) return;
      event.preventDefault();
      if (isTextControl(target)) {
        setMenu({
          x: event.clientX,
          y: event.clientY,
          items: textMenuItems(target),
          target,
          returnFocus: target,
        });
        return;
      }
      const editable = editableChild(target);
      if (editable) {
        setMenu({
          x: event.clientX,
          y: event.clientY,
          items: contentEditableMenu(editable),
          target: editable,
          returnFocus: editable,
        });
        return;
      }
      const link = target.closest<HTMLAnchorElement>('a[href]');
      if (link) {
        setMenu({
          x: event.clientX,
          y: event.clientY,
          items: linkMenu(link.href, link.textContent ?? ''),
          target: link,
          returnFocus: link,
        });
        return;
      }
      setMenu({
        x: event.clientX,
        y: event.clientY,
        items: appMenu(),
        target,
        returnFocus: target,
      });
    };
    document.addEventListener('contextmenu', onContextMenu);
    return () => document.removeEventListener('contextmenu', onContextMenu);
  }, []);

  return (
    <Context.Provider value={{ open, openAt, close }}>
      {children}
      {menu && createPortal(<MenuHost state={menu} onClose={close} />, document.body)}
    </Context.Provider>
  );
}

function MenuHost({ state, onClose }: { state: ContextMenuState; onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <>
      <button
        type="button"
        aria-label="Close context menu"
        className="fixed inset-0 z-[190] cursor-default bg-transparent"
        onMouseDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div className="fixed inset-0 z-[191] pointer-events-none">
        <MenuPanel
          items={state.items}
          x={state.x}
          y={state.y}
          level={0}
          onClose={onClose}
          onBack={onClose}
        />
      </div>
    </>
  );
}

function MenuPanel({
  items,
  x,
  y,
  level,
  onClose,
  onBack,
}: {
  items: ContextMenuItem[];
  x: number;
  y: number;
  level: number;
  onClose: () => void;
  onBack: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y, ready: false });
  const [active, setActive] = useState(() => firstEnabled(items));
  const [submenu, setSubmenu] = useState<{ index: number; left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
      ready: true,
    });
  }, [x, y, items]);

  const focusItem = useCallback((index: number) => {
    setActive(index);
    ref.current?.querySelector<HTMLButtonElement>(`[data-menu-index="${index}"]`)?.focus();
  }, []);

  useEffect(() => {
    if (!position.ready) return;
    focusItem(firstEnabled(items));
  }, [focusItem, items, position.ready]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'ArrowLeft' && level > 0) {
      event.preventDefault();
      onBack();
      return;
    }
    const enabled = enabledIndexes(items);
    if (!enabled.length) return;
    const current = enabled.indexOf(active);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusItem(enabled[(current + 1 + enabled.length) % enabled.length]);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusItem(enabled[(current - 1 + enabled.length) % enabled.length]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(enabled[0]);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(enabled[enabled.length - 1]);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowRight') {
      const item = items[active];
      if (item?.type === 'submenu') {
        event.preventDefault();
        const parentRect = ref.current?.getBoundingClientRect();
        setSubmenu({ index: active, left: (parentRect?.right ?? x) + 4, top: parentRect?.top ?? y });
      }
    }
  };

  const activeSubmenu = submenu ? items[submenu.index] : null;

  const run = (item: Extract<ContextMenuItem, { type: 'item' }>) => {
    if (item.disabled) return;
    onClose();
    setTimeout(() => void item.onSelect(), 0);
  };

  return (
    <>
      <div
        ref={ref}
        role="menu"
        className={cn(
          'pointer-events-auto fixed min-w-[216px] max-w-[280px] overflow-hidden rounded-lg border border-line bg-ink-850 p-1 shadow-[0_18px_50px_-18px_rgba(0,0,0,0.75)]',
          !position.ready && 'invisible',
        )}
        style={{ left: position.left, top: position.top }}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {items.map((item, index) => {
          if (item.type === 'separator') return <div key={`sep-${index}`} className="my-1 h-px bg-line-soft" />;
          if (item.type === 'label') {
            return (
              <p key={`label-${index}`} className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-dim">
                {item.label}
              </p>
            );
          }
          const submenuOpen = submenu?.index === index;
          return (
            <button
              key={`${item.label}-${index}`}
              type="button"
              role={item.type === 'submenu' ? 'menuitem' : 'menuitem'}
              data-menu-item
              data-menu-index={index}
              aria-haspopup={item.type === 'submenu' ? 'menu' : undefined}
              aria-expanded={item.type === 'submenu' ? submenuOpen : undefined}
              disabled={item.type === 'item' ? item.disabled : false}
              onMouseEnter={() => {
                setActive(index);
                if (item.type === 'submenu') {
                  const parentRect = ref.current?.getBoundingClientRect();
                  setSubmenu({ index, left: (parentRect?.right ?? x) + 4, top: parentRect?.top ?? y });
                } else {
                  setSubmenu(null);
                }
              }}
              onFocus={() => setActive(index)}
              onClick={() => {
                if (item.type === 'submenu') {
                  const parentRect = ref.current?.getBoundingClientRect();
                  setSubmenu({ index, left: (parentRect?.right ?? x) + 4, top: parentRect?.top ?? y });
                } else {
                  run(item);
                }
              }}
              className={cn(
                'flex h-8 w-full items-center gap-2 rounded px-2 text-left text-[12px] transition disabled:opacity-40',
                item.type === 'item' && item.danger
                  ? 'text-danger hover:bg-danger/10'
                  : 'text-ink-soft hover:bg-ink-750 hover:text-fog',
                submenuOpen && 'bg-ink-750 text-fog',
              )}
            >
              {item.type === 'item' && item.checked ? <Check size={11} className="shrink-0 text-accent" /> : null}
              {item.icon ? <span className="flex size-4 shrink-0 items-center justify-center text-dim">{item.icon}</span> : null}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.type === 'item' && item.shortcut ? (
                <span className="shrink-0 font-mono text-[11px] text-dim">{item.shortcut}</span>
              ) : null}
              {item.type === 'submenu' ? <ChevronRight size={11} className="shrink-0 text-dim" /> : null}
            </button>
          );
        })}
      </div>
      {submenu && activeSubmenu?.type === 'submenu' && (
        <MenuPanel
          items={activeSubmenu.items}
          x={submenu.left}
          y={submenu.top}
          level={level + 1}
          onClose={onClose}
          onBack={() => {
            setSubmenu(null);
            focusItem(active);
          }}
        />
      )}
    </>
  );
}

function firstEnabled(items: ContextMenuItem[]): number {
  const index = items.findIndex(
    (item) => item.type === 'submenu' || (item.type === 'item' && !item.disabled),
  );
  return index >= 0 ? index : 0;
}

function enabledIndexes(items: ContextMenuItem[]): number[] {
  return items
    .map((item, index) =>
      item.type === 'submenu' || (item.type === 'item' && !item.disabled) ? index : -1,
    )
    .filter((index) => index >= 0);
}

export { shortcut };
