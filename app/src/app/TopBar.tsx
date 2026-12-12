// 上の帯：アプリの名前・ブックの名前・保存の状態・操作を探す・テーマ・言語

import { LOCALES, msg, type Locale } from "../shared/i18n";
import type { BookInfo, SaveStatus } from "../shared/protocol";
import { saveLabel } from "./appText";
import type { ColorScheme } from "./colorScheme";
import type { Busy } from "./actions/context";
import type { BookFilesState } from "./files/bookFiles";
import { MoonIcon, SearchIcon, SunIcon } from "./icons";
import { LocaleMenu } from "./LocaleMenu";
import { SHORTCUTS, formatShortcut, withShortcut } from "./shortcuts";

export function TopBar({
  book,
  ready,
  save,
  canWriteInPlace,
  fileTarget,
  downloaded,
  savingInBackground,
  headerTask,
  colorScheme,
  localeChoices,
  uiLocale,
  onPalette,
  onToggleColorScheme,
  onLocale,
  focusGrid,
}: {
  book: BookInfo;
  /** 計算エンジンの準備ができたか（できるまで保存の状態は出さない） */
  ready: boolean;
  save: SaveStatus;
  /** 手元のファイルに直接保存できるか（Chrome・Edge） */
  canWriteInPlace: boolean;
  fileTarget: BookFilesState["target"];
  downloaded: boolean;
  savingInBackground: boolean;
  /** 保存の状態の所に出す、時間のかかる処理 */
  headerTask: Busy | null;
  colorScheme: ColorScheme;
  localeChoices: readonly Locale[];
  uiLocale: Locale;
  onPalette: () => void;
  onToggleColorScheme: () => void;
  onLocale: (locale: Locale) => void;
  focusGrid: () => void;
}) {
  return (
    <div className="topbar">
      <h1 className="app-title">
        <img className="app-icon" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={22} height={22} />
        Frogel
      </h1>
      {book.named && (
        <span className="book-title" data-testid="book-name" title={msg.app.bookName}>
          {book.name}
        </span>
      )}
      {ready && (
        <>
          {canWriteInPlace && fileTarget?.handle && (
            <span className="save-target" data-testid="save-target" title={msg.app.saveTarget(fileTarget.name)}>
              {fileTarget.name}
            </span>
          )}
          <span className={`save-status ${headerTask || savingInBackground ? "saving" : save}`} data-testid="save-status" data-status={headerTask || savingInBackground ? "saving" : save}>
            {/* 保存先のファイルがなく、まだ保存（ダウンロード）していないブックで、変更がなければ何も出さない */}
            {headerTask
              ? headerTask.label + (headerTask.total > 0 && headerTask.loaded < headerTask.total ? ` ${Math.floor((headerTask.loaded / headerTask.total) * 100)}%` : "")
              : savingInBackground
                ? msg.app.savingProgress
                : save === "saved" && !fileTarget?.handle && !downloaded
                  ? ""
                  : saveLabel(save)}
          </span>
        </>
      )}
      <span className="spacer" />
      <button type="button" className="palette-button" onClick={onPalette}>
        <SearchIcon />
        <span>{msg.palette.title}</span>
        <kbd>{formatShortcut(SHORTCUTS.commandPalette)}</kbd>
      </button>
      {/* 画面そのものの設定（ブックには入れず、ブラウザに覚える）は、どのタブを開いていてもすぐ切り替えられるように上の帯の右端に置く
          （操作を探す・テーマ・言語の順。2026-12-10 に開発者が決めた） */}
      {/* テーマのスイッチ。左が太陽（ライト）、右が月（ダーク）で、つまみが今のテーマの上に乗る */}
      <button
        type="button"
        className="theme-button"
        role="switch"
        aria-checked={colorScheme === "dark"}
        aria-label={msg.app.theme}
        data-theme-value={colorScheme}
        title={withShortcut(msg.app.theme, "toggleTheme")}
        onClick={() => {
          onToggleColorScheme();
          focusGrid();
        }}
      >
        <span className={`theme-switch ${colorScheme}`} aria-hidden="true">
          <span className="theme-switch-knob" />
          <SunIcon size={14} />
          <MoonIcon size={14} />
        </span>
      </button>
      {/* 言語の切り替え。言語の名前はそれぞれの言語で書く（どの言語の画面からでも自分の言語を見つけられるように） */}
      {localeChoices.length > 1 && (
        <LocaleMenu
          current={uiLocale}
          choices={LOCALES.filter((l) => localeChoices.includes(l.id))}
          onChoose={onLocale}
          onDone={focusGrid}
        />
      )}
    </div>
  );
}
