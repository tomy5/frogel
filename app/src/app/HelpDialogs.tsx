import { TYPE_LABELS, COLUMN_TYPES } from "../shared/schema";
import { Modal } from "./Modal";
import { TypeIcon } from "./TypeIcon";
import { typeIconLabel, type TypeIconKind } from "../grid/typeIcons";
import { IS_MAC, SHORTCUTS, formatShortcut, type ShortcutId } from "./shortcuts";
import { canSaveToFiles } from "./localFile";
import { guideFunctions, guideLookupTable, guideOperators, guideSampleRow, type GuideGroup } from "../shared/formulaGuide";
import { locale, msg } from "../shared/i18n";
import { RichText } from "./RichText";

/** ヘルプの画面（どの窓を開いているか） */
export type HelpPage = "about" | "version" | "shortcuts" | "formula";

/** 人に紹介するためのページ（docs/about/。ビルドで about/ に載る。日本語の画面では日本語版、ほかの言語では英語版） */
const INTRO_URL = "https://tomy5.github.io/frogel/about/";
const introUrl = () => (locale === "ja" ? INTRO_URL : `${INTRO_URL}en/`);
/** 変更の履歴（docs/CHANGELOG.md。GitHub で読める形で開く） */
const CHANGELOG_URL = "https://github.com/tomy5/frogel/blob/main/docs/CHANGELOG.md";

/** キーの書き方の {mod} を、Mac では ⌘、ほかでは Ctrl+ にする */
const withMod = (keys: string) => keys.replace("{mod}", IS_MAC ? "⌘" : "Ctrl+");

function CloseFooter({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="btn primary" onClick={onClose}>
      {msg.help.close}
    </button>
  );
}

/** 「バージョン」：バージョンの番号・ビルドした日とコミット・番号の付け方（1.0.0 から正式版）・変更の履歴。言葉は言語ごと（日本語はバージョン、中国語は版本、英語・フランス語は Version） */
export function VersionDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const { version, date, commit, released } = __APP_BUILD__;
  return (
    <Modal title={h.versionTitle} closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help" data-testid="app-version">
        <p className="help-lead">
          <RichText text={h.versionLine(version)} />
        </p>
        {!released && <p data-testid="version-after">{h.versionAfter(version)}</p>}
        <p className="help-version">{h.versionBuild(date, commit)}</p>
        <p>
          <RichText text={h.changelog(CHANGELOG_URL)} />
        </p>
      </div>
    </Modal>
  );
}

