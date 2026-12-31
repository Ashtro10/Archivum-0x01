// CLU Stage 6: task lists that are kept. A list card (draw's list mark) lived only in memory and was gone after a
// restart, and the model could only say it had changed a list. Here each list is saved in Data/tasklists.json
// (atomic writes with a .bak, like the rest of CLU's data), and every change goes through one place:
// - the task_list tool (create, add, edit, tick, untick, remove, show, delete), which reads back what it saved;
// - the card on screen: a tick, an add or an edit there is saved to the list of the same title.
// When a list is on screen and CLU changes it, the card follows.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { writeJson } from './store.mjs';

export const TASK_MAX = { lists: 50, items: 30, text: 120, title: 60, shown: 12 };
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const key = (s) => clean(s, 200).toLowerCase();
const STOP = new Set(['the', 'a', 'an', 'to', 'my', 'on', 'of', 'and', 'for', 'in', 'at', 'it', 'as', 'is']);
const words = (s) => key(s).match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w)) ?? [];

/** file: the JSON file. now(): the time. → the store: { lists, find, create, change, remove, flush }. */
export function createTaskLists({ file, now = () => Date.now() } = {}) {
  let data = { lists: [] };
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(j?.lists)) data = j; } catch (e) {
    if (e.code !== 'ENOENT') { try { fs.renameSync(file, `${file}.corrupt-${now()}`); } catch {} }
  }
  let saving = Promise.resolve();
  const save = () => { saving = writeJson(file, data, { backup: true }); return saving; };
  const view = (l) => l && { id: l.id, title: l.title, items: l.items.map((it) => ({ ...it })), updated: l.updated };

  /** The list by its title (exact, then one containing it, or it containing the title), else the latest one. */
  function find(title) {
    const ls = data.lists;
    if (!ls.length) return null;
    if (!title) return [...ls].sort((a, b) => b.updated - a.updated)[0];
    const t = key(title).replace(/\s*(list|tasks?)$/, '').trim();
    return ls.find((l) => key(l.title) === key(title)) ?? ls.find((l) => key(l.title).replace(/\s*(list|tasks?)$/, '').trim() === t)
      ?? ls.find((l) => key(l.title).includes(t) || t.includes(key(l.title))) ?? null;
  }
  /** Which item: a number from 1, or the item that shares the most words with the text. Ambiguous or none → error. */
  function which(l, item) {
    const n = typeof item === 'number' ? item : /^\s*#?\d+\s*$/.test(String(item)) ? Number(String(item).replace(/\D/g, '')) : NaN;
    if (Number.isInteger(n)) { if (n >= 1 && n <= l.items.length) return n - 1; throw new Error(`“${l.title}” has ${l.items.length} items: there is no number ${n}.`); }
    const q = new Set(words(item));
    if (!q.size) throw new Error('Say which item (its words or its number).');
    const exact = l.items.findIndex((it) => key(it.text) === key(item));
    if (exact >= 0) return exact;
    const scored = l.items.map((it, i) => ({ i, s: words(it.text).filter((w) => q.has(w)).length })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    if (!scored.length) throw new Error(`Nothing on “${l.title}” matches “${clean(item, 60)}”. Its items: ${l.items.map((it, k) => `${k + 1}. ${it.text}`).join('; ')}.`);
    if (scored[1] && scored[1].s === scored[0].s) throw new Error(`“${clean(item, 60)}” matches more than one item: ${scored.filter((x) => x.s === scored[0].s).map((x) => `${x.i + 1}. ${l.items[x.i].text}`).join('; ')}. Say which by its number.`);
    return scored[0].i;
  }
  return {
    lists: () => data.lists.map(view),
    find: (title) => view(find(title)),
    create(title, items = []) {
      const t = clean(title, TASK_MAX.title) || 'Tasks';
      if (find(t) && key(find(t).title) === key(t)) throw new Error(`There is already a list called “${find(t).title}”. Add to it, or give the new one another name.`);
      if (data.lists.length >= TASK_MAX.lists) throw new Error(`There are already ${TASK_MAX.lists} lists. Delete one first.`);
      const its = items.map((x) => clean(x, TASK_MAX.text)).filter(Boolean).slice(0, TASK_MAX.items);
      const l = { id: `tl${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: t, items: its.map((text) => ({ text, done: false, at: now() })), created: now(), updated: now() };
      data.lists.push(l); save();
      return view(l);
    },
    /** One change: { op: add|edit|tick|untick|remove, item?, text? } on the list with this title. → { list, what }. */
    change(title, { op, item, text } = {}) {
      const l = find(title);
      if (!l) throw new Error(title ? `There is no list called “${clean(title, 60)}”.${data.lists.length ? ` The lists: ${data.lists.map((x) => `“${x.title}”`).join(', ')}.` : ''}` : 'There are no task lists yet: create one first.');
      let what;
      if (op === 'add') {
        const adds = (Array.isArray(text) ? text : [text]).map((x) => clean(x, TASK_MAX.text)).filter(Boolean);
        if (!adds.length) throw new Error('Say what to add.');
        if (l.items.length + adds.length > TASK_MAX.items) throw new Error(`“${l.title}” can hold ${TASK_MAX.items} items.`);
        for (const a of adds) l.items.push({ text: a, done: false, at: now() });
        what = `added ${adds.map((a) => `“${a}”`).join(', ')}`;
      } else {
        const i = which(l, item), it = l.items[i];
        if (op === 'edit') { const t = clean(text, TASK_MAX.text); if (!t) throw new Error('Say the new words.'); what = `changed “${it.text}” to “${t}”`; it.text = t; }
        else if (op === 'tick') { what = it.done ? `“${it.text}” was already done` : `ticked off “${it.text}”`; it.done = true; it.doneAt = now(); }
        else if (op === 'untick') { what = `“${it.text}” is not done`; it.done = false; delete it.doneAt; }
        else if (op === 'remove') { what = `removed “${it.text}”`; l.items.splice(i, 1); }
        else throw new Error(`Unknown change: ${op}.`);
      }
      l.updated = now(); save();
      return { list: view(l), what };
    },
    remove(title) { const l = find(title); if (!l) throw new Error(`There is no list called “${clean(title, 60)}”.`); data.lists = data.lists.filter((x) => x !== l); save(); return l.title; },
    flush: () => saving,
  };
}

/** A list in words for the model, read back from what was saved. */
export const describe = (l) => `“${l.title}” (${l.items.length} item${l.items.length === 1 ? '' : 's'}): ${l.items.map((it, k) => `${k + 1}. ${it.text}${it.done ? ' [done]' : ''}`).join('; ') || 'empty'}`;

/**
 * The model's tool. store: createTaskLists(). show(list) → draws it as a card (or updates the card already up).
 */
export function taskListTool({ store, show = async () => false }) {
  return {
    name: 'task_list', label: 'task list',
    description: "The user's task lists, saved on this computer and kept after a restart (a to-do list, a weekly plan, a checklist). op: create (title, items), add (text: one or more), edit (item, text), tick / untick (item: its words or number), remove (item), show, lists (all of them), delete. Every change is saved and read back; it is shown on screen as a card they can tick and edit. Use this for any list they want kept, and never say a list changed without calling it.",
    parameters: z.object({
      op: z.enum(['create', 'add', 'edit', 'tick', 'untick', 'remove', 'show', 'lists', 'delete']),
      title: z.string().max(TASK_MAX.title).optional().describe("The list's name; leave out for the latest one"),
      items: z.array(z.string().min(1).max(TASK_MAX.text)).max(TASK_MAX.items).optional().describe('create: the items'),
      item: z.union([z.string().max(TASK_MAX.text), z.number().int()]).optional().describe('edit, tick, untick, remove: which item (its words or its number from 1)'),
      text: z.union([z.string().max(TASK_MAX.text), z.array(z.string().max(TASK_MAX.text)).max(TASK_MAX.items)]).optional().describe('add: the new item(s); edit: the new words'),
    }),
    execute: async ({ op, title, items, item, text }, ctx) => {
      if (op === 'lists') { const ls = store.lists(); return ls.length ? ls.map(describe).join('\n') : 'There are no task lists yet.'; }
      if (op === 'delete') return `Deleted the list “${store.remove(title)}”.`;
      let l, what;
      if (op === 'create') { l = store.create(title, items ?? []); what = 'created'; }
      else if (op === 'show') { l = store.find(title); if (!l) throw new Error(title ? `There is no list called “${title}”.` : 'There are no task lists yet.'); what = 'shown'; }
      else ({ list: l, what } = store.change(title, { op, item, text }));
      await store.flush();
      const shown = await show(l, ctx).catch(() => false);
      return `Saved: ${what}. ${describe(l)}.${shown ? ' It is on screen.' : ''}${l.items.length > TASK_MAX.shown ? ` (The card shows the first ${TASK_MAX.shown}.)` : ''}`;
    },
  };
}

/** The card for a list: draw's list mark (its first items). */
export const cardOf = (l) => ({ kind: 'list', title: l.title.slice(0, 60), items: l.items.slice(0, TASK_MAX.shown).map((it) => it.text), done: l.items.slice(0, TASK_MAX.shown).map((it) => it.done) });
export const defaultFile = (dir) => path.join(dir, 'tasklists.json');
