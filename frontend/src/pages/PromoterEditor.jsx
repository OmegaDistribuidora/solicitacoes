import { useEffect, useRef, useState } from "react";
import { apiJson } from "../services/api";

const endpoint = "/modules/rota-promotor";
const identity = entry => JSON.stringify([entry.promotor, entry.codpromotor || null]);

function changesFor(rows, defaults) {
  const changes = [];
  const codes = new Map();
  for (const { original, values, removed } of rows) {
    const version = { sourceId: original?.sourceId, expectedUpdatedAt: original?.sourceUpdatedAt };
    if (removed) {
      changes.push({ action: "DELETE", ...version });
      continue;
    }
    const codcli = Number(values.codcli);
    if (!Number.isInteger(codcli) || codcli < 1 || codcli > 2147483647) {
      throw new Error("Informe um código de cliente válido em cada linha.");
    }
    const unchanged = original && Object.keys(defaults).every(key => String(original[key] ?? "") === String(values[key] ?? ""));
    if (codes.has(codcli) && (!unchanged || !codes.get(codcli))) {
      throw new Error(`O cliente ${codcli} aparece duas vezes. Corrija as linhas antes de salvar.`);
    }
    codes.set(codcli, unchanged);
    if (unchanged) continue;
    if (Boolean(values.frequencia?.trim()) !== Boolean(values.dia)) {
      throw new Error(`Cliente ${codcli}. Preencha frequência e dia juntos ou deixe ambos vazios.`);
    }
    const data = { ...values, codcli, dia: values.dia || null };
    changes.push(original ? { action: "UPDATE", ...version, data } : { action: "CREATE", data });
  }
  return changes;
}

export default function PromoterEditor({ token, days, defaults, onClose, onSaved }) {
  const [entries, setEntries] = useState(null);
  const [selected, setSelected] = useState("");
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const newCode = useRef(null);
  const promoters = new Map();
  for (const entry of entries || []) {
    if (entry.promotor) promoters.set(identity(entry), entry);
  }
  const dirty = rows.some(row => row.removed || row.values !== row.original);

  useEffect(() => {
    let active = true;
    apiJson(`${endpoint}/editor`, { token }).then(result => {
      if (active) setEntries(result.entries);
    }).catch(err => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [token]);

  function selectPromoter(key) {
    if (dirty && !window.confirm("Descartar as alterações ainda não salvas?")) return;
    setSelected(key);
    setError("");
    setRows(entries.filter(entry => identity(entry) === key).map(entry => ({
      key: entry.sourceId, original: entry, values: entry
    })));
  }

  function addRow() {
    const { promotor, codpromotor } = promoters.get(selected);
    setRows(current => [...current, { key: crypto.randomUUID(), values: { ...defaults, promotor, codpromotor } }]);
    requestAnimationFrame(() => newCode.current?.focus());
  }

  function update(key, field, value) {
    setRows(current => current.map(row => row.key === key
      ? { ...row, values: { ...row.values, [field]: value } }
      : row));
  }

  function remove(key) {
    setRows(current => current.flatMap(row => {
      if (row.key !== key) return [row];
      return row.original ? [{ ...row, removed: !row.removed }] : [];
    }));
  }

  async function save(event) {
    event.preventDefault();
    setError("");
    try {
      const changes = changesFor(rows, defaults);
      if (!changes.length) return onClose();
      const { promotor, codpromotor } = promoters.get(selected);
      setSaving(true);
      const result = await apiJson(`${endpoint}/lote`, {
        token, method: "POST", data: { promotor, codpromotor, changes }
      });
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  function close() {
    if (!saving && (!dirty || window.confirm("Descartar as alterações ainda não salvas?"))) onClose();
  }

  return (
    <div className="modal-backdrop">
      <form className="modal-card promoter-editor" role="dialog" aria-modal="true" aria-labelledby="editor-title" onSubmit={save}>
        <div className="modal-header">
          <h2 id="editor-title">Editar Promotor</h2>
          <button type="button" className="icon-btn" aria-label="Fechar" disabled={saving} onClick={close}>×</button>
        </div>
        <label>Promotor
          <select autoFocus disabled={!entries || saving} value={selected} onChange={event => selectPromoter(event.target.value)}>
            <option value="">{entries ? "Selecione um promotor" : error || "Carregando..."}</option>
            {[...promoters].map(([key, entry]) => (
              <option key={key} value={key}>{entry.promotor}{entry.codpromotor && ` · ${entry.codpromotor}`}</option>
            ))}
          </select>
        </label>
        {selected && <div className="table-wrap">
          <table>
            <thead><tr>
              <th>Código</th><th>Cliente</th><th>Área</th><th>Frequência</th><th>Dia</th>
              <th>Status</th><th>Observação</th><th>Ação</th>
            </tr></thead>
            <tbody>{rows.map(({ key, values, removed }, index) => {
              const field = name => ({
                value: values[name] ?? "",
                disabled: removed || saving,
                onChange: event => update(key, name, event.target.value)
              });
              return (
                <tr key={key} className={removed ? "removed" : ""}>
                  <td><input {...field("codcli")} ref={index === rows.length - 1 ? newCode : null}
                    aria-label="Código do cliente" type="number" min="1" required /></td>
                  <td><input {...field("cliente")} aria-label="Cliente" maxLength={500} /></td>
                  <td><input {...field("areaatuacao")} aria-label="Área" maxLength={500} /></td>
                  <td><input {...field("frequencia")} aria-label="Frequência" placeholder="1M" maxLength={500} /></td>
                  <td><select {...field("dia")} aria-label="Dia">
                    <option value="">—</option>{days.map(day => <option key={day}>{day}</option>)}
                  </select></td>
                  <td><select {...field("status")} aria-label="Status">
                    <option value="">—</option><option>Ativo</option><option>Inativo</option>
                  </select></td>
                  <td><input {...field("obs")} aria-label="Observação" maxLength={2000} /></td>
                  <td><button type="button" disabled={saving} onClick={() => remove(key)}
                    className={removed ? "secondary-btn compact-btn" : "danger-btn compact-btn"}>
                    {removed ? "Desfazer" : "Remover"}
                  </button></td>
                </tr>
              );
            })}</tbody>
          </table>
          <button type="button" className="secondary-btn compact-btn" onClick={addRow} disabled={saving}>+ Adicionar cliente</button>
        </div>}
        {error && <p role="alert" className="error-text">{error}</p>}
        <div className="modal-actions">
          {selected && <span>{rows.filter(row => !row.removed).length} clientes · {rows.filter(row => row.removed).length} a remover</span>}
          <button className="primary-btn" type="submit" disabled={!dirty || saving}>{saving ? "Salvando..." : "Salvar alterações"}</button>
          <button className="secondary-btn" type="button" disabled={saving} onClick={close}>Cancelar</button>
        </div>
      </form>
    </div>
  );
}
