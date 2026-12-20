import { api } from '../api.js';
import { h, icon, clear, dialog, confirmDialog, guarded, chip } from '../ui.js';

/** Workflows: the stages a ticket moves through (the last one means closed) and the extra fields it carries. */
export const loadWorkflows = async () => api('/pipelines');

const TYPES = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['select', 'Choice'], ['checkbox', 'Yes / no']];

function editor(wf, onSaved) {
  const isNew = !wf;
  const name = h('md-outlined-text-field', { label: 'Name', value: wf?.name ?? '' });
  const stages = (wf?.stages ?? [{ label: 'To do' }, { label: 'Doing' }, { label: 'Done' }]).map((s) => ({ ...s }));
  const fields = (wf?.fields ?? []).map((f) => ({ ...f, options: [...(f.options ?? [])] }));
  const stageBox = h('div', { class: 'wf-list' }), fieldBox = h('div', { class: 'wf-list' });
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; draw(); };
  const draw = () => {
    clear(stageBox).append(...stages.map((s, i) => {
      const f = h('md-outlined-text-field', { label: i === stages.length - 1 ? 'Last stage (closes the ticket)' : 'Stage ' + (i + 1), value: s.label, class: 'grow' }); f.addEventListener('input', () => { s.label = f.value; });
      return h('div', { class: 'wf-row' }, f, h('md-icon-button', { 'aria-label': 'Move up', disabled: !i, onclick: () => move(stages, i, -1) }, icon('arrow_upward')), h('md-icon-button', { 'aria-label': 'Move down', disabled: i === stages.length - 1, onclick: () => move(stages, i, 1) }, icon('arrow_downward')),
        h('md-icon-button', { 'aria-label': 'Remove stage', disabled: stages.length <= 2, onclick: () => { stages.splice(i, 1); draw(); } }, icon('close')));
    }));
    clear(fieldBox).append(...(fields.length ? fields.map((f, i) => {
      const label = h('md-outlined-text-field', { label: 'Field name', value: f.label, class: 'grow' }); label.addEventListener('input', () => { f.label = label.value; });
      const type = h('md-outlined-select', { label: 'Type' }, TYPES.map(([v, l]) => h('md-select-option', { value: v, selected: f.type === v }, h('div', { slot: 'headline' }, l)))); type.addEventListener('change', () => { f.type = type.value; draw(); });
      const opts = f.type === 'select' && (() => { const o = h('md-outlined-text-field', { label: 'Choices, separated by commas', value: (f.options ?? []).join(', '), class: 'grow' }); o.addEventListener('input', () => { f.options = o.value.split(',').map((x) => x.trim()).filter(Boolean); }); return o; })();
      return h('div', { class: 'wf-field' }, h('div', { class: 'wf-row' }, label, type, h('md-icon-button', { 'aria-label': 'Remove field', onclick: () => { fields.splice(i, 1); draw(); } }, icon('close'))), opts);
    }) : [h('p', { class: 'muted s' }, 'No extra fields. Add things like “Room”, “Cost” or “Vendor”.')]));
  };
  draw();
  const body = h('div', { class: 'form' }, name, h('div', { class: 'label' }, 'Stages, in order'), stageBox, h('div', {}, h('md-text-button', { onclick: () => { stages.splice(stages.length - 1, 0, { label: '' }); draw(); } }, icon('add'), 'Add a stage')),
    h('div', { class: 'label' }, 'Extra fields'), fieldBox, h('div', {}, h('md-text-button', { onclick: () => { fields.push({ label: '', type: 'text' }); draw(); } }, icon('add'), 'Add a field')));
  const save = async (moveStages) => {
    const payload = { name: name.value, stages: stages.map((s) => (s.id ? { id: s.id, label: s.label } : { label: s.label })), fields: fields.filter((f) => f.label.trim()).map((f) => ({ ...(f.id && { id: f.id }), label: f.label, type: f.type, ...(f.type === 'select' && { options: f.options }) })), ...(moveStages && { moveStages }) };
    try { const r = await api(isNew ? '/pipelines' : '/pipelines/' + wf.id, { method: isNew ? 'POST' : 'PATCH', body: payload }); close(); onSaved(r.pipeline); }
    catch (e) {
      const m = /Choose where they should go/.test(e.message) && wf;   // removed a stage that still has tickets in it: ask where they go
      if (!m) return void (await guarded(async () => { throw e; }));
      const kept = stages.filter((s) => s.id);
      const gone = wf.stages.filter((s) => !kept.some((k) => k.id === s.id));
      const target = h('md-outlined-select', { label: 'Move them to' }, kept.map((s) => h('md-select-option', { value: s.id, selected: s.id === kept[0]?.id }, h('div', { slot: 'headline' }, s.label))));
      const d = dialog({ title: 'Tickets are in a removed stage', content: h('div', { class: 'form' }, h('p', {}, `Some tickets are in ${gone.map((g) => `“${g.label}”`).join(', ')}. Where should they go?`), target), actions: [h('md-text-button', { onclick: () => d.close() }, 'Cancel'),
        h('md-filled-button', { onclick: () => { d.close(); save(Object.fromEntries(gone.map((g) => [g.id, target.value]))); } }, 'Move and save')] });
    }
  };
  const { close } = dialog({ title: isNew ? 'New workflow' : 'Edit workflow', fullscreen: true, content: body, actions: [h('md-text-button', { onclick: () => close() }, 'Cancel'), h('md-filled-button', { onclick: () => save() }, 'Save')] });
}