/** 「Frogel について」：このアプリの趣旨と目的、考え方 */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const types = COLUMN_TYPES.map((t) => TYPE_LABELS[t]).join(h.typeSeparator);
  const points: [string, string][] = [
    [h.typedTitle, h.typedText(types)],
    [h.fastTitle, h.fastText],
    [h.namesTitle, h.namesText],
    [h.correctTitle, h.correctText],
  ];
  return (
    <Modal title={msg.commands.about} wide closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">
          <RichText text={h.aboutLead} />
        </p>
        <p>
          <RichText text={h.aboutIntro(introUrl())} />
        </p>

        <h3>{h.principlesTitle}</h3>
        <ul className="help-points">
          {points.map(([title, text]) => (
            <li key={title}>
              <strong>{title}</strong>
              <span>
                <RichText text={text} />
              </span>
            </li>
          ))}
        </ul>

        <h3>{h.typeIconsTitle}</h3>
        <p>{h.typeIconsText}</p>
        <ul className="type-legend" data-testid="type-legend">
          {(["text", "number", "currency", "date", "datetime", "boolean", "choice", "auto", "formula"] as TypeIconKind[]).map((kind) => (
            <li key={kind}>
              <TypeIcon kind={kind} />
              <span>
                {typeIconLabel(kind)}
                {kind === "currency" && h.typeIconCurrency}
                {kind === "formula" && h.typeIconFormula}
              </span>
            </li>
          ))}
        </ul>

        <h3>{h.preventTitle}</h3>
        <table className="help-table">
          <thead>
            <tr>
              <th scope="col">{h.preventUsual}</th>
              <th scope="col">{h.preventOurs}</th>
            </tr>
          </thead>
          <tbody>
            {h.preventRows.map(([usual, ours]) => (
              <tr key={usual}>
                <td>{usual}</td>
                <td>{ours}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>{h.notMakingTitle}</h3>
        <p>{h.notMakingText}</p>

        <h3>{h.dataTitle}</h3>
        <p>{canSaveToFiles() ? h.dataFiles : h.dataDownload}</p>

        <h3>{h.licenseTitle}</h3>
        <p>
          <RichText text={h.licenseText(`${import.meta.env.BASE_URL}licenses.txt`)} />
        </p>
      </div>
    </Modal>
  );
}

/** ショートカットキーの一覧に出す操作（並べる順。名前は msg.help.shortcutLabels） */
const SHORTCUT_ORDER: ShortcutId[] = [
  "commandPalette", "find", "replace", "findNext", "findPrevious", "newBook", "open", "save", "saveAs", "download",
  "undo", "redo", "cut", "copy", "paste", "addRows", "deleteRows", "addColumns", "deleteColumns", "columnSettings",
  "textPanel", "moveColumnsLeft", "moveColumnsRight", "sortAscending", "sortDescending", "sortMulti", "filter", "fillDown",
  "insertToday", "insertNow", "toggleTheme", "transpose", "toggleRibbon", "newTable", "previousTable", "nextTable",
  "moveTableUp", "moveTableDown", "zoomIn", "zoomOut", "zoomReset",
];

/** キーと説明の表（表の上・左のテーブルの一覧） */
function KeyTable({ caption, rows }: { caption: string; rows: readonly (readonly string[])[] }) {
  return (
    <table className="help-table">
      <caption>{caption}</caption>
      <tbody>
        {rows.map(([keys, what]) => (
          <tr key={keys}>
            <td>
              <kbd>{withMod(keys!)}</kbd>
            </td>
            <td>{what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** ショートカットキーの一覧 */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  return (
    <Modal title={msg.ribbon.shortcutList} wide closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">
          <RichText text={h.shortcutsLead(formatShortcut(SHORTCUTS.commandPalette))} />
        </p>
        <div className="help-columns">
          <table className="help-table">
            <caption>{h.shortcutsOperations}</caption>
            <tbody>
              {/* 手元のファイルに保存できるブラウザでは、ダウンロードはない */}
              {SHORTCUT_ORDER.filter((id) => !(id === "download" && canSaveToFiles())).map((id) => (
                <tr key={id}>
                  <td>{h.shortcutLabels[id]}</td>
                  <td>
                    <kbd>{formatShortcut(SHORTCUTS[id])}</kbd>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <KeyTable caption={h.shortcutsGrid} rows={h.gridKeys} />
          <KeyTable caption={h.shortcutsList} rows={h.listKeys} />
        </div>
      </div>
    </Modal>
  );
}

/** 書き方・説明・例と結果の表（計算の記号と、関数の分類ごと） */
function GuideTable({ group, caption = true }: { group: GuideGroup; caption?: boolean }) {
  const h = msg.help;
  return (
    <table className="help-table formula-guide" aria-label={group.title}>
      {caption && <caption>{group.title}</caption>}
      <thead>
        <tr>
          <th scope="col">{h.formulaHeadUsage}</th>
          <th scope="col">{h.formulaHeadDescription}</th>
          <th scope="col">{h.formulaHeadExample}</th>
        </tr>
      </thead>
      <tbody>
        {group.entries.map((e) => (
          <tr key={e.name}>
            <td>
              <code>{e.usage}</code>
            </td>
            <td>{e.description}</td>
            <td>
              <code>{e.example}</code> → <strong>{e.result}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 「数式の書き方」：計算列の数式の決まりと、使える関数の一覧 */
export function FormulaGuideDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const sample = guideSampleRow();
  const lookup = guideLookupTable();
  return (
    <Modal title={msg.commands.formulaGuide} wide closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help" data-testid="formula-guide">
        <p className="help-lead">{h.formulaLead}</p>
        <h3>{h.formulaRulesTitle}</h3>
        <ul>
          {[...h.formulaRules, h.formulaEditorKeys(IS_MAC ? "⌘Enter" : "Ctrl+Enter")].map((rule) => (
            <li key={rule}>
              <RichText text={rule} />
            </li>
          ))}
        </ul>
        <h3>{h.formulaSampleTitle}</h3>
        <p>{h.formulaSampleText}</p>
        <div className="formula-sample">
          <table className="help-table">
            <thead>
              <tr>
                {sample.map((c) => (
                  <th key={c.name} scope="col">
                    {c.name}
                    <span className="formula-sample-type">{TYPE_LABELS[c.type]}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {sample.map((c) => (
                  <td key={c.name}>{c.value === "" ? h.formulaEmpty : c.type === "currency" ? `¥${c.value}` : c.value}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p>{h.formulaLookupSampleText}</p>
        <div className="formula-sample">
          <table className="help-table" data-testid="formula-lookup-sample">
            <caption>{lookup.name}</caption>
            <thead>
              <tr>
                {lookup.columns.map((c) => (
                  <th key={c.name} scope="col">
                    {c.name}
                    <span className="formula-sample-type">{TYPE_LABELS[c.type]}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lookup.rows.map((r) => (
                <tr key={r[0]}>
                  {lookup.columns.map((c, i) => (
                    <td key={c.name}>{c.type === "currency" ? `¥${r[i]}` : r[i]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>{h.formulaOperatorsTitle}</h3>
        <GuideTable group={guideOperators()} caption={false} />
        <h3>{h.formulaFunctionsTitle}</h3>
        {guideFunctions().map((g) => (
          <GuideTable key={g.title} group={g} />
        ))}
      </div>
    </Modal>
  );
}
