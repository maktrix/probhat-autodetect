// @vitest-environment jsdom
/**
 * The draft switcher: the panel that lists the drafts and lets the user move
 * between them.
 *
 * The switcher owns no draft semantics — the {@link DraftStore} does — and it
 * never touches the editor. It reports the name the user picked through its
 * handlers, and the application does the saving and loading. So these tests
 * drive the switcher with a store and a callback, and never touch
 * CodeMirror.
 *
 * What has to hold:
 *
 *   1. **The list shows the drafts**, with the open one marked.
 *   2. **Each action reports the right name.** Opening reports the draft's
 *      own name; creating reports the typed name; renaming reports both the
 *      old and the new one.
 *   3. **An empty name is not an action.** The user cannot create or rename
 *      a draft to nothing.
 *   4. **The panel closes on Escape and on a click on the backdrop**, the
 *      same way the settings drawer does.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { DraftStore, loadDraftStore, memoryStorage } from '../src/editor/drafts';
import {
  createDraftSwitcher,
  type DraftSwitcher,
  type DraftSwitcherHandlers,
} from '../src/editor/draftswitcher';

describe('the draft switcher', () => {
  let parent: HTMLElement;
  let store: DraftStore;
  let switcher: DraftSwitcher;
  let handlers: {
    opened: string[];
    created: string[];
    deleted: string[];
    renamed: [string, string][];
  };

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);

    store = new DraftStore(memoryStorage());
    store.save('main', 'the main draft');
    store.save('notes', 'the notes draft');

    handlers = { opened: [], created: [], deleted: [], renamed: [] };

    const record: DraftSwitcherHandlers = {
      onOpen: (name) => handlers.opened.push(name),
      onCreate: (name) => handlers.created.push(name),
      onDelete: (name) => handlers.deleted.push(name),
      onRename: (from, to) => handlers.renamed.push([from, to]),
    };

    switcher = createDraftSwitcher(parent, store, record);
  });

  afterEach(() => {
    switcher.destroy();
    parent.remove();
  });

  /**
   * Find a button in the panel by its text.
   */
  function button(label: string): HTMLButtonElement {
    const found = Array.from(
      switcher.element.querySelectorAll('button'),
    ).filter((b) => b.textContent === label);
    if (found.length !== 1) {
      throw new Error(`expected exactly one button labelled “${label}”`);
    }
    return found[0]!;
  }

  /**
   * Find the row for a draft.
   */
  function row(name: string): HTMLElement {
    const found = switcher.element.querySelector<HTMLElement>(
      `.draft-panel__list-item[data-draft="${name}"]`,
    );
    if (!found) throw new Error(`no row for the draft ${name}`);
    return found;
  }

  it('starts hidden', () => {
    expect(switcher.visible).toBe(false);
  });

  it('shows the panel when it is opened', () => {
    switcher.open();
    expect(switcher.visible).toBe(true);
  });

  it('lists every draft', () => {
    switcher.open();

    const names = Array.from(
      switcher.element.querySelectorAll<HTMLElement>('.draft-panel__list-item'),
    ).map((item) => item.dataset.draft);

    expect(names.sort()).toEqual(['main', 'notes']);
  });

  it('marks the open draft', () => {
    switcher.open();

    const open = row('main').querySelector('.draft-panel__list-open');
    expect(open?.getAttribute('aria-current')).toBe('true');
    expect(open?.classList.contains('draft-panel__list-open--current')).toBe(true);

    const other = row('notes').querySelector('.draft-panel__list-open');
    expect(other?.getAttribute('aria-current')).toBe('false');
  });

  it('says so when there are no drafts', () => {
    const empty = new DraftStore(memoryStorage());
    const panel = createDraftSwitcher(parent, empty, {});
    panel.open();

    expect(
      panel.element.querySelector('.draft-panel__list-empty')?.textContent,
    ).toContain('no drafts');

    panel.destroy();
  });

  it('reports the draft the user opened', () => {
    switcher.open();

    row('notes').querySelector<HTMLButtonElement>('.draft-panel__list-open')!.click();

    expect(handlers.opened).toEqual(['notes']);
  });

  it('reports the draft the user deleted from the list', () => {
    switcher.open();

    row('notes').querySelector<HTMLButtonElement>('.draft-panel__list-remove')!.click();

    expect(handlers.deleted).toEqual(['notes']);
  });

  it('creates a draft with the name the user typed', () => {
    switcher.open();

    const input = switcher.element.querySelector<HTMLInputElement>(
      '.draft-panel__create',
    )!;
    input.value = '  fresh  ';
    button('Create').click();

    expect(handlers.created).toEqual(['fresh']);
  });

  it('clears the name after creating a draft', () => {
    switcher.open();

    const input = switcher.element.querySelector<HTMLInputElement>(
      '.draft-panel__create',
    )!;
    input.value = 'fresh';
    button('Create').click();

    expect(input.value).toBe('');
  });

  it('does not create a draft with an empty name', () => {
    switcher.open();

    const input = switcher.element.querySelector<HTMLInputElement>(
      '.draft-panel__create',
    )!;
    input.value = '   ';
    button('Create').click();

    expect(handlers.created).toEqual([]);
  });

  it('renames the open draft', () => {
    switcher.open();

    // The rename field holds the current draft's name to begin with.
    const input = switcher.element.querySelector<HTMLInputElement>(
      '.draft-panel__rename',
    )!;
    expect(input.value).toBe('main');

    input.value = 'renamed';
    button('Rename').click();

    expect(handlers.renamed).toEqual([['main', 'renamed']]);
  });

  it('does not rename to an empty name', () => {
    switcher.open();

    const input = switcher.element.querySelector<HTMLInputElement>(
      '.draft-panel__rename',
    )!;
    input.value = '  ';
    button('Rename').click();

    expect(handlers.renamed).toEqual([]);
  });

  it('duplicates the open draft', () => {
    switcher.open();

    button('Duplicate').click();

    expect(handlers.created).toEqual(['main copy']);
  });

  it('deletes the open draft', () => {
    switcher.open();

    button('Delete this draft').click();

    expect(handlers.deleted).toEqual(['main']);
  });

  it('redraws the list when it is refreshed', () => {
    switcher.open();

    store.save('later', 'a third draft');
    switcher.refresh();

    const names = Array.from(
      switcher.element.querySelectorAll<HTMLElement>('.draft-panel__list-item'),
    ).map((item) => item.dataset.draft);

    expect(names.sort()).toEqual(['later', 'main', 'notes']);
  });

  it('closes on Escape', () => {
    switcher.open();
    expect(switcher.visible).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(switcher.visible).toBe(false);
  });

  it('closes on a click on the backdrop', () => {
    switcher.open();

    switcher.element
      .querySelector<HTMLElement>('.draft-panel__backdrop')!
      .click();

    expect(switcher.visible).toBe(false);
  });

  it('does not close on Escape while it is already hidden', () => {
    switcher.close();

    // The keydown handler must not throw when the panel is not showing.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(switcher.visible).toBe(false);
  });

  it('removes itself from the page when it is destroyed', () => {
    switcher.destroy();
    expect(parent.querySelector('.draft-panel')).toBeNull();
  });
});