/** The list of workflows, with edit, make-default and delete. */
export async function workflowsDialog(onChanged = () => {}) {
  const j = await guarded(loadWorkflows); if (!j) return;
  const box = h('div', { class: 'list' });
  const redraw = async () => {
    const r = await guarded(loadWorkflows); if (!r) return; onChanged();
    clear(box).append(...r.pipelines.map((w) => h('div', { class: 'row static', style: 'grid-template-columns:1fr auto' },
      h('div', {}, h('div', { class: 't' }, w.name), h('div', { class: 's' }, w.isDefault && chip('default for tickets', 'ok'), r.promote === w.id && chip('used when a task becomes a ticket'), w.stages.map((s) => s.label).join(' → '), w.fields.length ? ` · ${w.fields.length} field${w.fields.length === 1 ? '' : 's'}` : '')),
      h('div', { class: 'acts' }, h('md-text-button', { onclick: () => editor(w, redraw) }, 'Edit'),
        !w.isDefault && h('md-text-button', { onclick: async () => { if (await guarded(() => api(`/pipelines/${w.id}/default`, { method: 'POST' }), 'Default changed')) redraw(); } }, 'Make default'),
        r.promote !== w.id && h('md-text-button', { onclick: async () => { if (await guarded(() => api('/pipelines/promote', { method: 'PUT', body: { id: w.id } }), 'Tasks will use this')) redraw(); } }, 'Use for tasks'),
        !w.isDefault && r.promote !== w.id && h('md-text-button', { class: 'danger', onclick: async () => { if (await confirmDialog('Delete this workflow?', w.name, 'Delete')) if (await guarded(() => api('/pipelines/' + w.id, { method: 'DELETE' }), 'Deleted')) redraw(); } }, 'Delete')))));
  };
  const { close } = dialog({ title: 'Workflows', fullscreen: true, dismissable: true, content: h('div', { class: 'form' }, h('p', { class: 'muted' }, 'A workflow is the set of stages a ticket moves through, plus any extra fields it carries. A task that gets a stage or is partly done becomes a ticket in the “used for tasks” workflow.'), box,
    h('div', {}, h('md-filled-tonal-button', { onclick: () => editor(null, redraw) }, icon('add'), 'New workflow'))), actions: [h('md-filled-button', { onclick: () => close() }, 'Done')] });
  await redraw();
}
