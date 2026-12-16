import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  Copy,
  LoaderCircle,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  siUbuntu,
  siDebian,
  siFedora,
  siArchlinux,
  siOpensuse,
  siAlmalinux,
  siKalilinux,
  siAlpinelinux,
  siLinux,
  siRockylinux,
} from 'simple-icons';
import type {
  Action,
  Activity,
  DiskInfo,
  Distro,
  Machine,
  Online,
  Snapshot,
} from '../shared';

export type Page =
  | 'distros'
  | 'install'
  | 'backup'
  | 'config'
  | 'storage'
  | 'health'
  | 'wslc'
  | 'system'
  | 'settings';
export type DialogSpec =
  | {
      kind: 'reviewConfig';
      action: Extract<
        Action,
        { kind: 'save' | 'saveDistro' | 'restoreDistro' }
      >;
      before: Record<string, string>;
      existing: boolean;
    }
  | { kind: 'confirm'; action: Action; text: string; danger?: boolean }
  | {
      kind: 'more' | 'move' | 'resize' | 'user' | 'unregister' | 'runtime';
      d: Distro;
    }
  | { kind: 'sparse'; d: Distro }
  | { kind: 'mount'; disk?: DiskInfo }
  | { kind: 'importInPlace' }
  | { kind: 'export'; name?: string }
  | { kind: 'import' }
  | { kind: 'install'; item: Online }
  | { kind: 'error'; title: string; name?: string; detail: string }
  | { kind: 'discard'; to: Page };
type Context = {
  s: Snapshot;
  configVersion: number;
  machine?: Machine;
  activity: Activity | null;
  go: (page: Page) => void;
  configure: (name: string) => void;
  show: (modal: DialogSpec | null) => void;
  notice: (message: string, err?: boolean) => void;
  setDirty: (value: boolean) => void;
  run: (action: Action) => Promise<boolean>;
  refresh: () => Promise<void>;
  syncing: boolean;
  confirm: (action: Action, text: string, danger?: boolean) => void;
};
export const Desk = createContext<Context>(null!);
export const useDesk = () => useContext(Desk);

export const message = (e: unknown) =>
  String(e instanceof Error ? e.message : e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );
export function bytes(n?: number) {
  if (n === undefined) return '未知';
  if (!n) return '0 B';
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${Number((n / 1024 ** i).toFixed(2))} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}
const brands: [RegExp, typeof siLinux][] = [
  [/ubuntu/i, siUbuntu],
  [/debian/i, siDebian],
  [/fedora/i, siFedora],
  [/arch/i, siArchlinux],
  [/suse/i, siOpensuse],
  [/kali/i, siKalilinux],
  [/alma/i, siAlmalinux],
  [/alpine/i, siAlpinelinux],
  [/rocky/i, siRockylinux],
];
export function Brand({ name }: { name: string }) {
  const logo = brands.find(([re]) => re.test(name))?.[1] ?? siLinux;
  return (
    <span
      className="distro-logo"
      style={{ backgroundColor: logo === siLinux ? '#354352' : `#${logo.hex}` }}
    >
      <svg viewBox="0 0 24 24" width="65%" fill="white" aria-hidden>
        <path d={logo.path} />
      </svg>
    </span>
  );
}
export function IconBtn({
  icon: Icon,
  title,
  onClick,
  disabled,
  spin,
}: {
  icon: LucideIcon;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  spin?: boolean;
}) {
  return (
    <button
      type="button"
      className="ico"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon className={spin ? 'spin' : ''} />
    </button>
  );
}
export function CopyButton({
  value,
  title = '复制',
}: {
  value: string;
  title?: string;
}) {
  const [ok, set] = useState(false);
  const timer = useRef<number>(0);
  const { notice } = useDesk();
  useEffect(() => {
    set(false);
    return () => clearTimeout(timer.current);
  }, [value]);
  return (
    <IconBtn
      title={ok ? '已复制' : title}
      icon={ok ? Check : Copy}
      disabled={!value}
      onClick={async () => {
        try {
          await window.desk.copy(value);
          set(true);
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => set(false), 1600);
        } catch (e) {
          notice(message(e), true);
        }
      }}
    />
  );
}
export function Header({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header>
      <h1>{title}</h1>
      <div className="line">{children}</div>
    </header>
  );
}
export function Empty({
  icon: Icon,
  text,
  children,
}: {
  icon: LucideIcon;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon size={32} />
      <span>{text}</span>
      {children}
    </div>
  );
}
export function Loading({ text = '正在读取' }: { text?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <LoaderCircle className="spin" />
      {text}…
    </div>
  );
}
export function SearchBox({
  value,
  set,
  placeholder = '搜索发行版',
}: {
  value: string;
  set: (v: string) => void;
  placeholder?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        !e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== 'f'
      )
        return;
      const el = input.current;
      // A modal may have its own search box over the page's search box.
      if (
        !el ||
        el.closest('dialog') !== document.querySelector('dialog[open]')
      )
        return;
      e.preventDefault();
      el.focus();
      el.select();
    }
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, []);
  function clear() {
    set('');
    input.current?.focus();
  }
  return (
    <div className="search">
      <label>
        <Search />
        <input
          ref={input}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-keyshortcuts="Control+F"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && value && !e.nativeEvent.isComposing) {
              e.preventDefault();
              clear();
            }
          }}
        />
        {!value && <kbd aria-hidden="true">Ctrl+F</kbd>}
      </label>
      {value && <IconBtn icon={X} title="清空" onClick={clear} />}
    </div>
  );
}
export function Modal({
  title,
  children,
  submit,
  button,
  disabled,
  danger,
  close,
  wide,
}: {
  title: string;
  children: ReactNode;
  submit?: () => void;
  button?: string;
  disabled?: boolean;
  danger?: boolean;
  close?: () => void;
  wide?: boolean;
}) {
  const { show, activity } = useDesk();
  const dismiss = close ?? (() => show(null));
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby="modal-title"
      onCancel={dismiss}
      onClick={(e) => {
        if (e.target === ref.current) dismiss();
      }}
    >
      <div className="modal">
        <div className="line split">
          <h2 id="modal-title">{title}</h2>
          <IconBtn title="关闭" icon={X} onClick={dismiss} />
        </div>
        <div className="modal-body">{children}</div>
        {button && (
          <footer>
            <button onClick={dismiss}>取消</button>
            <button
              className={danger ? 'danger' : 'primary'}
              onClick={submit}
              disabled={disabled || !!activity}
            >
              {button}
            </button>
          </footer>
        )}
      </div>
    </dialog>
  );
}