describe('the switcher and the store together', () => {
  let parent: HTMLElement;
  let store: DraftStore;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
    store = new DraftStore(memoryStorage());
  });

  afterEach(() => {
    parent.remove();
  });

  it('opens the draft the user picked', () => {
    store.save('first', 'one');
    store.save('second', 'two');

    const switcher = createDraftSwitcher(parent, store, {
      onOpen: (name) => {
        store.select(name);
        switcher.refresh();
      },
    });

    switcher.open();
    switcher.element
      .querySelector<HTMLButtonElement>(
        '.draft-panel__list-open[data-draft="second"]',
      )!
      .click();

    expect(store.currentName).toBe('second');

    // And the panel now marks the other draft as the open one.
    const open = switcher.element.querySelector<HTMLElement>(
      '.draft-panel__list-open[data-draft="second"]',
    );
    expect(open?.getAttribute('aria-current')).toBe('true');

    switcher.destroy();
  });

  it('resumes the draft that was open when the editor last closed', () => {
    const storage = memoryStorage();
    const first = new DraftStore(storage);
    first.save('work', 'the working document');
    first.select('work');

    // A new session picks the same draft up.
    const resumed = loadDraftStore(storage);
    expect(resumed.currentName).toBe('work');
    expect(resumed.readText()).toBe('the working document');
  });
});
