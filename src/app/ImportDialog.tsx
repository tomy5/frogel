import type { CsvPreview, ImportColumnSpec, ImportFailure } from "../shared/protocol";
import { COLUMN_TYPES, TYPE_LABELS, type ColumnType } from "../shared/schema";
import { Modal } from "./Modal";

const nf = new Intl.NumberFormat("ja-JP");

/** 推定した型から変えた列は、書式と選択肢を読み込み側に任せる */
export function specsFor(preview: CsvPreview, types: readonly ColumnType[]): ImportColumnSpec[] {
  return preview.columns.map((c, i) => {
    const type = types[i] ?? c.type;
    return type === c.type ? { type, format: c.format, options: c.options } : { type };
  });
}

type TypesProps = {
  preview: CsvPreview;
  types: ColumnType[];
  onChangeType: (index: number, type: ColumnType) => void;
  onImport: () => void;
  onCancel: () => void;
};

/** 読み込む前に、列ごとの型を確かめる */
export function ImportTypesDialog({ preview, types, onChangeType, onImport, onCancel }: TypesProps) {
  return (
    <Modal
      title={`「${preview.tableName}」の列の型を確かめてください`}
      wide
      onClose={onCancel}
      footer={
        <>
          <span className="modal-note">
            先頭{nf.format(preview.rowsScanned)}行から型を推定しました（文字コード：{preview.encoding}）
          </span>
          <button type="button" className="btn" onClick={onCancel}>
            キャンセル
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={onImport}>
            読み込む
          </button>
        </>
      }
    >
      <p className="modal-lead">
        型を決めておくと、合わない値（数値の列の文字など）が入るのを防げます。あとから右の列の設定でも変えられます。
      </p>
      <div className="import-columns">
        <table>
          <thead>
            <tr>
              <th scope="col">列名</th>
              <th scope="col">型</th>
              <th scope="col">値の例</th>
            </tr>
          </thead>
          <tbody>
            {preview.columns.map((c, i) => (
              <tr key={i}>
                <th scope="row">{c.name}</th>
                <td>
                  <select
                    aria-label={`「${c.name}」の型`}
                    value={types[i]}
                    onChange={(e) => onChangeType(i, e.target.value as ColumnType)}
                  >
                    {COLUMN_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                        {t === c.type ? "（推定）" : ""}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="samples">{c.samples.length > 0 ? c.samples.join("、") : "（空）"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

type FailuresProps = {
  rowCount: number;
  failures: ImportFailure[];
  onAccept: () => void;
  onRetry: () => void;
};

/** 型に合わなかった値の報告。空値にして読み込むか、型を選び直すかを選ぶ */
export function ImportFailuresDialog({ rowCount, failures, onAccept, onRetry }: FailuresProps) {
  const total = failures.reduce((n, f) => n + f.count, 0);
  return (
    <Modal
      title="型に合わない値がありました"
      onClose={onRetry}
      footer={
        <>
          <button type="button" className="btn" onClick={onRetry}>
            型を選び直す
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={onAccept}>
            空値にして読み込む
          </button>
        </>
      }
    >
      <p className="modal-lead">
        {nf.format(rowCount)}行のうち、{nf.format(total)}個の値が列の型として読めませんでした。
        このまま読み込むと、それらのセルは空値になります。
      </p>
      <ul className="failure-list">
        {failures.map((f) => (
          <li key={f.columnName}>
            <strong>
              「{f.columnName}」（{TYPE_LABELS[f.type]}）：{nf.format(f.count)}件
            </strong>
            <span className="examples">
              例：
              {f.examples.map((e) => `${nf.format(e.row)}行目「${e.value}」`).join("、")}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
